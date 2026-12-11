import { createTenantDb, type PrismaClient } from "@testpulse/db";
import type { QuarantineExportQuery, QuarantineListQuery } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";

type Scope = { orgId: string; projectId: string; userId: string };
const missing = () => new ApiError(404, "Project or quarantine page not found.", "NOT_FOUND");

export function scopedQuarantineRead(scope: Scope, { status, assigneeId, escalated, overdue }: QuarantineExportQuery) {
  const activeProject = {
    id: scope.projectId,
    deletedAt: null,
    org: {
      id: scope.orgId,
      deletedAt: null,
      members: { some: { userId: scope.userId, user: { deletedAt: null } } },
    },
  };
  const where = {
    project: activeProject,
    ...(status && { status }),
    ...(assigneeId !== undefined && { assigneeId: assigneeId === "unassigned" ? null : assigneeId }),
    ...(escalated !== undefined && { escalatedAt: escalated ? { not: null } : null }),
    ...(overdue !== undefined && { overdueFlaggedAt: overdue ? { not: null } : null }),
  };
  return { activeProject, where };
}

export function listQuarantines(db: PrismaClient, scope: Scope, query: QuarantineListQuery) {
  const { cursor, limit } = query;
  const { activeProject, where } = scopedQuarantineRead(scope, query);
  return createTenantDb(db, scope).$transaction(
    async (tx) => {
      if (!(await tx.project.findFirst({ where: activeProject, select: { id: true } }))) throw missing();
      const after = cursor
        ? await tx.quarantineRecord.findFirst({
            where: { ...where, id: cursor },
            select: { id: true, createdAt: true },
          })
        : null;
      if (cursor && !after) throw missing();

      const rows = await tx.quarantineRecord.findMany({
        where: {
          ...where,
          ...(after && {
            OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }],
          }),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        select: {
          id: true,
          projectId: true,
          testCaseId: true,
          status: true,
          assigneeId: true,
          createdAt: true,
          closedAt: true,
          slaDueAt: true,
          warnedAt: true,
          escalatedAt: true,
          overdueFlaggedAt: true,
          // This relation is constrained by the composite project/case foreign key.
          testCase: { select: { title: true } },
        },
      });
      const data = rows.slice(0, limit).map(({ testCase, ...row }) => ({
        ...row,
        testCaseTitle: testCase.title.slice(0, 1024),
        createdAt: row.createdAt.toISOString(),
        closedAt: row.closedAt?.toISOString() ?? null,
        slaDueAt: row.slaDueAt.toISOString(),
        warnedAt: row.warnedAt?.toISOString() ?? null,
        escalatedAt: row.escalatedAt?.toISOString() ?? null,
        overdueFlaggedAt: row.overdueFlaggedAt?.toISOString() ?? null,
      }));
      return {
        success: true as const,
        data,
        meta: { limit, cursor: rows.length > limit ? (data.at(-1)?.id ?? null) : null },
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
