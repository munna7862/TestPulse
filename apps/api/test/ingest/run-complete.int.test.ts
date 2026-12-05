import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { generateApiKeySecret } from "../../src/modules/api-keys/api-keys.service";
import { completeRun } from "../../src/modules/ingest/run-complete.service";

const database = useTestDatabase();

it("[SC-ING-007] finalizes a preexisting run using stored failures even when its counters are stale", async () => {
  const db = database.db;
  const org = await db.organization.create({ data: { name: "Org", slug: "org" } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Project", slug: "project" } });
  const user = await db.user.create({ data: { name: "Owner", email: "owner@example.test" } });
  const { plaintextKey: _plaintextKey, ...hashed } = generateApiKeySecret();
  const key = await db.apiKey.create({
    data: { ...hashed, orgId: org.id, projectId: project.id, createdById: user.id, name: "CI" },
  });
  const startedAt = new Date("2026-12-05T07:00:00Z");
  const run = await db.testRun.create({
    data: {
      projectId: project.id,
      runNumber: 1,
      externalRunId: "ci:1",
      branch: "main",
      commitSha: "abcdef0",
      ciProvider: "github",
      runner: "playwright",
      reporterVersion: "1",
      shardTotal: 1,
      startedAt,
      lastActivityAt: startedAt,
    },
  });
  const suite = await db.testSuite.create({
    data: { projectId: project.id, filePath: "tests/web.spec.ts", name: "web" },
  });
  const testCase = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      title: "renders",
      titlePath: ["renders"],
      identifier: "legacy-web-test",
      lastSeenAt: startedAt,
      lastStatus: "FAILED",
      isQuarantined: true,
    },
  });
  await db.testResult.create({
    data: {
      projectId: project.id,
      runId: run.id,
      testCaseId: testCase.id,
      status: "FAILED",
      shardIndex: 1,
      retryCount: 0,
      durationMs: 50,
    },
  });

  const finishedAt = "2026-12-05T07:00:03Z";
  const completion = await completeRun(
    db,
    { orgId: org.id, projectId: project.id, apiKeyId: key.id },
    run.id,
    { shardIndex: 1, outcome: "passed", finishedAt },
    () => new Date(finishedAt),
  );
  expect(completion.event).toMatchObject({ status: "FAILED", counters: { total: 1, failed: 1, quarantinedFailed: 1 } });
  expect(await db.testRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
    status: "FAILED",
    totalCount: 1,
    failedCount: 1,
    quarantinedFailedCount: 1,
  });
});
