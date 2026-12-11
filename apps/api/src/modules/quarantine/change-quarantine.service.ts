import { createTenantDb, type PrismaClient } from "@testpulse/db";
import { decideQuarantineTransition, rolesWithPermission, type QuarantineStatus } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";

type ChangeContext = { orgId: string; projectId: string; userId: string };
type ChangeQuarantineInput =
  | { status: Exclude<QuarantineStatus, "ACTIVE">; note?: string; assigneeId?: string | null }
  | { status?: never; note?: never; assigneeId: string | null };

const notFound = () => new ApiError(404, "Quarantine not found.", "NOT_FOUND");
const invalidTransition = () =>
  new ApiError(409, "This quarantine cannot make that transition.", "CONFLICT", {
    reason: "INVALID_QUARANTINE_TRANSITION",
  });

function isClosed(status: QuarantineStatus) {
  return status === "RESOLVED" || status === "DISMISSED";
}

export async function changeQuarantine(
  db: PrismaClient,
  ctx: ChangeContext,
  quarantineId: string,
  input: ChangeQuarantineInput,
  now = new Date(),
) {
  const { assigneeId } = input;
  const note = input.note?.trim();
  if (note && note.length > 1000) {
    throw new ApiError(400, "Quarantine transition text must not exceed 1000 characters.", "VALIDATION_ERROR");
  }
  const roles = [...rolesWithPermission("quarantine.transition")];
  const actor = { userId: ctx.userId, user: { deletedAt: null } };
  const assignee = assigneeId ? { userId: assigneeId, role: { in: roles }, user: { deletedAt: null } } : undefined;
  const liveProject = { id: ctx.projectId, deletedAt: null, org: { deletedAt: null } } as const;

  return createTenantDb(db, ctx).$transaction(async (tx) => {
    const assertProjectAndActor = async () => {
      if (!(await tx.project.count({ where: liveProject }))) throw notFound();
      const member = await tx.orgMember.findFirst({ where: actor, select: { role: true } });
      if (!member) throw notFound();
      if (!roles.includes(member.role)) {
        throw new ApiError(403, "Your role does not allow changing a quarantine.", "FORBIDDEN");
      }
    };
    const assertAssignee = async () => {
      if (assignee && !(await tx.orgMember.count({ where: assignee }))) {
        throw new ApiError(400, "Choose an eligible assignee in this workspace.", "VALIDATION_ERROR");
      }
    };
    await assertProjectAndActor();
    const whereRecord = { id: quarantineId };
    const target = await tx.quarantineRecord.findFirst({ where: whereRecord, select: { testCaseId: true } });
    if (!target) throw notFound();
    await assertAssignee();

    // Serialize against open/close using the same case-first write order as openQuarantine.
    const whereCase = {
      id: target.testCaseId,
      isQuarantined: true,
      project: {
        ...liveProject,
        org: {
          id: ctx.orgId,
          deletedAt: null,
          AND: [
            { members: { some: { ...actor, role: { in: roles } } } },
            ...(assignee ? [{ members: { some: assignee } }] : []),
          ],
        },
      },
    };
    const lock = await tx.testCase.updateMany({ where: whereCase, data: { isQuarantined: true } });

    // Check fresh state after waiting for a competing change and never use the pre-lock status.
    await assertProjectAndActor();
    await assertAssignee();
    const current = await tx.quarantineRecord.findFirst({ where: whereRecord });
    if (!current) throw notFound();
    if (isClosed(current.status)) throw invalidTransition();
    if (lock.count !== 1) throw invalidTransition();

    const status = input.status ?? (assigneeId && current.status === "ACTIVE" ? "INVESTIGATING" : undefined);
    const decision = status === undefined ? undefined : decideQuarantineTransition(current.status, status, note);
    if (decision && !decision.ok) {
      if (decision.code === "INVALID_QUARANTINE_TRANSITION") throw invalidTransition();
      throw new ApiError(
        400,
        status === "DISMISSED" ? "Provide a dismissal reason." : "Provide a closing note.",
        "VALIDATION_ERROR",
        { reason: decision.code },
      );
    }

    const transition = decision?.transition;
    if (!transition && current.assigneeId === assigneeId) return { ...current, changed: false };
    const closing = transition !== undefined && isClosed(transition.toStatus);
    const result = await tx.quarantineRecord.updateMany({
      where: { ...whereRecord, status: current.status },
      data: {
        status: transition?.toStatus,
        assigneeId,
        ...(closing ? { closedAt: now, closingNote: transition.note } : {}),
      },
    });
    if (result.count !== 1) throw invalidTransition();
    if (closing) {
      const changed = await tx.testCase.updateMany({ where: whereCase, data: { isQuarantined: false } });
      if (changed.count !== 1) {
        await assertProjectAndActor();
        await assertAssignee();
        throw invalidTransition();
      }
    }
    if (transition) {
      await tx.quarantineTransition.create({
        data: {
          projectId: ctx.projectId,
          quarantineId,
          ...transition,
          actorUserId: ctx.userId,
          createdAt: now,
        },
      });
    }
    const record = await tx.quarantineRecord.findFirst({ where: whereRecord });
    if (!record) throw notFound();
    return { ...record, changed: true };
  });
}
