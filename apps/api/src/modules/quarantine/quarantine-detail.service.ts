import { createTenantDb, type PrismaClient } from "@testpulse/db";
import { ApiError } from "../../lib/api-error";

type Scope = { orgId: string; projectId: string; userId: string };
const missing = () => new ApiError(404, "Quarantine or audit page not found.", "NOT_FOUND");

export function readQuarantineDetail(
  db: PrismaClient,
  scope: Scope,
  quarantineId: string,
  { limit, cursor }: { limit: number; cursor?: string },
) {
  return createTenantDb(db, scope).$transaction(
    async (tx) => {
      const record = await tx.quarantineRecord.findFirst({
        where: {
          id: quarantineId,
          project: {
            deletedAt: null,
            org: { deletedAt: null, members: { some: { userId: scope.userId, user: { deletedAt: null } } } },
          },
        },
        select: {
          id: true,
          projectId: true,
          testCaseId: true,
          status: true,
          reason: true,
          assigneeId: true,
          createdById: true,
          slaDueAt: true,
          warnedAt: true,
          escalatedAt: true,
          overdueFlaggedAt: true,
          createdAt: true,
          updatedAt: true,
          closedAt: true,
          closingNote: true,
        },
      });
      if (!record) throw missing();

      const after = cursor
        ? await tx.quarantineTransition.findFirst({
            where: { id: cursor, quarantineId },
            select: { id: true, createdAt: true },
          })
        : null;
      if (cursor && !after) throw missing();

      const rows = await tx.quarantineTransition.findMany({
        where: {
          quarantineId,
          ...(after && {
            OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }],
          }),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        select: { id: true, fromStatus: true, toStatus: true, note: true, actorUserId: true, createdAt: true },
      });
      const transitions = rows.slice(0, limit).map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
      return {
        success: true as const,
        data: {
          ...record,
          createdAt: record.createdAt.toISOString(),
          updatedAt: record.updatedAt.toISOString(),
          slaDueAt: record.slaDueAt.toISOString(),
          warnedAt: record.warnedAt?.toISOString() ?? null,
          escalatedAt: record.escalatedAt?.toISOString() ?? null,
          overdueFlaggedAt: record.overdueFlaggedAt?.toISOString() ?? null,
          closedAt: record.closedAt?.toISOString() ?? null,
          transitions,
        },
        meta: { limit, cursor: rows.length > limit ? (transitions.at(-1)?.id ?? null) : null },
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
