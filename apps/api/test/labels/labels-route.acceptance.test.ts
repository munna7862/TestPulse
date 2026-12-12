import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let viewer: TestUser;
let member: TestUser;
let projectId: string;
let siblingProjectId: string;
let caseId: string;
let otherCaseId: string;
let siblingCaseId: string;

const labelsPath = (testCase = caseId, project = projectId) =>
  `/api/v1/projects/${project}/test-cases/${testCase}/labels`;

async function createCase(project: string, title: string) {
  const { db } = database;
  const suite = await db.testSuite.create({ data: { projectId: project, name: title, filePath: `${title}.spec.ts` } });
  const row = await db.testCase.create({
    data: {
      projectId: project,
      suiteId: suite.id,
      title,
      titlePath: [title],
      identifier: title,
      lastStatus: "FAILED",
      lastSeenAt: new Date(),
    },
  });
  return row.id;
}

async function listByLabel(label: string, project = projectId) {
  const response = await callAs(
    app,
    viewer,
    "GET",
    `/api/v1/projects/${project}/test-cases?label=${encodeURIComponent(label)}`,
  );
  expect(response.statusCode).toBe(200);
  return response.json<{ data: Array<{ id: string; labels: string[] }> }>().data.map((row) => row.id);
}

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "labels-reader@example.test");
  member = await createUser(app, db, "labels-writer@example.test");
  const org = await db.organization.create({ data: { name: "Labels", slug: "labels" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: member.id, role: "MEMBER" },
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
    ],
  });
  projectId = (await db.project.create({ data: { orgId: org.id, name: "Web", slug: "web" } })).id;
  siblingProjectId = (await db.project.create({ data: { orgId: org.id, name: "API", slug: "api" } })).id;
  caseId = await createCase(projectId, "checkout");
  otherCaseId = await createCase(projectId, "profile");
  siblingCaseId = await createCase(siblingProjectId, "login");
});

afterAll(async () => {
  await app?.close();
});

it("[SC-ANN-005] adds and removes labels, and the test case list filters by a label only while it is applied", async () => {
  const set = await callAs(app, member, "PUT", labelsPath(), {
    labels: [" needs-triage ", "Payments", "needs-triage"],
  });
  expect(set.statusCode).toBe(200);
  expect(set.json()).toEqual({ success: true, data: { labels: ["needs-triage", "Payments"] } });
  await callAs(app, member, "PUT", labelsPath(otherCaseId), { labels: ["payments-api"] });
  await callAs(app, member, "PUT", labelsPath(siblingCaseId, siblingProjectId), { labels: ["needs-triage"] });

  expect(await listByLabel("needs-triage")).toEqual([caseId]);
  expect(await listByLabel("Payments")).toEqual([caseId]);

  const suggestions = await callAs(app, viewer, "GET", `/api/v1/projects/${projectId}/labels?q=pay`);
  expect(suggestions.json()).toEqual({ success: true, data: ["Payments", "payments-api"] });
  const all = await callAs(app, viewer, "GET", `/api/v1/projects/${projectId}/labels`);
  expect(all.json<{ data: string[] }>().data).toEqual(["needs-triage", "Payments", "payments-api"]);

  const removed = await callAs(app, member, "PUT", labelsPath(), { labels: ["Payments"] });
  expect(removed.json()).toEqual({ success: true, data: { labels: ["Payments"] } });
  expect(await listByLabel("needs-triage")).toEqual([]);
  expect(await listByLabel("needs-triage", siblingProjectId)).toEqual([siblingCaseId]);
  const cleared = await callAs(app, member, "PUT", labelsPath(), { labels: [] });
  expect(cleared.json()).toEqual({ success: true, data: { labels: [] } });
  expect(await listByLabel("Payments")).toEqual([]);
});

it("[SC-ANN-005] refuses viewers, other projects' test cases and invalid labels", async () => {
  const asViewer = await callAs(app, viewer, "PUT", labelsPath(), { labels: ["mine"] });
  expect(asViewer.statusCode).toBe(403);

  const crossProject = await callAs(app, member, "PUT", labelsPath(siblingCaseId), { labels: ["moved"] });
  expect(crossProject.statusCode).toBe(404);
  expect((await database.db.testCase.findUniqueOrThrow({ where: { id: siblingCaseId } })).labels).toEqual([
    "needs-triage",
  ]);

  for (const labels of [Array.from({ length: 21 }, (_, i) => `label-${i}`), ["x".repeat(51)], ["   "], ["tab\there"]]) {
    const response = await callAs(app, member, "PUT", labelsPath(), { labels });
    expect(response.statusCode, JSON.stringify(labels)).toBe(400);
  }
  expect((await callAs(app, member, "PUT", labelsPath(), {})).statusCode).toBe(400);
});
