import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser } from "../orgs/helpers";

const database = useTestDatabase();

it("[SC-QRY-001] [SC-QRY-002] includes both creation-date bounds and paginates through legacy run IDs", async () => {
  const db = database.db;
  const app = await createOrgTestApp(db);
  try {
    const viewer = await createUser(app, db, "viewer@example.test");
    const org = await db.organization.create({ data: { name: "Own", slug: "own" } });
    await db.orgMember.create({ data: { orgId: org.id, userId: viewer.id, role: "VIEWER" } });
    const project = await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } });
    const startedAt = new Date("2026-12-01T00:00:00Z");
    const from = "2026-12-02T00:00:00.000Z";
    const to = "2026-12-03T00:00:00.999Z";
    await db.testRun.createMany({
      data: [from, to, "2026-12-03T00:00:01Z"].map((createdAt, index) => ({
        id: `run-legacy-${index}`,
        projectId: project.id,
        runNumber: index + 1,
        externalRunId: `ci:${index}`,
        branch: "main",
        commitSha: "abcdef0",
        ciProvider: "local",
        runner: "playwright",
        reporterVersion: "1",
        shardTotal: 1,
        startedAt,
        finishedAt: new Date(createdAt),
        lastActivityAt: new Date(createdAt),
        createdAt: new Date(createdAt),
        status: "FAILED",
        durationMs: 1000,
        shardsCompleted: 1,
      })),
    });
    const query = new URLSearchParams({ from, to, limit: "1" });
    const base = `/api/v1/projects/${project.id}/runs`;
    const initial = await callAs(app, viewer, "GET", `${base}?${query.toString()}`);
    expect(initial.statusCode).toBe(200);
    const first = initial.json<{ data: Array<{ id: string }>; meta: { cursor: string } }>();
    expect(first.data).toMatchObject([
      { id: "run-legacy-1", finishedAt: to, status: "FAILED", durationMs: 1000, shardsCompleted: 1 },
    ]);
    query.set("cursor", first.meta.cursor);
    const second = await callAs(app, viewer, "GET", `${base}?${query.toString()}`);
    expect(second.statusCode).toBe(200);
    expect(second.json<unknown>()).toMatchObject({ data: [{ id: "run-legacy-0" }], meta: { cursor: null } });
  } finally {
    await app.close();
  }
});
