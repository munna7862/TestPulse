import { createTenantDb, lockProjectSlaDays, type PrismaClient } from "@testpulse/db";
import {
  CreateQuarantineBodySchema,
  decideQuarantineTransition,
  rolesWithPermission,
  type CreateQuarantineBody,
} from "@testpulse/shared";
import { ApiError, isUniqueViolation } from "../../lib/api-error";

type OpenQuarantineContext = { orgId: string; projectId: string; userId: string };
const DAY_MS = 86_400_000;
const notFound = () => new ApiError(404, "Test case not found.", "NOT_FOUND");

function contributor(userId: string) {
  return {
    userId,
    role: { in: [...rolesWithPermission("quarantine.create")] },
    user: { deletedAt: null },
  };
}

export async function openQuarantine(
  db: PrismaClient,
  ctx: OpenQuarantineContext,
  testCaseId: string,
  input: CreateQuarantineBody,
  now = new Date(),
) {
  const parsed = CreateQuarantineBodySchema.safeParse(input);
  if (!parsed.success) throw new ApiError(400, "Provide a valid quarantine reason and assignee.", "VALIDATION_ERROR");
  const { assigneeId } = parsed.data;
  const decision = decideQuarantineTransition(null, "ACTIVE", parsed.data.reason);
  if (!decision.ok || decision.transition.note === null) {
    throw new ApiError(400, "Provide a quarantine reason.", "VALIDATION_ERROR");
  }
  const reason = decision.transition.note;
  const actor = contributor(ctx.userId);
  const assignee = assigneeId === undefined ? undefined : contributor(assigneeId);

  return createTenantDb(db, ctx).$transaction(async (tx) => {
    const liveProject = { id: ctx.projectId, deletedAt: null, org: { deletedAt: null } } as const;
    // Share-locks the project so a concurrent SLA change either precedes this read or sees the new record.
    const slaDays = await lockProjectSlaDays(tx, ctx);
    if (slaDays === undefined) throw notFound();
    const assertActor = async () => {
      if (!(await tx.orgMember.count({ where: actor }))) {
        throw new ApiError(403, "Your role does not allow opening a quarantine.", "FORBIDDEN");
      }
    };
    const assertAssignee = async () => {
      if (assignee && !(await tx.orgMember.count({ where: assignee }))) {
        throw new ApiError(400, "Choose an eligible assignee in this workspace.", "VALIDATION_ERROR");
      }
    };
    await assertActor();
    const testCase = await tx.testCase.findFirst({ where: { id: testCaseId }, select: { id: true } });
    if (!testCase) throw notFound();
    await assertAssignee();

    // The conditional case write rechecks authorization and serializes competing opens.
    // Other lifecycle mutations must take the same case lock before changing records.
    const changed = await tx.testCase.updateMany({
      where: {
        id: testCaseId,
        project: {
          ...liveProject,
          org: {
            id: ctx.orgId,
            deletedAt: null,
            AND: [{ members: { some: actor } }, ...(assignee ? [{ members: { some: assignee } }] : [])],
          },
        },
      },
      data: { isQuarantined: true },
    });
    if (changed.count !== 1) {
      if (!(await tx.project.count({ where: liveProject }))) throw notFound();
      await assertActor();
      await assertAssignee();
      throw notFound();
    }
    const record = await tx.quarantineRecord
      .create({
        data: {
          projectId: ctx.projectId,
          testCaseId,
          status: decision.transition.toStatus,
          reason,
          assigneeId,
          createdById: ctx.userId,
          createdAt: now,
          slaDueAt: new Date(now.getTime() + slaDays * DAY_MS),
        },
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw new ApiError(409, "This test already has an open quarantine.", "CONFLICT");
        throw error;
      });
    await tx.quarantineTransition.create({
      data: {
        projectId: ctx.projectId,
        quarantineId: record.id,
        fromStatus: decision.transition.fromStatus,
        toStatus: decision.transition.toStatus,
        actorUserId: ctx.userId,
        note: reason,
        createdAt: now,
      },
    });
    return record;
  });
}
