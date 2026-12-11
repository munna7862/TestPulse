import { expect, it } from "vitest";
import { assessFinalizedRunBatch } from "../src/flaky-analysis";
import { findPendingFlakyStateChanges } from "../src/pending-flaky-state-changes";
import { createTenantDb } from "../src/tenant-client";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const now = new Date("2026-12-10T01:00:00Z");

it("[SC-FLK-014] records only committed state changes and keeps them in their case's project", async () => {
  const db = database.db;
  const org = await db.organization.create({ data: { name: "Events", slug: "events" } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Core", slug: "core" } });
  const sibling = await db.project.create({ data: { orgId: org.id, name: "Sibling", slug: "sibling" } });
  const suite = await db.testSuite.create({ data: { projectId: project.id, name: "Core", filePath: "core.spec.ts" } });
  const run = await db.testRun.create({
    data: {
      projectId: project.id,
      status: "PASSED",
      runNumber: 1,
      externalRunId: "recorded",
      ciProvider: "github",
      runner: "playwright",
      reporterVersion: "1",
      branch: "main",
      commitSha: "abcdef0",
      shardTotal: 1,
      startedAt: now,
      finishedAt: now,
      lastActivityAt: now,
    },
  });
  const ids = ["01950000-0000-7000-8000-000000000111", "01950000-0000-7000-8000-000000000222"] as const;
  await db.testCase.createMany({
    data: ids.map((id) => ({
      id,
      projectId: project.id,
      suiteId: suite.id,
      identifier: id,
      title: "Checkout",
      titlePath: ["Checkout"],
      lastStatus: "PASSED",
      lastSeenAt: now,
    })),
  });
  await db.testResult.createMany({
    data: ids.map((testCaseId) => ({
      projectId: project.id,
      runId: run.id,
      testCaseId,
      status: "PASSED",
      retryCount: 0,
      durationMs: 50,
      shardIndex: 1,
    })),
  });
  const ctx = { orgId: org.id, projectId: project.id, runId: run.id };
  const tenant = createTenantDb(db, ctx);
  const other = createTenantDb(db, { ...ctx, projectId: sibling.id });
  const events = () => tenant.flakyStateChange.findMany({ orderBy: { id: "asc" } });
  const first = "01HF7YAT000000000000000001";
  const second = "01HF7YAT000000000000000002";
  const next = {
    flakyState: "SUSPECTED",
    flakyScore: 35,
    lastFlakyAt: null,
    reasons: [{ kind: "retry-flakes", count: 1 }],
    transition: { id: first, occurredAt: now },
  } as const;
  const assess: Parameters<typeof assessFinalizedRunBatch>[3] = ({ id, flakyState, flakyScore, lastFlakyAt }) =>
    id === ids[0] ? next : { flakyState, flakyScore, lastFlakyAt };
  await expect(
    assessFinalizedRunBatch(db, ctx, undefined, (row) => {
      if (row.id === ids[1]) throw new Error("second case aborted the batch");
      return next;
    }),
  ).rejects.toThrow("second case aborted");
  expect(await events()).toEqual([]);
  expect(await tenant.testCase.findFirst({ where: { id: ids[0] } })).toMatchObject({
    flakyState: "STABLE",
    flakyScore: 0,
    flakyReasons: null,
  });

  await expect(
    assessFinalizedRunBatch(db, ctx, undefined, () => ({
      flakyState: "SUSPECTED",
      flakyScore: 35,
      lastFlakyAt: null,
    })),
  ).rejects.toThrow("Missing metadata");
  expect(await events()).toEqual([]);
  await assessFinalizedRunBatch(db, ctx, undefined, assess);
  const original = await tenant.testCase.findFirst({ where: { id: ids[0] } });
  expect(original).toMatchObject({ flakyReasons: [{ kind: "retry-flakes", count: 1 }] });
  await assessFinalizedRunBatch(db, ctx, undefined, assess);
  expect(await tenant.testCase.findFirst({ where: { id: ids[0] } })).toEqual(original);
  await assessFinalizedRunBatch(db, ctx, undefined, (row) =>
    row.id === ids[0] ? { ...next, reasons: [{ kind: "awaiting-clean-passes", count: 4 }] } : row,
  );
  expect(await tenant.testCase.findFirst({ where: { id: ids[0] } })).toMatchObject({
    flakyState: "SUSPECTED",
    flakyScore: 35,
    flakyReasons: [{ kind: "awaiting-clean-passes", count: 4 }],
  });
  expect(await events()).toHaveLength(1);

  await assessFinalizedRunBatch(db, ctx, undefined, (row) => (row.id === ids[0] ? { ...next, flakyScore: 40 } : row));
  expect(await events()).toEqual([
    {
      id: first,
      projectId: project.id,
      testCaseId: ids[0],
      previousState: "STABLE",
      flakyState: "SUSPECTED",
      flakyScore: 35,
      occurredAt: now,
      realtimePublishedAt: null,
      domainReceivedAt: null,
    },
  ]);
  expect(await tenant.testCase.findFirst({ where: { id: ids[0] } })).toMatchObject({ flakyScore: 40 });
  expect(await other.flakyStateChange.findMany()).toEqual([]);
  expect(await findPendingFlakyStateChanges(db)).toEqual([
    { id: first, projectId: project.id, project: { orgId: org.id } },
  ]);
  await expect(
    other.flakyStateChange.create({
      data: {
        ...next.transition,
        id: second,
        projectId: sibling.id,
        testCaseId: ids[0],
        previousState: "STABLE",
        flakyState: "SUSPECTED",
        flakyScore: 35,
      },
    }),
  ).rejects.toThrow();

  await assessFinalizedRunBatch(db, ctx, undefined, (row) =>
    row.id === ids[0]
      ? {
          flakyState: "STABLE",
          flakyScore: 0,
          lastFlakyAt: null,
          transition: { id: second, occurredAt: now },
        }
      : row,
  );
  expect((await events()).map(({ id, previousState, flakyState }) => ({ id, previousState, flakyState }))).toEqual([
    { id: first, previousState: "STABLE", flakyState: "SUSPECTED" },
    { id: second, previousState: "SUSPECTED", flakyState: "STABLE" },
  ]);
  await tenant.flakyStateChange.updateMany({
    where: { id: first },
    data: { realtimePublishedAt: now, domainReceivedAt: now },
  });
  expect((await findPendingFlakyStateChanges(db)).map((row) => row.id)).toEqual([second]);
  await tenant.project.updateMany({ where: { id: project.id }, data: { deletedAt: now } });
  expect(await findPendingFlakyStateChanges(db)).toEqual([]);
});
