import { useTestDatabase } from "@testpulse/db/testing";
import { OpenQuarantineResponseSchema, type QuarantineChangeInput } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let member: TestUser;
let viewer: TestUser;
let outsider: TestUser;
let projectId: string;
let testCaseId: string;
let siblingCaseId: string;
let separateCaseId: string;
let outageCaseId: string;
let separateProjectId: string;
let orgId: string;
const reason = "A flaky checkout test";
const path = (project: string, test: string) => `/api/v1/projects/${project}/test-cases/${test}/quarantine`;
const publish = vi.fn<(input: QuarantineChangeInput) => Promise<boolean>>().mockResolvedValue(true);

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db, { realtimePublisher: { emit: vi.fn(), emitQuarantineChange: publish } });
  member = await createUser(app, db, "route-member@example.test");
  viewer = await createUser(app, db, "route-viewer@example.test");
  outsider = await createUser(app, db, "route-outsider@example.test");
  const org = await db.organization.create({ data: { name: "Main", slug: "main" } });
  const separate = await db.organization.create({ data: { name: "Separate", slug: "separate" } });
  orgId = org.id;
  await db.orgMember.createMany({
    data: [
      { orgId, userId: member.id, role: "MEMBER" },
      { orgId, userId: viewer.id, role: "VIEWER" },
      { orgId: separate.id, userId: outsider.id, role: "OWNER" },
    ],
  });
  const createProject = (owner: string, slug: string) =>
    db.project.create({ data: { orgId: owner, slug, name: slug, slaDays: 7 } });
  projectId = (await createProject(orgId, "target")).id;
  const siblingId = (await createProject(orgId, "sibling")).id;
  separateProjectId = (await createProject(separate.id, "other")).id;
  async function makeCase(tenantId: string, name: string) {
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
    return test.id;
  }
  testCaseId = await makeCase(projectId, "opens");
  siblingCaseId = await makeCase(siblingId, "sibling");
  separateCaseId = await makeCase(separateProjectId, "separate");
  outageCaseId = await makeCase(projectId, "outage");
});

afterAll(async () => {
  await app?.close();
});

it("[SC-QUA-002] and [SC-QUA-019] reject invalid input, anonymous, Viewer, foreign or sibling cases without events", async () => {
  const endpoint = path(projectId, testCaseId);
  const payload = { reason };
  const results = await Promise.all([
    callAs(app, null, "POST", endpoint, payload),
    callAs(app, viewer, "POST", endpoint, payload),
    callAs(app, outsider, "POST", endpoint, payload),
    callAs(app, member, "POST", path(separateProjectId, separateCaseId), payload),
    callAs(app, member, "POST", path(projectId, siblingCaseId), payload),
    callAs(app, member, "POST", endpoint, { reason: "   " }),
    callAs(app, member, "POST", endpoint, { ...payload, projectId: separateProjectId }),
    callAs(app, member, "POST", endpoint, { ...payload, assigneeId: outsider.id }),
  ]);
  expect(results.map((r) => r.statusCode)).toEqual([401, 403, 404, 404, 404, 400, 400, 400]);
  expect(publish).not.toHaveBeenCalled();
  await expect(database.db.quarantineRecord.count()).resolves.toBe(0);
});

it("[SC-QUA-001] and [SC-QUA-003] commit once and publish a lean event only after commit", async () => {
  publish.mockImplementationOnce(async (input) => {
    const record = await database.db.quarantineRecord.findFirst({ where: { projectId, testCaseId } });
    if (!record) throw new Error("Realtime was called before quarantine was visible.");
    expect(input).toEqual({
      orgId,
      projectId,
      occurredAt: record.createdAt.toISOString(),
      payload: { quarantineId: record.id, testCaseId, status: "ACTIVE", assigneeId: member.id },
    });
    expect(record.status).toBe("ACTIVE");
    await expect(
      database.db.quarantineTransition.count({ where: { projectId, quarantineId: record.id } }),
    ).resolves.toBe(1);
    await expect(database.db.testCase.findUnique({ where: { id: testCaseId } })).resolves.toMatchObject({
      isQuarantined: true,
    });
    return true;
  });
  const endpoint = path(projectId, testCaseId);
  const payload = { reason, assigneeId: member.id };
  const responses = await Promise.all([
    callAs(app, member, "POST", endpoint, payload),
    callAs(app, member, "POST", endpoint, payload),
  ]);
  expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409]);
  const reply = responses.find(({ statusCode }) => statusCode === 201);
  expect(OpenQuarantineResponseSchema.parse(reply?.json())).toMatchObject({
    success: true,
    data: { projectId, testCaseId, reason, assigneeId: member.id, status: "ACTIVE" },
  });
  await expect.poll(() => publish.mock.calls.length).toBe(1);
  await expect(publish.mock.results[0]?.value).resolves.toBe(true);
});

it("[SC-QUA-019] keeps the successful response and stored record when realtime fails", async () => {
  publish.mockRejectedValueOnce(new Error("Realtime unavailable"));
  const result = await callAs(app, member, "POST", path(projectId, outageCaseId), { reason });
  expect(result.statusCode).toBe(201);
  await expect(
    database.db.quarantineRecord.findFirst({ where: { projectId, testCaseId: outageCaseId } }),
  ).resolves.toMatchObject({
    status: "ACTIVE",
    assigneeId: null,
  });
});
