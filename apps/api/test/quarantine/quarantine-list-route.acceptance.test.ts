import { randomUUID } from "node:crypto";
import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let viewer: TestUser;
let member: TestUser;
let outsider: TestUser;
let projectId: string;
let siblingId: string;
let hiddenId: string;
const createdAt = new Date("2026-12-11T05:30:00Z");
const slaDueAt = new Date("2026-12-25T05:30:00Z");
const rowId = (n: number) => `01950000-0000-7000-8000-000000000${String(n).padStart(3, "0")}`;
const path = (id = projectId) => `/api/v1/projects/${id}/quarantines`;
type Page = { data: Array<{ id: string }>; meta: { cursor: string | null; limit: number } };

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "list-viewer@example.test");
  member = await createUser(app, db, "list-member@example.test");
  outsider = await createUser(app, db, "list-outsider@example.test");
  const org = await db.organization.create({ data: { name: "Primary", slug: "list-primary" } });
  const other = await db.organization.create({ data: { name: "Other", slug: "list-other" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: org.id, userId: member.id, role: "MEMBER" },
      { orgId: other.id, userId: outsider.id, role: "VIEWER" },
    ],
  });
  const project = (slug: string) => db.project.create({ data: { orgId: org.id, slug, name: slug } });
  projectId = (await project("primary")).id;
  siblingId = (await project("sibling")).id;
  hiddenId = (await project("hidden")).id;
  await db.project.update({ where: { id: hiddenId }, data: { deletedAt: createdAt } });

  for (const [i, targetProject] of [
    [1, projectId],
    [2, projectId],
    [3, projectId],
    [4, siblingId],
  ] as const) {
    const title = "Case " + i;
    const suite = await db.testSuite.create({
      data: { projectId: targetProject, name: title, filePath: `cases/${i}.ts` },
    });
    const test = await db.testCase.create({
      data: {
        projectId: targetProject,
        suiteId: suite.id,
        title,
        titlePath: [title],
        identifier: `list-case-${i}`,
        lastStatus: "FAILED",
        lastSeenAt: createdAt,
      },
    });
    await db.quarantineRecord.create({
      data: {
        id: rowId(i),
        projectId: targetProject,
        testCaseId: test.id,
        createdById: member.id,
        reason: "Unlisted quarantine reason",
        status: i === 2 ? "INVESTIGATING" : i === 3 ? "RESOLVED" : "ACTIVE",
        assigneeId: i === 2 ? member.id : null,
        escalatedAt: i === 2 ? slaDueAt : null,
        overdueFlaggedAt: i === 2 ? slaDueAt : null,
        closedAt: i === 3 ? slaDueAt : null,
        closingNote: i === 3 ? "Unlisted closing note" : null,
        createdAt,
        slaDueAt,
      },
    });
  }
});

afterAll(async () => {
  await app?.close();
});

it("[SC-QUA-052] returns lean Viewer pages in stable timestamp and ID order", async () => {
  const first = await callAs(app, viewer, "GET", path() + "?limit=2");
  expect(first.statusCode).toBe(200);
  const page = first.json<Page>();
  expect(page.data.map(({ id }) => id)).toEqual([rowId(3), rowId(2)]);
  expect(page.meta).toEqual({ limit: 2, cursor: rowId(2) });
  expect(first.json()).toMatchObject({
    success: true,
    data: [
      { testCaseTitle: "Case 3", status: "RESOLVED", closedAt: slaDueAt.toISOString() },
      { testCaseTitle: "Case 2", assigneeId: member.id },
    ],
  });
  expect(first.body).not.toMatch(/Unlisted|list-member@example|closingNote|createdById/);
  const next = await callAs(app, viewer, "GET", path() + "?limit=2&cursor=" + rowId(2));
  expect(next.statusCode).toBe(200);
  const page2 = next.json<Page>();
  expect(page2.data.map(({ id }) => id)).toEqual([rowId(1)]);
  expect(page2.meta).toEqual({ limit: 2, cursor: null });
  const sibling = await callAs(app, viewer, "GET", path(siblingId));
  expect(sibling.statusCode).toBe(200);
  expect(sibling.json<Page>().data.map(({ id }) => id)).toEqual([rowId(4)]);
});

it("[SC-QUA-053] combines exact status, assignee and SLA marker presence", async () => {
  const filtered = await callAs(
    app,
    viewer,
    "GET",
    path() + `?status=INVESTIGATING&assigneeId=${member.id}&overdue=true&escalated=true`,
  );
  expect(filtered.statusCode).toBe(200);
  expect(filtered.json<Page>().data.map(({ id }) => id)).toEqual([rowId(2)]);
  expect(filtered.json()).toMatchObject({
    data: [{ escalatedAt: slaDueAt.toISOString(), overdueFlaggedAt: slaDueAt.toISOString() }],
  });
  const unassigned = await callAs(
    app,
    viewer,
    "GET",
    path() + "?status=ACTIVE&assigneeId=unassigned&overdue=false&escalated=false",
  );
  expect(unassigned.statusCode).toBe(200);
  expect(unassigned.json<Page>().data.map(({ id }) => id)).toEqual([rowId(1)]);
  const empty = await callAs(app, viewer, "GET", path() + "?status=ACTIVE&overdue=true");
  expect(empty.statusCode).toBe(200);
  expect(empty.json()).toEqual({ success: true, data: [], meta: { limit: 25, cursor: null } });
});

it("[SC-QUA-054] rejects unauthorized, invalid, and wrong-scope cursor requests", async () => {
  expect((await app.inject({ method: "GET", url: path() })).statusCode).toBe(401);
  expect((await callAs(app, outsider, "GET", path())).statusCode).toBe(404);
  expect((await callAs(app, viewer, "GET", path(hiddenId))).statusCode).toBe(404);
  for (const query of [
    "limit=101",
    "limit=0",
    "status=active",
    "assigneeId=not-a-uuid",
    "overdue=1",
    "other=true",
    "status=ACTIVE&status=RESOLVED",
  ]) {
    expect((await callAs(app, viewer, "GET", path() + "?" + query)).statusCode).toBe(400);
  }
  for (const query of [`cursor=${rowId(4)}`, `cursor=${randomUUID()}`, `status=INVESTIGATING&cursor=${rowId(1)}`]) {
    const response = await callAs(app, viewer, "GET", path() + "?" + query);
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain("Case ");
  }
});
