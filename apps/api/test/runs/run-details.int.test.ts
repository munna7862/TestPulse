import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser } from "../orgs/helpers";

const database = useTestDatabase();

it("[SC-QRY-003] resolves dashboard numbers unambiguously and continues cursor pages within result groups", async () => {
  const db = database.db;
  const app = await createOrgTestApp(db);
  try {
    const viewer = await createUser(app, db, "reader@example.test");
    const org = await db.organization.create({ data: { name: "Org", slug: "org" } });
    await db.orgMember.create({ data: { orgId: org.id, userId: viewer.id, role: "VIEWER" } });
    const project = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
    const startedAt = new Date("2026-12-05T09:00:00Z");
    const finishedAt = new Date("2026-12-05T09:00:01Z");
    await db.testRun.createMany({
      data: [
        { id: "12", runNumber: 15 },
        { id: "legacy-run", runNumber: 12 },
      ].map((run) => ({
        ...run,
        projectId: project.id,
        externalRunId: `ci:${run.id}`,
        branch: "main",
        commitSha: "abcdef0",
        ciProvider: "local",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        shardsCompleted: 1,
        status: "FAILED" as const,
        startedAt,
        finishedAt,
        lastActivityAt: finishedAt,
        durationMs: 1000,
      })),
    });
    const base = `/api/v1/projects/${project.id}/runs`;
    const direct = await callAs(app, viewer, "GET", `${base}/12`);
    expect(direct.json<unknown>()).toMatchObject({ data: { id: "12", runNumber: 15 } });
    const dashboard = await callAs(app, viewer, "GET", `${base}/12?runNumber=12`);
    expect(dashboard.statusCode).toBe(200);
    expect(dashboard.json<unknown>()).toMatchObject({
      data: {
        id: "legacy-run",
        runNumber: 12,
        finishedAt: finishedAt.toISOString(),
        durationMs: 1000,
        shardsCompleted: 1,
      },
    });

    const suite = await db.testSuite.create({
      data: { projectId: project.id, filePath: "tests/web.spec.ts", name: "web" },
    });
    for (const [id, status] of [
      ["failed-z", "FAILED"],
      ["failed-a", "FAILED"],
      ["skip-c", "SKIPPED"],
      ["passed-b", "PASSED"],
    ] as const) {
      const testCase = await db.testCase.create({
        data: {
          projectId: project.id,
          suiteId: suite.id,
          identifier: id,
          title: id,
          titlePath: [id],
          lastStatus: status,
          lastSeenAt: finishedAt,
        },
      });
      await db.testResult.create({
        data: {
          id,
          projectId: project.id,
          runId: "legacy-run",
          testCaseId: testCase.id,
          status,
          retryCount: 0,
          shardIndex: 1,
          durationMs: 1,
          createdAt: finishedAt,
        },
      });
    }
    const results = `${base}/legacy-run/results`;
    const query = new URLSearchParams({ limit: "1" });
    for (const id of ["failed-z", "failed-a", "skip-c", "passed-b"]) {
      const response = await callAs(app, viewer, "GET", `${results}?${query.toString()}`);
      expect(response.statusCode).toBe(200);
      const page = response.json<{ data: Array<{ id: string }>; meta: { cursor: string | null } }>();
      expect(page.data.map((item) => item.id)).toEqual([id]);
      if (id === "passed-b") expect(page.meta.cursor).toBeNull();
      else if (page.meta.cursor) query.set("cursor", page.meta.cursor);
      else throw new Error("Expected another result page");
    }
    const filtered = await callAs(app, viewer, "GET", `${results}?status=PASSED`);
    expect(filtered.json<unknown>()).toMatchObject({ data: [{ id: "passed-b" }] });
  } finally {
    await app.close();
  }
});
