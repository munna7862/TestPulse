import { useTestDatabase } from "@testpulse/db/testing";
import { ApiFailureSchema, type QuarantineChangeInput } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let member: TestUser;
let viewer: TestUser;
let outsider: TestUser;
let orgId: string;
let projectId: string;
let siblingId: string;
const publish = vi.fn<(input: QuarantineChangeInput) => Promise<boolean>>();
const path = (project: string, quarantine: string) => `/api/v1/projects/${project}/quarantines/${quarantine}`;

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db, { realtimePublisher: { emit: vi.fn(), emitQuarantineChange: publish } });
  member = await createUser(app, db, "change-member@example.test");
  viewer = await createUser(app, db, "change-viewer@example.test");
  outsider = await createUser(app, db, "change-outsider@example.test");
  const org = await db.organization.create({ data: { name: "Target", slug: "target" } });
  orgId = org.id;
  await db.orgMember.createMany({
    data: [
      { orgId, userId: member.id, role: "MEMBER" },
      { orgId, userId: viewer.id, role: "VIEWER" },
    ],
  });
  const makeProject = (slug: string) => db.project.create({ data: { orgId, slug, name: slug } });
  projectId = (await makeProject("primary")).id;
  siblingId = (await makeProject("sibling")).id;
});

beforeEach(() => {
  publish.mockReset().mockResolvedValue(true);
});

afterAll(async () => {
  await app?.close();
});

async function setup(name: string, tenantId = projectId) {
  const { db } = database;
  const suite = await db.testSuite.create({ data: { projectId: tenantId, filePath: name + ".spec.ts", name } });
  const test = await db.testCase.create({
    data: {
      projectId: tenantId,
      suiteId: suite.id,
      titlePath: [name],
      title: name,
      identifier: name,
      lastStatus: "FAILED",
      lastSeenAt: new Date(),
    },
  });
  return openQuarantine(db, { orgId, projectId: tenantId, userId: member.id }, test.id, { reason: "Repeated failure" });
}

it("[SC-QUA-022] denies unauthorized, Viewer, foreign, and sibling changes without writing or publishing", async () => {
  const record = await setup("forbidden", siblingId);
  const correct = path(siblingId, record.id);
  const payload = { status: "INVESTIGATING" };
  const responses = await Promise.all([
    callAs(app, null, "PATCH", correct, payload),
    callAs(app, viewer, "PATCH", correct, payload),
    callAs(app, outsider, "PATCH", correct, payload),
    callAs(app, member, "PATCH", path(projectId, record.id), payload),
  ]);
  expect(responses.map((r) => r.statusCode)).toEqual([401, 403, 404, 404]);
  await expect(database.db.quarantineRecord.findUnique({ where: { id: record.id } })).resolves.toEqual(record);
  expect(publish).not.toHaveBeenCalled();
});

it("[SC-QUA-023] rejects malformed payloads, wrong states, and missing closing text", async () => {
  const record = await setup("invalid");
  const endpoint = path(projectId, record.id);
  for (const payload of [
    {},
    { note: "note only" },
    { status: "ACTIVE" },
    { status: "RESOLVED", note: "x".repeat(1001) },
    { assigneeId: "not-a-uuid" },
    { assigneeId: viewer.id },
    { status: "INVESTIGATING", projectId: siblingId },
  ]) {
    expect((await callAs(app, member, "PATCH", endpoint, payload)).statusCode).toBe(400);
  }
  const noNote = await callAs(app, member, "PATCH", endpoint, { status: "RESOLVED", note: "   " });
  expect(noNote.statusCode).toBe(400);
  expect(ApiFailureSchema.parse(noNote.json()).error.details).toEqual({ reason: "QUARANTINE_CLOSING_NOTE_REQUIRED" });
  await expect(database.db.quarantineRecord.findUnique({ where: { id: record.id } })).resolves.toEqual(record);
  expect(publish).not.toHaveBeenCalled();
});

it("[SC-QUA-024] returns committed changes, publishes lean events, and ignores no-ops", async () => {
  const record = await setup("change");
  const endpoint = path(projectId, record.id);
  const assigned = await callAs(app, member, "PATCH", endpoint, { assigneeId: member.id });
  expect(assigned.statusCode).toBe(200);
  expect(assigned.json()).toMatchObject({
    success: true,
    data: { id: record.id, projectId, testCaseId: record.testCaseId, status: "INVESTIGATING", assigneeId: member.id },
  });
  await expect.poll(() => publish.mock.calls.length).toBe(1);
  const unchanged = await callAs(app, member, "PATCH", endpoint, { assigneeId: member.id });
  expect(unchanged.statusCode).toBe(200);
  expect(publish).toHaveBeenCalledTimes(1);

  publish.mockImplementationOnce(async (input) => {
    const stored = await database.db.quarantineRecord.findUniqueOrThrow({ where: { id: record.id } });
    expect(stored.status).toBe("RESOLVED");
    await expect(database.db.testCase.findUnique({ where: { id: record.testCaseId } })).resolves.toMatchObject({
      isQuarantined: false,
    });
    expect(input).toEqual({
      orgId,
      projectId,
      occurredAt: stored.updatedAt.toISOString(),
      payload: { quarantineId: record.id, testCaseId: record.testCaseId, status: "RESOLVED", assigneeId: member.id },
    });
    return true;
  });
  const resolved = await callAs(app, member, "PATCH", endpoint, { status: "RESOLVED", note: "  Fixed  " });
  expect(resolved.statusCode).toBe(200);
  expect(resolved.json()).toMatchObject({ success: true, data: { status: "RESOLVED", closingNote: "Fixed" } });
  await expect.poll(() => publish.mock.calls.length).toBe(2);
  await expect(publish.mock.results[1]?.value).resolves.toBe(true);
  const reopened = await callAs(app, member, "PATCH", endpoint, { status: "INVESTIGATING" });
  expect(reopened.statusCode).toBe(409);
  expect(ApiFailureSchema.parse(reopened.json()).error.details).toEqual({ reason: "INVALID_QUARANTINE_TRANSITION" });
  expect(publish).toHaveBeenCalledTimes(2);
});

it("[SC-QUA-024] keeps the successful dismissal when realtime rejects delivery", async () => {
  const record = await setup("outage");
  publish.mockRejectedValueOnce(new Error("Realtime unavailable"));
  const response = await callAs(app, member, "PATCH", path(projectId, record.id), {
    status: "DISMISSED",
    note: "Not flaky",
  });
  expect(response.statusCode).toBe(200);
  await expect(database.db.quarantineRecord.findUnique({ where: { id: record.id } })).resolves.toMatchObject({
    status: "DISMISSED",
    closingNote: "Not flaky",
  });
  expect(publish).toHaveBeenCalledTimes(1);
});
