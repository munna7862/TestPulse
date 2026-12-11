import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { analyzeCompletedRun } from "../../src/queues/flaky-analysis";
import { callAs, createOrgTestApp, createUser } from "../orgs/helpers";

const database = useTestDatabase();
const now = new Date("2026-12-10T00:00:00Z");

async function fixture(slug: string) {
  const db = database.db;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { name: slug, slug, orgId: org.id } });
  const suite = await db.testSuite.create({
    data: { projectId: project.id, filePath: "cases.spec.ts", name: "cases" },
  });
  const caseOf = (identifier: string) =>
    db.testCase.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        identifier,
        title: identifier,
        titlePath: [identifier],
        lastStatus: "PASSED",
        lastSeenAt: now,
      },
    });
  const latest = await caseOf("updated");
  const unrelated = await caseOf("unrelated");
  const runOf = (runNumber: number, status: "PASSED" | "RUNNING" | "CANCELLED", branch = "main") => {
    const time = new Date(now.getTime() + runNumber * 1000);
    return db.testRun.create({
      data: {
        projectId: project.id,
        runNumber,
        externalRunId: String(runNumber),
        status,
        branch,
        commitSha: runNumber.toString(16).padStart(7, "0"),
        ciProvider: "github",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        shardsCompleted: status === "RUNNING" ? 0 : 1,
        startedAt: time,
        finishedAt: status === "RUNNING" ? null : time,
        lastActivityAt: time,
      },
    });
  };
  const result = (run: Awaited<ReturnType<typeof runOf>>, testCaseId: string, status: "PASSED" | "FLAKY") =>
    db.testResult.create({
      data: {
        projectId: project.id,
        runId: run.id,
        testCaseId,
        status,
        retryCount: status === "FLAKY" ? 1 : 0,
        durationMs: 10,
        shardIndex: 1,
        createdAt: run.startedAt,
      },
    });
  const run = (runId: string, time = now) =>
    analyzeCompletedRun(db, { orgId: org.id, projectId: project.id, runId }, time);
  const get = (id = latest.id) => db.testCase.findUniqueOrThrow({ where: { id } });
  return { db, org, project, latest, unrelated, caseOf, runOf, result, run, get };
}

it("[SC-FLK-012] scores only completed same-project history and updates only cases in the queued run", async () => {
  const f = await fixture("scoring");
  const first = await f.runOf(1, "PASSED");
  const other = await f.runOf(2, "PASSED");
  const running = await f.runOf(3, "RUNNING");
  const cancelled = await f.runOf(4, "CANCELLED");
  const next = await f.runOf(5, "PASSED");
  await f.result(first, f.latest.id, "FLAKY");
  await f.result(other, f.unrelated.id, "FLAKY");
  await f.result(running, f.latest.id, "FLAKY");
  await f.result(cancelled, f.latest.id, "FLAKY");
  await f.run(running.id);
  await f.run(cancelled.id);
  expect(await f.get()).toMatchObject({ flakyState: "STABLE", flakyScore: 0 });
  await f.run(first.id);
  expect(await f.get()).toMatchObject({ flakyState: "SUSPECTED", flakyScore: 35, lastFlakyAt: null });
  expect(await f.get(f.unrelated.id)).toMatchObject({ flakyState: "STABLE", flakyScore: 0 });
  await f.result(next, f.latest.id, "FLAKY");
  await f.run(next.id);
  expect(await f.get()).toMatchObject({ flakyState: "FLAKY", flakyScore: 75, lastFlakyAt: now });
  const snapshot = await f.get();
  await Promise.all([f.run(first.id, next.startedAt), f.run(next.id, next.startedAt)]);
  expect(await f.get()).toEqual(snapshot);
});

it("[SC-FLK-012] clears stale flags after twenty clean tracked passes even with untracked runs in between", async () => {
  const f = await fixture("decay");
  await f.db.testCase.update({
    where: { id: f.latest.id },
    data: { flakyState: "FLAKY", flakyScore: 90, lastFlakyAt: now },
  });
  let newest = "";
  for (let i = 1; i <= 41; i++) {
    const run = await f.runOf(i, "PASSED", i % 2 ? "feature" : "main");
    await f.result(run, f.latest.id, i % 2 ? "FLAKY" : "PASSED");
    if (i === 38) {
      await f.run(run.id);
      expect((await f.get()).flakyState).toBe("FLAKY");
    }
    newest = run.id;
  }
  await f.run(newest);
  expect(await f.get()).toMatchObject({ flakyState: "STABLE", flakyScore: 0, lastFlakyAt: now });
});

it("[SC-FLK-012] ignores inconsistent tenant job data and deleted projects", async () => {
  const target = await fixture("target");
  const other = await fixture("foreign");
  const run = await target.runOf(1, "PASSED");
  await target.result(run, target.latest.id, "FLAKY");
  await other.run(run.id);
  await analyzeCompletedRun(target.db, { orgId: other.org.id, projectId: target.project.id, runId: run.id }, now);
  expect(await target.get()).toMatchObject({ flakyState: "STABLE", flakyScore: 0 });
  await target.db.project.update({ where: { id: target.project.id }, data: { deletedAt: now } });
  await target.run(run.id);
  expect(await target.get()).toMatchObject({ flakyState: "STABLE", flakyScore: 0 });
});

it("[SC-FLK-012] advances batches without missing cases or updating cases outside the run", async () => {
  const f = await fixture("batches");
  const completed = await f.runOf(1, "PASSED");
  const cases = await Promise.all(Array.from({ length: 26 }, (_, i) => f.caseOf(`batch-case-${i}`)));
  await f.db.testResult.createMany({
    data: cases.map(({ id }) => ({
      projectId: f.project.id,
      runId: completed.id,
      testCaseId: id,
      status: "FLAKY",
      retryCount: 1,
      durationMs: 10,
      shardIndex: 1,
    })),
  });
  await f.run(completed.id);
  expect(
    await f.db.testCase.count({
      where: { projectId: f.project.id, flakyState: "SUSPECTED", flakyScore: 35 },
    }),
  ).toBe(26);
  expect((await f.get()).flakyState).toBe("STABLE");
});

it("[SC-FLK-016] returns stored explanation evidence without adding a reasons-only event", async () => {
  const f = await fixture("explanation");
  const app = await createOrgTestApp(f.db);
  try {
    const viewer = await createUser(app, f.db, "explanation-viewer@example.test");
    await f.db.orgMember.create({ data: { orgId: f.org.id, userId: viewer.id, role: "VIEWER" } });
    const readCase = (id = f.latest.id) =>
      callAs(app, viewer, "GET", `/api/v1/projects/${f.project.id}/test-cases/${id}`);
    const legacy = await readCase();
    expect(legacy.statusCode).toBe(200);
    expect(legacy.json<unknown>()).toMatchObject({ data: { flakyReasons: null } });

    const flaky = await f.runOf(1, "PASSED");
    await f.result(flaky, f.latest.id, "FLAKY");
    await f.run(flaky.id);
    const detected = await readCase();
    expect(detected.json<unknown>()).toMatchObject({
      data: { flakyState: "SUSPECTED", flakyScore: 35, flakyReasons: [{ kind: "retry-flakes", count: 1 }] },
    });

    await f.db.project.update({ where: { id: f.project.id }, data: { flakyWindow: 5 } });
    // Editing settings does not rewrite a prior assessment.
    expect((await readCase()).json<unknown>()).toEqual(detected.json<unknown>());
    const streak = await Promise.all([2, 3, 4, 5, 6].map((index) => f.runOf(index, "PASSED")));
    for (const run of streak) await f.result(run, f.latest.id, "PASSED");
    const newest = streak.at(-1);
    if (!newest) throw new Error("Expected a completed run");
    await f.result(newest, f.unrelated.id, "PASSED");
    await f.run(newest.id);
    const current = await readCase();
    expect(current.json<unknown>()).toMatchObject({
      data: {
        flakyState: "SUSPECTED",
        flakyScore: 35,
        flakyReasons: [{ kind: "awaiting-clean-passes", count: 5 }],
      },
    });
    expect((await readCase(f.unrelated.id)).json<unknown>()).toMatchObject({
      data: { flakyState: "STABLE", flakyReasons: [] },
    });
    expect(await f.db.flakyStateChange.count({ where: { projectId: f.project.id } })).toBe(1);
  } finally {
    await app.close();
  }
});
