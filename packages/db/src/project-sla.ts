import type { TenantDb } from "./tenant-client";

type RawTransaction = Pick<TenantDb, "$queryRaw" | "$executeRaw">;

/**
 * Reads `slaDays` while holding a share lock on the live project row. A concurrent `slaDays` change holds the row's
 * update lock, so opening a quarantine and changing the SLA serialize: neither can miss the other's committed row.
 */
export async function lockProjectSlaDays(
  tx: RawTransaction,
  scope: { orgId: string; projectId: string },
): Promise<number | undefined> {
  const [project] = await tx.$queryRaw<Array<{ slaDays: number }>>`
    SELECT p."slaDays" FROM "Project" p
    JOIN "Organization" o ON o."id" = p."orgId" AND o."deletedAt" IS NULL
    WHERE p."id" = ${scope.projectId} AND p."orgId" = ${scope.orgId} AND p."deletedAt" IS NULL
    FOR SHARE OF p
  `;
  return project?.slaDays;
}

/**
 * Moves the due date of every open quarantine in the project to `createdAt + slaDays`. Call it in the same transaction
 * that changed `slaDays`, after that write took the project row lock. Markers already set are kept (P06-S05 task 5).
 */
export async function recomputeOpenQuarantineSlaDueAt(
  tx: RawTransaction,
  scope: { projectId: string },
  slaDays: number,
  now: Date,
): Promise<number> {
  return await tx.$executeRaw`
    UPDATE "QuarantineRecord"
    SET "slaDueAt" = "createdAt" + make_interval(days => ${slaDays}::int), "updatedAt" = ${now}
    WHERE "projectId" = ${scope.projectId}
      AND "status" IN ('ACTIVE', 'INVESTIGATING')
      AND "slaDueAt" <> "createdAt" + make_interval(days => ${slaDays}::int)
  `;
}
