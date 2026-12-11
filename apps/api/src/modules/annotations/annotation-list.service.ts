import { createTenantDb, type PrismaClient } from "@testpulse/db";
import type { AnnotationListQuery } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";

type Scope = { orgId: string; projectId: string; userId: string };
const missing = () => new ApiError(404, "Test case or annotation page not found.", "NOT_FOUND");

export function listAnnotations(
  db: PrismaClient,
  scope: Scope,
  testCaseId: string,
  { cursor, limit }: AnnotationListQuery,
) {
  const { orgId, projectId, userId } = scope;
  return createTenantDb(db, scope).$transaction(
    async (tx) => {
      const testCase = await tx.testCase.findFirst({
        where: {
          id: testCaseId,
          project: {
            id: projectId,
            deletedAt: null,
            org: {
              id: orgId,
              deletedAt: null,
              members: { some: { userId, user: { deletedAt: null } } },
            },
          },
        },
        select: { id: true },
      });
      if (!testCase) throw missing();

      const scopeFilter = { testCaseId, deletedAt: null };
      const after = cursor
        ? await tx.annotation.findFirst({
            where: { ...scopeFilter, id: cursor },
            select: { id: true, createdAt: true },
          })
        : null;
      if (cursor && !after) throw missing();
      const rows = await tx.annotation.findMany({
        where: {
          ...scopeFilter,
          ...(after && {
            OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }],
          }),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        select: { id: true, body: true, authorId: true, createdAt: true, editedAt: true },
      });

      const page = rows.slice(0, limit);
      const authorIds = [...new Set(page.flatMap(({ authorId }) => (authorId === null ? [] : [authorId])))];
      // Resolve display names through current, scoped memberships, not the global User table.
      const members =
        authorIds.length === 0
          ? []
          : await tx.orgMember.findMany({
              where: { userId: { in: authorIds }, user: { deletedAt: null } },
              select: { userId: true, user: { select: { name: true } } },
            });
      const names = new Map(members.map(({ userId, user }) => [userId, user.name]));
      return {
        success: true as const,
        data: page.map(({ id, authorId, body, createdAt, editedAt }) => ({
          id,
          projectId,
          testCaseId,
          body,
          authorName: authorId === null ? null : (names.get(authorId) ?? null),
          authoredByRequester: authorId === userId,
          createdAt: createdAt.toISOString(),
          editedAt: editedAt?.toISOString() ?? null,
        })),
        meta: { limit, cursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null },
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
