import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import { type QuarantineChangeInput } from "@testpulse/shared";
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
const path = (project: string) => `/api/v1/projects/${project}/quarantines/bulk`;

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

it("[SC-QUA-008] commits eight of ten items and returns every outcome in request order", async () => {
  const success = await Promise.all(Array.from({ length: 8 }, (_, i) => setup(`resolve-${i}`)));
  const closed = await setup("already-closed");
  const sibling = await setup("bulk-sibling", siblingId);
  await callAs(app, member, "PATCH", `/api/v1/projects/${projectId}/quarantines/${closed.id}`, {
    status: "DISMISSED",
    note: "Already reviewed",
  });
  publish.mockClear().mockRejectedValueOnce(new Error("Realtime unavailable"));
  const [first, ...rest] = success;
  if (!first) throw new Error("Expected quarantine fixtures");
  const ids = [first.id, closed.id, sibling.id, ...rest.map(({ id }) => id)];
  const response = await callAs(app, member, "POST", path(projectId), {
    quarantineIds: ids,
    action: { status: "RESOLVED", note: "Fixed" },
  });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    success: true,
    data: [
      { id: first.id, ok: true, status: "RESOLVED", assigneeId: null, changed: true },
      {
        id: closed.id,
        ok: false,
        error: { code: "CONFLICT", message: "This quarantine cannot make that transition." },
      },
      { id: sibling.id, ok: false, error: { code: "NOT_FOUND", message: "Quarantine not found." } },
      ...rest.map(({ id }) => ({ id, ok: true, status: "RESOLVED", assigneeId: null, changed: true })),
    ],
  });
  const { db } = database;
  expect(
    await db.quarantineTransition.count({
      where: { quarantineId: { in: success.map(({ id }) => id) }, toStatus: "RESOLVED", note: "Fixed" },
    }),
  ).toBe(8);
  expect(
    await db.testCase.count({
      where: { id: { in: success.map(({ testCaseId }) => testCaseId) }, isQuarantined: false },
    }),
  ).toBe(8);
  await expect(db.quarantineRecord.findUnique({ where: { id: sibling.id } })).resolves.toEqual(sibling);
  expect(publish.mock.calls.map(([event]) => event.payload.quarantineId)).toEqual(success.map(({ id }) => id));
});

it("[SC-QUA-059] requires Member access to the selected project", async () => {
  const record = await setup("bulk-role");
  const payload = { quarantineIds: [record.id], action: { assigneeId: member.id } };
  const results = await Promise.all([
    callAs(app, null, "POST", path(projectId), payload),
    callAs(app, viewer, "POST", path(projectId), payload),
    callAs(app, outsider, "POST", path(projectId), payload),
  ]);
  expect(results.map(({ statusCode }) => statusCode)).toEqual([401, 403, 404]);
  await expect(database.db.quarantineRecord.findUnique({ where: { id: record.id } })).resolves.toEqual(record);
  expect(publish).not.toHaveBeenCalled();
});

it("[SC-QUA-060] validates whole batches and applies assignment once without no-op events", async () => {
  const record = await setup("bulk-assignment");
  const endpoint = path(projectId);
  const action = { assigneeId: member.id };
  for (const quarantineIds of [
    [],
    [record.id, record.id.toUpperCase()],
    [record.id, "invalid"],
    [record.id, ...Array.from({ length: 100 }, () => randomUUID())],
  ]) {
    expect((await callAs(app, member, "POST", endpoint, { quarantineIds, action })).statusCode).toBe(400);
  }
  expect(publish).not.toHaveBeenCalled();
  await expect(database.db.quarantineRecord.findUnique({ where: { id: record.id } })).resolves.toEqual(record);
  const missingNote = await callAs(app, member, "POST", endpoint, {
    quarantineIds: [record.id],
    action: { status: "RESOLVED" },
  });
  expect(missingNote.statusCode).toBe(200);
  expect(missingNote.json()).toEqual({
    success: true,
    data: [{ id: record.id, ok: false, error: { code: "VALIDATION_ERROR", message: "Provide a closing note." } }],
  });
  expect(publish).not.toHaveBeenCalled();
  const quarantineIds = [record.id, ...Array.from({ length: 99 }, () => randomUUID())];
  const assigned = await callAs(app, member, "POST", endpoint, { quarantineIds, action });
  expect(assigned.statusCode).toBe(200);
  expect(assigned.json()).toEqual({
    success: true,
    data: [
      { id: record.id, ok: true, status: "INVESTIGATING", assigneeId: member.id, changed: true },
      ...quarantineIds
        .slice(1)
        .map((id) => ({ id, ok: false, error: { code: "NOT_FOUND", message: "Quarantine not found." } })),
    ],
  });
  const noOp = await callAs(app, member, "POST", endpoint, { quarantineIds: [record.id], action });
  expect(noOp.statusCode).toBe(200);
  expect(noOp.json()).toMatchObject({ data: [{ id: record.id, ok: true, changed: false }] });
  expect(publish).toHaveBeenCalledTimes(1);
});
