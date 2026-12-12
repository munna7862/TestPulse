import { expect, it } from "vitest";
import { readLeaderboard } from "../src/leaderboards";
import { createTenantDb } from "../src/tenant-client";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();

it("ranks one project's test cases from daily rows and keeps other tenants out", async () => {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Boards", slug: "db-leaderboards" } });
  const other = await db.organization.create({ data: { name: "Other", slug: "db-leaderboards-other" } });
  const project = await db.project.create({ data: { orgId: org.id, slug: "boards", name: "Boards" } });
  const suite = await db.testSuite.create({ data: { projectId: project.id, name: "s", filePath: "s.ts" } });
  for (const [title, failed, avg] of [
    ["b-case", 2, 100],
    ["a-case", 2, 300],
    ["c-case", 0, null],
  ] as const) {
    const testCase = await db.testCase.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        identifier: title,
        title,
        titlePath: [title],
        lastStatus: "PASSED",
        lastSeenAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    });
    await db.testCaseDailyMetric.create({
      data: {
        projectId: project.id,
        testCaseId: testCase.id,
        date: new Date("2026-12-01T00:00:00.000Z"),
        resultCount: avg === null ? 0 : 4,
        passedCount: avg === null ? 0 : 4 - failed,
        failedCount: failed,
        flakyCount: 0,
        skippedCount: 0,
        avgDurationMs: avg,
      },
    });
  }
  const scope = { orgId: org.id, projectId: project.id };
  const range = { from: "2026-12-01", to: "2026-12-01" };
  const read = (kind: "failing" | "slowest" | "flakiest", ctx = scope) =>
    createTenantDb(db, ctx).$transaction((tx) => readLeaderboard(tx, ctx, range, kind, 10));

  expect((await read("failing")).map((row) => row.title)).toEqual(["a-case", "b-case"]);
  expect((await read("slowest")).map((row) => [row.title, row.avgDurationMs])).toEqual([
    ["a-case", 300],
    ["b-case", 100],
  ]);
  expect(await read("flakiest")).toEqual([]);
  expect(await read("failing", { orgId: other.id, projectId: project.id })).toEqual([]);
});
