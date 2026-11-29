import pg from "pg";
import { expect, it } from "vitest";
import { createPrismaClient } from "../src/client";
import { withRunStartLocks } from "../src/run-start-locks";
import { createFreshTestDatabase, dropTestDatabase } from "./harness";

it("[SC-ING-021] migrates issued numbers and current-month usage and scopes shard references", async () => {
  const url = await createFreshTestDatabase(async (name, client) => {
    if (name !== "20261129140000_run_start_ingestion") return;
    await client.query(`
      INSERT INTO "Organization" (id, name, slug, "updatedAt")
        VALUES ('org-a', 'A', 'a', now()), ('org-b', 'B', 'b', now());
      INSERT INTO "Project" (id, "orgId", name, slug, "runCounter", "updatedAt") VALUES
        ('a', 'org-a', 'A', 'a', 0, now()), ('sibling', 'org-a', 'Sibling', 's', 9, now()),
        ('b', 'org-b', 'B', 'b', 0, now());
      INSERT INTO "TestRun" (id, "projectId", "runNumber", "externalRunId", branch, "commitSha", "ciProvider",
        runner, "reporterVersion", "shardTotal", "startedAt", "lastActivityAt", "createdAt", "updatedAt")
      SELECT id, project, number, id, 'main', 'abc1234', 'local', 'playwright', '1', 1, now(), now(),
        date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - make_interval(months => months_ago), now()
      FROM (VALUES ('run-a', 'a', 7, 0), ('run-sibling', 'sibling', 3, 0), ('run-b', 'b', 5, 1))
        AS seed(id, project, number, months_ago);
    `);
  });
  const client = new pg.Client({ connectionString: url });
  const prisma = createPrismaClient(url);
  try {
    await client.connect();
    expect((await client.query('SELECT id, "runCounter" FROM "Project" ORDER BY id')).rows).toEqual([
      { id: "a", runCounter: 7 },
      { id: "b", runCounter: 5 },
      { id: "sibling", runCounter: 9 },
    ]);
    const quota = await client.query(`
      SELECT id, "runQuotaCount",
        "runQuotaMonth" = date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AS "activeMonth"
      FROM "Organization" ORDER BY id
    `);
    expect(quota.rows).toEqual([
      { id: "org-a", runQuotaCount: 2, activeMonth: true },
      { id: "org-b", runQuotaCount: 0, activeMonth: null },
    ]);
    expect((await client.query('SELECT id FROM "TestRun" ORDER BY id')).rowCount).toBe(3);

    const locked = await withRunStartLocks(prisma, { orgId: "org-a", projectId: "a" }, "run-a", async (tx, rows) => ({
      rows,
      siblingCount: await tx.testRun.count({ where: { projectId: "sibling" } }),
    }));
    expect(locked).toMatchObject({
      rows: { org: { slug: "a", runQuotaCount: 2 }, projectSlug: "a", existing: { id: "run-a", runNumber: 7 } },
      siblingCount: 0,
    });
    for (const context of [
      { orgId: "org-missing", projectId: "a" },
      { orgId: "org-a", projectId: "b" },
    ]) {
      await expect(
        withRunStartLocks(prisma, context, "run-a", () => Promise.reject(new Error("unscoped callback invoked"))),
      ).resolves.toBeUndefined();
    }
    const insertShard = (projectId: string, runId: string) =>
      client.query('INSERT INTO "TestRunShard" ("projectId", "runId", "shardIndex") VALUES ($1, $2, 1)', [
        projectId,
        runId,
      ]);

    await insertShard("a", "run-a");
    await insertShard("sibling", "run-sibling");
    await expect(insertShard("a", "run-a")).rejects.toMatchObject({ code: "23505" });
    await expect(insertShard("b", "run-a")).rejects.toMatchObject({ code: "23503" });
    await expect(insertShard("a", "run-sibling")).rejects.toMatchObject({ code: "23503" });
    await client.query('DELETE FROM "TestRun" WHERE id = $1', ["run-a"]);
    expect((await client.query('SELECT "runId" FROM "TestRunShard"')).rows).toEqual([{ runId: "run-sibling" }]);
    expect((await client.query('SELECT "runQuotaCount" FROM "Organization" WHERE id = $1', ["org-a"])).rows).toEqual([
      { runQuotaCount: 2 },
    ]);
  } finally {
    await client.end();
    await prisma.$disconnect();
    await dropTestDatabase(url);
  }
});
