import { expect, it } from "vitest";
import { readMttrWeeks } from "../src/mttr";
import { createTenantDb } from "../src/tenant-client";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const day = 86_400_000;
const opened = new Date("2026-12-01T00:00:00.000Z");

it("groups resolution times by ISO week of closing, with a total row, for one live project", async () => {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Mttr", slug: "db-mttr" } });
  const other = await db.organization.create({ data: { name: "Other", slug: "db-mttr-other" } });
  const user = await db.user.create({ data: { name: "Owner", email: "db-mttr@example.test" } });
  const project = await db.project.create({ data: { orgId: org.id, slug: "mttr", name: "Mttr" } });
  const suite = await db.testSuite.create({ data: { projectId: project.id, name: "Suite", filePath: "s.ts" } });
  const records = [
    ["RESOLVED", 1],
    ["RESOLVED", 3],
    ["RESOLVED", 7],
    ["DISMISSED", 8],
    ["RESOLVED", 19],
    ["ACTIVE", null],
  ] as const;
  for (const [i, [status, days]] of records.entries()) {
    const test = await db.testCase.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        identifier: `case-${i}`,
        title: `Case ${i}`,
        titlePath: [`Case ${i}`],
        lastStatus: "FAILED",
        lastSeenAt: opened,
      },
    });
    await db.quarantineRecord.create({
      data: {
        projectId: project.id,
        testCaseId: test.id,
        createdById: user.id,
        reason: "mttr",
        status,
        createdAt: opened,
        slaDueAt: new Date(opened.getTime() + 14 * day),
        closedAt: days === null ? null : new Date(opened.getTime() + days * day),
      },
    });
  }

  const scope = { orgId: org.id, projectId: project.id };
  const range = { from: "2026-12-01", to: "2026-12-10" };
  const rows = await createTenantDb(db, scope).$transaction((tx) => readMttrWeeks(tx, scope, range));
  expect(rows).toEqual([
    {
      weekStart: new Date("2026-11-30T00:00:00.000Z"),
      resolvedCount: 2,
      meanResolutionMs: 2 * day,
      medianResolutionMs: 2 * day,
      dismissedCount: 0,
    },
    {
      weekStart: new Date("2026-12-07T00:00:00.000Z"),
      resolvedCount: 1,
      meanResolutionMs: 7 * day,
      medianResolutionMs: 7 * day,
      dismissedCount: 1,
    },
    {
      weekStart: null,
      resolvedCount: 3,
      meanResolutionMs: (11 * day) / 3,
      medianResolutionMs: 3 * day,
      dismissedCount: 1,
    },
  ]);

  const long = await createTenantDb(db, scope).$transaction((tx) =>
    readMttrWeeks(tx, scope, { from: "2026-12-20", to: "2026-12-20" }),
  );
  expect(long.at(-1)).toMatchObject({ resolvedCount: 1, meanResolutionMs: 19 * day });

  const foreign = { orgId: other.id, projectId: project.id };
  const leaked = await createTenantDb(db, foreign).$transaction((tx) => readMttrWeeks(tx, foreign, range));
  expect(leaked).toEqual([
    { weekStart: null, resolvedCount: 0, meanResolutionMs: null, medianResolutionMs: null, dismissedCount: 0 },
  ]);
});
