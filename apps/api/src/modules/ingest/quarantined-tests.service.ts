import { createTenantDb, type PrismaClient } from "@testpulse/db";
import type { ApiKeyRequestContext } from "../../plugins/api-key-auth";

export async function listQuarantinedIdentifiers(db: PrismaClient, scope: ApiKeyRequestContext): Promise<string[]> {
  const open = await createTenantDb(db, scope).$transaction(
    (tx) =>
      tx.quarantineRecord.findMany({
        where: {
          status: { in: ["ACTIVE", "INVESTIGATING"] },
          project: { orgId: scope.orgId, deletedAt: null, org: { deletedAt: null } },
        },
        // The case relation references the composite (projectId, testCaseId) foreign key.
        select: { testCase: { select: { identifier: true } } },
      }),
    { isolationLevel: "RepeatableRead" },
  );
  return [...new Set(open.map(({ testCase }) => testCase.identifier))].sort();
}
