import { expect, it } from "vitest";
import { readQuarantineMetricTotals } from "../src/quarantine-metrics";
import { createTenantDb } from "../src/tenant-client";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const opened = new Date("2026-12-01T00:00:00.000Z");
const day = 86_400_000;

it("computes quarantine metric totals for one live project and keeps other tenants out", async () => {
  const { db } = database;
  const org = await db.organization.create({ data: { name: "Totals", slug: "metric-totals" } });
  const other = await db.organization.create({ data: { name: "Other", slug: "metric-totals-other" } });
  const user = await db.user.create({ data: { name: "Owner", email: "metric-totals@example.test" } });
  const project = await db.project.create({ data: { orgId: org.id, slug: "totals", name: "Totals" } });
  const suite = await db.testSuite.create({ data: { projectId: project.id, name: "Suite", filePath: "s.ts" } });
  const statuses = ["ACTIVE", "RESOLVED", "RESOLVED", "DISMISSED"] as const;
  for (const [i, status] of statuses.entries()) {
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
        reason: "totals",
        status,
        createdAt: opened,
        slaDueAt: new Date(opened.getTime() + 7 * day),
        escalatedAt: status === "ACTIVE" ? opened : null,
        closedAt: status === "ACTIVE" ? null : new Date(opened.getTime() + (i * 4 + 1) * day),
      },
    });
  }

  const scope = { orgId: org.id, projectId: project.id };
  const totals = await createTenantDb(db, scope).$transaction((tx) => readQuarantineMetricTotals(tx, scope));
  expect(totals).toEqual({
    openCount: 1,
    escalatedOpenCount: 1,
    overdueOpenCount: 0,
    resolvedCount: 2,
    dismissedCount: 1,
    resolvedWithinSlaCount: 1,
    resolvedMeanDurationMs: 7 * day,
    dismissedMeanDurationMs: 13 * day,
  });

  const foreign = { orgId: other.id, projectId: project.id };
  const leaked = await createTenantDb(db, foreign).$transaction((tx) => readQuarantineMetricTotals(tx, foreign));
  expect(leaked).toMatchObject({ openCount: 0, resolvedCount: 0, resolvedMeanDurationMs: null });
});
