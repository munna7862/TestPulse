import { expect, it } from "vitest";
import { assessFinalizedRunBatch } from "../src/flaky-analysis";
import { findPendingFlakyAnalyses, findPendingRunCompletions } from "../src/pending-run-completions";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const finishedAt = new Date("2026-12-10T00:00:00Z");

it("[SC-FLK-012] bounds database history per signal and persists only changed cases in the selected batch", async () => {
  const db = database.db;
  const org = await db.organization.create({ data: { name: "Flaky", slug: "flaky" } });
  const foreign = await db.organization.create({ data: { name: "Foreign", slug: "foreign" } });
  const project = await db.project.create({
    data: {
      orgId: org.id,
      name: "Service",
      slug: "service",
      flakyWindow: 2,
      trackedBranches: [],
      defaultBranch: "trunk",
    },
  });
  const suite = await db.testSuite.create({
    data: { projectId: project.id, name: "Suite", filePath: "tests/suite.spec.ts" },
  });
  const createCase = (identifier: string) =>
    db.testCase.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        identifier,
        title: identifier,
        titlePath: [identifier],
        lastStatus: "PASSED",
        lastSeenAt: finishedAt,
      },
    });
  const cases = await Promise.all(Array.from({ length: 26 }, (_, i) => createCase(`case-${i}`)));
  const withHistory = cases[0];
  if (!withHistory) throw new Error("Expected a seeded case");

  const makeRun = (runNumber: number, branch: string, status: "PASSED" | "RUNNING" = "PASSED") =>
    db.testRun.create({
      data: {
        projectId: project.id,
        runNumber,
        externalRunId: String(runNumber),
        branch,
        status,
        commitSha: runNumber.toString(16).padStart(7, "0"),
        ciProvider: "local",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        startedAt: finishedAt,
        lastActivityAt: finishedAt,
        finishedAt: status === "RUNNING" ? null : finishedAt,
      },
    });
  const latest = await makeRun(40, "feature");
  const priorRuns = await Promise.all(Array.from({ length: 25 }, (_, i) => makeRun(i + 1, "trunk")));
  const ignored = await makeRun(41, "feature", "RUNNING");
  const noResults = await makeRun(42, "trunk");
  const result = (runId: string, testCaseId: string, time: number) => ({
    projectId: project.id,
    runId,
    testCaseId,
    durationMs: 10,
    retryCount: 0,
    status: "PASSED" as const,
    shardIndex: 1,
    createdAt: new Date(finishedAt.getTime() + time),
  });
  await db.testResult.createMany({
    data: [
      ...cases.map(({ id }) => result(latest.id, id, 40)),
      ...priorRuns.map(({ id, runNumber }) => result(id, withHistory.id, runNumber)),
      result(ignored.id, withHistory.id, 41),
    ],
  });
  const ctx = { orgId: org.id, projectId: project.id, runId: latest.id };
  const mustNotAssess = () => {
    throw new Error("No batch should be assessed");
  };
  for (const invalid of [
    { ...ctx, orgId: foreign.id },
    { ...ctx, runId: ignored.id },
    { ...ctx, runId: noResults.id },
    { ...ctx, runId: "missing" },
  ]) {
    expect(await assessFinalizedRunBatch(db, invalid, undefined, mustNotAssess)).toBeUndefined();
  }

  const visited: string[] = [];
  const assess: Parameters<typeof assessFinalizedRunBatch>[3] = (row, history, settings) => {
    visited.push(row.id);
    expect(settings).toEqual({ window: 2, transitionThreshold: 3, trackedBranches: ["trunk"] });
    if (row.id === withHistory.id) {
      expect(history.map((v) => v.commitSha)).toEqual(
        [40, ...Array.from({ length: 20 }, (_, i) => 25 - i)].map((v) => v.toString(16).padStart(7, "0")),
      );
      return {
        flakyState: "FLAKY",
        flakyScore: 90,
        lastFlakyAt: finishedAt,
        transition: { id: "01HF7YAT000000000000000003", occurredAt: finishedAt },
      };
    }
    expect(history).toHaveLength(1);
    return { flakyState: row.flakyState, flakyScore: row.flakyScore, lastFlakyAt: row.lastFlakyAt };
  };
  const cursor = await assessFinalizedRunBatch(db, ctx, undefined, assess);
  expect(cursor).toBeDefined();
  expect(visited).toHaveLength(25);
  expect(await assessFinalizedRunBatch(db, ctx, cursor, assess)).toBeUndefined();
  expect(visited).toEqual(cases.map(({ id }) => id).sort());

  const saved = await db.testCase.findUniqueOrThrow({ where: { id: withHistory.id } });
  expect(saved).toMatchObject({ flakyState: "FLAKY", flakyScore: 90, lastFlakyAt: finishedAt });
  expect(
    (await db.testCase.findMany({ where: { projectId: project.id, id: { not: withHistory.id } } })).every(
      (row) => row.flakyState === "STABLE" && row.flakyScore === 0,
    ),
  ).toBe(true);
  await assessFinalizedRunBatch(db, ctx, undefined, assess);
  if (cursor) await assessFinalizedRunBatch(db, ctx, cursor, assess);
  expect(await db.testCase.findUniqueOrThrow({ where: { id: withHistory.id } })).toEqual(saved);
});

it("[SC-FLK-013] keeps pending analysis through a partial batch and clears it only on committed completion", async () => {
  const db = database.db;
  const org = await db.organization.create({ data: { name: "Recover", slug: "recover" } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Active", slug: "active" } });
  const deleted = await db.project.create({
    data: { orgId: org.id, name: "Deleted", slug: "deleted", deletedAt: finishedAt },
  });
  const makeRun = (id: string, projectId = project.id, status: "PASSED" | "RUNNING" = "PASSED") =>
    db.testRun.create({
      data: {
        id,
        projectId,
        runNumber: Number(id.at(-1)),
        externalRunId: id,
        branch: "main",
        commitSha: "abcdef0",
        ciProvider: "local",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        status,
        startedAt: finishedAt,
        lastActivityAt: finishedAt,
        finishedAt: status === "PASSED" ? finishedAt : null,
        flakyAnalysisPending: true,
      },
    });
  const run = await makeRun("pending-1");
  const empty = await makeRun("pending-2");
  await makeRun("pending-3", project.id, "RUNNING");
  await makeRun("pending-4", deleted.id);
  const suite = await db.testSuite.create({
    data: { projectId: project.id, filePath: "tests/suite.spec.ts", name: "Suite" },
  });
  const cases = await db.testCase.createManyAndReturn({
    data: Array.from({ length: 26 }, (_, i) => ({
      projectId: project.id,
      suiteId: suite.id,
      identifier: String(i),
      title: "Test",
      titlePath: ["Test"],
      lastStatus: "PASSED" as const,
      lastSeenAt: finishedAt,
    })),
    select: { id: true },
  });
  await db.testResult.createMany({
    data: cases.map(({ id: testCaseId }) => ({
      projectId: project.id,
      runId: run.id,
      testCaseId,
      status: "PASSED",
      durationMs: 10,
      retryCount: 0,
      shardIndex: 1,
    })),
  });
  const ids = async () => (await findPendingFlakyAnalyses(db)).map(({ id }) => id);
  expect(await ids()).toEqual([run.id, empty.id]);
  expect(await findPendingRunCompletions(db)).toHaveLength(0);
  const ctx = { orgId: org.id, projectId: project.id, runId: run.id };
  const keep: Parameters<typeof assessFinalizedRunBatch>[3] = ({ flakyState, flakyScore, lastFlakyAt }) => ({
    flakyState,
    flakyScore,
    lastFlakyAt,
  });
  const cursor = await assessFinalizedRunBatch(db, ctx, undefined, keep);
  expect(typeof cursor).toBe("string");
  expect(await ids()).toEqual([run.id, empty.id]);
  await expect(
    assessFinalizedRunBatch(db, ctx, cursor, () => {
      throw new Error("scoring interrupted");
    }),
  ).rejects.toThrow("scoring interrupted");
  expect(await ids()).toEqual([run.id, empty.id]);
  expect(await assessFinalizedRunBatch(db, ctx, cursor, keep)).toBeUndefined();
  expect(await ids()).toEqual([empty.id]);
  await assessFinalizedRunBatch(db, { ...ctx, runId: empty.id }, undefined, keep);
  expect(await ids()).toEqual([]);
});
