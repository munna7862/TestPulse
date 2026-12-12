import { createTenantDb, type PrismaClient } from "@testpulse/db";
import { can, MAX_LABEL_SUGGESTIONS } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";

type Scope = { orgId: string; projectId: string; userId: string };

/** How many recently changed labeled test cases the autocomplete reads labels from. */
export const LABEL_SCAN_LIMIT = 500;

const liveProject = (scope: Scope) => ({
  id: scope.projectId,
  deletedAt: null,
  org: { id: scope.orgId, deletedAt: null },
});

/** Replaces a test case's labels (Member and up), rechecking the role inside the transaction. */
export async function setTestCaseLabels(
  db: PrismaClient,
  scope: Scope,
  testCaseId: string,
  labels: string[],
): Promise<string[]> {
  return await createTenantDb(db, scope).$transaction(async (tx) => {
    const actor = await tx.orgMember.findFirst({
      where: { userId: scope.userId, user: { deletedAt: null }, org: { deletedAt: null } },
      select: { role: true },
    });
    if (!actor) throw new ApiError(404, "Project not found.", "NOT_FOUND");
    if (!can(actor.role, "label.manage"))
      throw new ApiError(403, "Your role does not allow changing labels.", "FORBIDDEN");
    const updated = await tx.testCase.updateMany({
      where: { id: testCaseId, project: liveProject(scope) },
      data: { labels },
    });
    if (updated.count !== 1) throw new ApiError(404, "Test case not found.", "NOT_FOUND");
    return labels;
  });
}

/**
 * Labels in use in the project, for autocomplete: read from the most recently changed labeled test
 * cases, matched case-insensitively against `q`, sorted alphabetically.
 */
export async function listProjectLabels(db: PrismaClient, scope: Omit<Scope, "userId">, q?: string): Promise<string[]> {
  const rows = await createTenantDb(db, scope).testCase.findMany({
    where: { labels: { isEmpty: false }, project: { deletedAt: null, org: { deletedAt: null } } },
    orderBy: { updatedAt: "desc" },
    take: LABEL_SCAN_LIMIT,
    select: { labels: true },
  });
  const needle = q?.toLocaleLowerCase();
  const labels = new Set(rows.flatMap((row) => row.labels));
  return [...labels]
    .filter((label) => !needle || label.toLocaleLowerCase().includes(needle))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_LABEL_SUGGESTIONS);
}
