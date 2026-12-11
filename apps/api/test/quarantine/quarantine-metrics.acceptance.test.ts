import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
const day = 86_400_000;
const opened = new Date("2026-12-01T00:00:00Z");
const at = (days: number) => new Date(opened.getTime() + days * day);
let app: FastifyInstance;
let viewer: TestUser;
let outsider: TestUser;
let projectId: string;
let emptyId: string;
let siblingId: string;
let hiddenId: string;
let foreignId: string;
const path = (id = projectId) => `/api/v1/projects/${id}/quarantines/metrics`;

type Seed = {
  status: "ACTIVE" | "INVESTIGATING" | "RESOLVED" | "DISMISSED";
  closedAfterDays?: number;
  escalated?: boolean;
  overdue?: boolean;
};

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "metrics-viewer@example.test");
  outsider = await createUser(app, db, "metrics-outsider@example.test");
  const org = await db.organization.create({ data: { name: "Metrics", slug: "metrics-primary" } });
  const other = await db.organization.create({ data: { name: "Elsewhere", slug: "metrics-other" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: other.id, userId: outsider.id, role: "OWNER" },
    ],
  });
  const project = async (orgId: string, slug: string) =>
    (await db.project.create({ data: { orgId, slug, name: slug } })).id;
  projectId = await project(org.id, "metrics");
  emptyId = await project(org.id, "metrics-empty");
  siblingId = await project(org.id, "metrics-sibling");
  hiddenId = await project(org.id, "metrics-hidden");
  foreignId = await project(other.id, "metrics-foreign");

  let n = 0;
  const seed = async (target: string, { status, closedAfterDays, escalated, overdue }: Seed) => {
    n += 1;
    const suite = await db.testSuite.create({ data: { projectId: target, name: `S${n}`, filePath: `s/${n}.ts` } });
    const testCase = await db.testCase.create({
      data: {
        projectId: target,
        suiteId: suite.id,
        title: `Case ${n}`,
        titlePath: [`Case ${n}`],
        identifier: `metrics-case-${n}`,
        lastStatus: "FAILED",
        lastSeenAt: opened,
      },
    });
    await db.quarantineRecord.create({
      data: {
        projectId: target,
        testCaseId: testCase.id,
        createdById: viewer.id,
        reason: "metrics",
        status,
        createdAt: opened,
        slaDueAt: at(14),
        closedAt: closedAfterDays === undefined ? null : at(closedAfterDays),
        escalatedAt: escalated ? at(14) : null,
        overdueFlaggedAt: overdue ? at(28) : null,
      },
    });
  };

  // Open: three, two escalated, one also overdue.
  await seed(projectId, { status: "ACTIVE" });
  await seed(projectId, { status: "ACTIVE", escalated: true, overdue: true });
  await seed(projectId, { status: "INVESTIGATING", escalated: true });
  // Resolved after 2, 4 and 21 days: MTTR 9 days, two of three within the 14-day SLA.
  await seed(projectId, { status: "RESOLVED", closedAfterDays: 2, escalated: false });
  await seed(projectId, { status: "RESOLVED", closedAfterDays: 4 });
  await seed(projectId, { status: "RESOLVED", closedAfterDays: 21, escalated: true });
  // Dismissed after 30 days: reported separately and never pulls MTTR up.
  await seed(projectId, { status: "DISMISSED", closedAfterDays: 30, escalated: true, overdue: true });
  // Sibling, hidden and foreign records must not leak into the counts.
  await seed(siblingId, { status: "RESOLVED", closedAfterDays: 1 });
  await seed(hiddenId, { status: "ACTIVE" });
  await seed(foreignId, { status: "ACTIVE" });
  await db.project.update({ where: { id: hiddenId }, data: { deletedAt: opened } });
});

afterAll(async () => {
  await app?.close();
});

it("[SC-QUA-072] reports open, escalated and overdue counts with MTTR over resolved records only", async () => {
  const response = await callAs(app, viewer, "GET", path());
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    success: true,
    data: {
      openCount: 3,
      escalatedOpenCount: 2,
      overdueOpenCount: 1,
      resolvedCount: 3,
      dismissedCount: 1,
      mttrMs: 9 * day,
      meanTimeToDismissMs: 30 * day,
      resolutionRate: 0.75,
      resolvedWithinSlaRate: 0.6667,
    },
  });

  const sibling = await callAs(app, viewer, "GET", path(siblingId));
  expect(sibling.json()).toMatchObject({ data: { openCount: 0, resolvedCount: 1, mttrMs: day } });
});

it("[SC-QUA-072] returns zero counts and null averages and rates for a project with no quarantines", async () => {
  const response = await callAs(app, viewer, "GET", path(emptyId));
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    success: true,
    data: {
      openCount: 0,
      escalatedOpenCount: 0,
      overdueOpenCount: 0,
      resolvedCount: 0,
      dismissedCount: 0,
      mttrMs: null,
      meanTimeToDismissMs: null,
      resolutionRate: null,
      resolvedWithinSlaRate: null,
    },
  });
});

it("[SC-QUA-073] hides deleted, foreign and unknown projects behind the same not-found answer", async () => {
  for (const id of [hiddenId, foreignId, "01950000-0000-7000-8000-00000000dead"]) {
    const response = await callAs(app, viewer, "GET", path(id));
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain("openCount");
  }
  const outsiderRead = await callAs(app, outsider, "GET", path());
  expect(outsiderRead.statusCode).toBe(404);
  const anonymous = await callAs(app, null, "GET", path());
  expect(anonymous.statusCode).toBe(401);
});
