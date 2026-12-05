import { expect, it } from "vitest";
import { type ResultWrite, withResultRunLocks } from "../src/result-run-locks";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const receivedAt = new Date("2026-11-29T08:00:00Z");

it("[SC-ING-023] confines bulk result and case updates to the locked run and project", async () => {
  const org = await database.db.organization.create({ data: { name: "Org", slug: "org" } });
  const first = await database.db.project.create({ data: { orgId: org.id, name: "A", slug: "a" } });
  const second = await database.db.project.create({ data: { orgId: org.id, name: "B", slug: "b" } });
  const seed = async (projectId: string) => {
    const run = await database.db.testRun.create({
      data: {
        projectId,
        runNumber: 1,
        externalRunId: "run",
        branch: "main",
        commitSha: "abcdef0",
        ciProvider: "local",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        startedAt: receivedAt,
        lastActivityAt: receivedAt,
      },
    });
    const suite = await database.db.testSuite.create({
      data: { projectId, filePath: "t.spec.ts", name: "t.spec.ts" },
    });
    const testCase = await database.db.testCase.create({
      data: {
        projectId,
        suiteId: suite.id,
        identifier: "case",
        title: "test",
        titlePath: ["test"],
        lastStatus: "PASSED",
        lastSeenAt: new Date("2026-11-29T07:59:00Z"),
        tags: ["existing"],
      },
    });
    return { run, testCase };
  };
  const owning = await seed(first.id);
  const sibling = await seed(second.id);
  const ctx = { orgId: org.id, projectId: first.id };
  const result: ResultWrite = {
    testCaseId: owning.testCase.id,
    status: "FAILED",
    retryCount: 1,
    durationMs: 3,
    errorMessage: "failure",
    stackTrace: null,
    shardIndex: 1,
    tags: ["smoke"],
  };
  await withResultRunLocks(database.db, ctx, owning.run.id, async (_tx, { run, store }) => {
    expect(run?.id).toBe(owning.run.id);
    await store([], receivedAt);
    await store([result], receivedAt);
    const { tags: _tags, ...withoutTags } = result;
    const rerun = { ...withoutTags, status: "FLAKY", retryCount: 2, errorMessage: null } as const;
    await store([rerun], receivedAt);
    await store([rerun], new Date("2026-11-29T08:01:00Z"));
  });
  expect(await database.db.testResult.findMany()).toMatchObject([
    { runId: owning.run.id, projectId: first.id, status: "FLAKY", retryCount: 2, errorMessage: null },
  ]);
  expect(await database.db.testCase.findUniqueOrThrow({ where: { id: owning.testCase.id } })).toMatchObject({
    lastSeenAt: receivedAt,
    lastStatus: "FLAKY",
    tags: ["smoke"],
  });
  expect(await database.db.testCase.findUniqueOrThrow({ where: { id: sibling.testCase.id } })).toMatchObject({
    lastStatus: "PASSED",
    tags: ["existing"],
  });

  await expect(
    withResultRunLocks(database.db, ctx, sibling.run.id, async (_tx, { store }) => {
      await store([result], receivedAt);
    }),
  ).rejects.toThrow("Result storage requires an active locked run");
  for (const invalid of [
    { orgId: "missing", projectId: first.id },
    { orgId: org.id, projectId: "missing" },
  ]) {
    await expect(
      withResultRunLocks(database.db, invalid, owning.run.id, () => Promise.reject(new Error("unscoped callback"))),
    ).resolves.toBeUndefined();
  }
});
