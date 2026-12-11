import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { changeQuarantine } from "../../src/modules/quarantine/change-quarantine.service";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
const time = new Date("2026-12-10T12:00:00Z");
let app: FastifyInstance;
let member: TestUser;
let viewer: TestUser;
let outsider: TestUser;
let orgId: string;
let projectId: string;
let siblingId: string;
const path = (project: string, test: string) => `/api/v1/projects/${project}/test-cases/${test}`;

beforeAll(async () => {
  const db = database.db;
  app = await createOrgTestApp(db);
  member = await createUser(app, db, "reference-member@example.test");
  viewer = await createUser(app, db, "reference-viewer@example.test");
  outsider = await createUser(app, db, "reference-outsider@example.test");
  const org = await db.organization.create({ data: { name: "Case team", slug: "cases" } });
  orgId = org.id;
  await db.orgMember.createMany({
    data: [
      { orgId, userId: member.id, role: "MEMBER" },
      { orgId, userId: viewer.id, role: "VIEWER" },
    ],
  });
  projectId = (await db.project.create({ data: { orgId, name: "Project", slug: "project" } })).id;
  siblingId = (await db.project.create({ data: { orgId, name: "Sibling", slug: "sibling" } })).id;
});

afterAll(async () => {
  await app?.close();
});

async function prepare(name: string, project = projectId) {
  const db = database.db;
  const suite = await db.testSuite.create({ data: { projectId: project, filePath: name + ".spec.ts", name } });
  const test = await db.testCase.create({
    data: {
      projectId: project,
      suiteId: suite.id,
      titlePath: [name],
      title: name,
      identifier: name,
      lastStatus: "FAILED",
      lastSeenAt: time,
    },
  });
  const ctx = { orgId, projectId: project, userId: member.id };
  return { db, test, ctx, endpoint: path(project, test.id) };
}

it("[SC-QUA-028] exposes null, open, closed, and re-quarantined references to a Viewer", async () => {
  const { db, test, ctx, endpoint } = await prepare("lifecycle");
  const reference = async (quarantine: { id: string; status: string } | null, isQuarantined: boolean) => {
    const response = await callAs(app, viewer, "GET", endpoint);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ success: true, data: { id: test.id, quarantine, isQuarantined } });
    expect(response.body).not.toContain("Sensitive reason stays on quarantine detail");
  };
  await reference(null, false);
  const input = { reason: "Sensitive reason stays on quarantine detail" };
  const first = await openQuarantine(db, ctx, test.id, input, time);
  await reference({ id: first.id, status: "ACTIVE" }, true);
  await changeQuarantine(db, ctx, first.id, { status: "RESOLVED", note: "Fixed" }, time);
  await reference({ id: first.id, status: "RESOLVED" }, false);
  const replacement = await openQuarantine(db, ctx, test.id, input, new Date(time.getTime() - 1));
  // Prefer the actual open record even if its creation timestamp sorts before an older closed record.
  await reference({ id: replacement.id, status: "ACTIVE" }, true);
});

it("[SC-QUA-028] breaks ties for closed records by descending ID", async () => {
  const { db, test, ctx, endpoint } = await prepare("ties");
  const first = await openQuarantine(db, ctx, test.id, { reason: "Old" }, time);
  await changeQuarantine(db, ctx, first.id, { status: "RESOLVED", note: "Fixed" }, time);
  const second = await openQuarantine(db, ctx, test.id, { reason: "Again" }, time);
  await changeQuarantine(db, ctx, second.id, { status: "DISMISSED", note: "Not flaky" }, time);
  const expected = first.id > second.id ? { id: first.id, status: "RESOLVED" } : { id: second.id, status: "DISMISSED" };
  const response = await callAs(app, viewer, "GET", endpoint);
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ data: { quarantine: expected, isQuarantined: false } });
});

it("[SC-QUA-029] excludes other cases or projects and keeps the project list unchanged", async () => {
  const own = await prepare("without-record");
  const other = await prepare("other-case");
  const sibling = await prepare("sibling-case", siblingId);
  await openQuarantine(other.db, other.ctx, other.test.id, { reason: "Other case" }, time);
  await openQuarantine(sibling.db, sibling.ctx, sibling.test.id, { reason: "Other project" }, time);
  const results = await Promise.all([
    callAs(app, null, "GET", own.endpoint),
    callAs(app, outsider, "GET", own.endpoint),
    callAs(app, viewer, "GET", path(projectId, sibling.test.id)),
    callAs(app, viewer, "GET", own.endpoint),
    callAs(app, viewer, "GET", `/api/v1/projects/${projectId}/test-cases`),
  ]);
  expect(results.map((result) => result.statusCode)).toEqual([401, 404, 404, 200, 200]);
  expect(results[3]?.json()).toMatchObject({ data: { quarantine: null } });
  expect(results[4]?.body).not.toContain('"quarantine":');
});
