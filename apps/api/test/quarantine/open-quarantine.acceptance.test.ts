import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";

const database = useTestDatabase();
const now = new Date("2026-12-11T05:00:00.000Z");

async function prepare(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const outside = await db.organization.create({ data: { name: slug, slug: slug + "-outside" } });
  const actor = await db.user.create({ data: { email: slug + "-actor@example.com", name: "Member" } });
  const viewer = await db.user.create({ data: { email: slug + "-viewer@example.com", name: "Viewer" } });
  const assignee = await db.user.create({ data: { email: slug + "-owner@example.com", name: "Owner" } });
  const outsider = await db.user.create({ data: { email: slug + "-outside@example.com", name: "Outside" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: actor.id, role: "MEMBER" },
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: org.id, userId: assignee.id, role: "OWNER" },
      { orgId: outside.id, userId: outsider.id, role: "MEMBER" },
    ],
  });
  const project = await db.project.create({ data: { orgId: org.id, name: "Project", slug: "project", slaDays: 7 } });
  const sibling = await db.project.create({ data: { orgId: org.id, name: "Sibling", slug: "sibling" } });
  async function makeCase(projectId: string) {
    const suite = await db.testSuite.create({ data: { projectId, filePath: "spec.ts", name: "Suite" } });
    return db.testCase.create({
      data: {
        projectId,
        suiteId: suite.id,
        identifier: "payments",
        title: "Payment",
        titlePath: ["Payment"],
        lastStatus: "FAILED",
        lastSeenAt: now,
      },
    });
  }
  const test = await makeCase(project.id);
  return {
    db,
    project,
    test,
    foreign: await makeCase(sibling.id),
    otherOrgId: outside.id,
    viewer,
    assignee,
    outsider,
    ctx: { orgId: org.id, projectId: project.id, userId: actor.id },
  };
}

it("[SC-QUA-017] opens one attributed quarantine and updates the case flag with the SLA", async () => {
  const { db, test, ctx, assignee } = await prepare("open");
  const record = await openQuarantine(
    db,
    ctx,
    test.id,
    { reason: "  Repeated failure  ", assigneeId: assignee.id },
    now,
  );
  expect(record).toMatchObject({
    projectId: ctx.projectId,
    testCaseId: test.id,
    assigneeId: assignee.id,
    reason: "Repeated failure",
    createdById: ctx.userId,
    status: "ACTIVE",
    createdAt: now,
    slaDueAt: new Date("2026-12-18T05:00:00.000Z"),
  });
  await expect(db.quarantineTransition.findMany({ where: { projectId: ctx.projectId } })).resolves.toEqual([
    expect.objectContaining({
      quarantineId: record.id,
      fromStatus: null,
      toStatus: "ACTIVE",
      actorUserId: ctx.userId,
      createdAt: now,
      note: "Repeated failure",
    }),
  ]);
  await expect(db.testCase.findUnique({ where: { id: test.id } })).resolves.toMatchObject({ isQuarantined: true });
});

it("[SC-QUA-018] refuses viewers, other scopes, and ineligible assignees without writes", async () => {
  const { db, test, foreign, project, ctx, otherOrgId, viewer, outsider, assignee } = await prepare("refuse");
  const open = openQuarantine;
  const body = { reason: "Repeated failure" };
  await expect(open(db, { ...ctx, userId: viewer.id }, test.id, body, now)).rejects.toMatchObject({ statusCode: 403 });
  await expect(open(db, { ...ctx, orgId: otherOrgId, userId: outsider.id }, test.id, body, now)).rejects.toMatchObject({
    statusCode: 404,
  });
  await expect(open(db, ctx, foreign.id, body, now)).rejects.toMatchObject({ statusCode: 404 });
  await expect(open(db, ctx, test.id, { reason: " \t " }, now)).rejects.toMatchObject({ statusCode: 400 });
  for (const { id } of [viewer, outsider]) {
    await expect(open(db, ctx, test.id, { ...body, assigneeId: id }, now)).rejects.toMatchObject({ statusCode: 400 });
  }
  await db.user.update({ where: { id: assignee.id }, data: { deletedAt: now } });
  await expect(open(db, ctx, test.id, { ...body, assigneeId: assignee.id }, now)).rejects.toMatchObject({
    statusCode: 400,
  });
  await db.project.update({ where: { id: project.id }, data: { deletedAt: now } });
  await expect(open(db, ctx, test.id, body, now)).rejects.toMatchObject({ statusCode: 404 });
  await expect(db.quarantineRecord.count({ where: { projectId: ctx.projectId } })).resolves.toBe(0);
  await expect(db.quarantineTransition.count({ where: { projectId: ctx.projectId } })).resolves.toBe(0);
  await expect(db.testCase.findUnique({ where: { id: test.id } })).resolves.toMatchObject({ isQuarantined: false });
});

it("[SC-QUA-017] serializes concurrent opens and creates no duplicate audit", async () => {
  const { db, test, ctx } = await prepare("concurrent-open");
  let complete: Promise<PromiseSettledResult<Awaited<ReturnType<typeof openQuarantine>>>[]> | undefined;
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "TestCase" WHERE "id" = ${test.id} FOR UPDATE`;
    complete = Promise.allSettled([
      openQuarantine(db, ctx, test.id, { reason: "First report" }, now),
      openQuarantine(db, ctx, test.id, { reason: "Second report" }, now),
    ]);
    // Both calls have passed eligibility checks and reached the conditional case write.
    await expect
      .poll(
        async () => {
          await tx.$queryRaw`SELECT pg_stat_clear_snapshot()::text`;
          const rows = await tx.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%UPDATE%"TestCase"%'`;
          return rows[0]?.count;
        },
        { timeout: 2500 },
      )
      .toBe(2);
  });
  const actions = await complete;
  if (!actions) throw new Error("The competing opens were not started.");
  expect(actions.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(actions.find(({ status }) => status === "rejected")).toMatchObject({ reason: { statusCode: 409 } });
  await expect(db.quarantineRecord.count({ where: { projectId: ctx.projectId } })).resolves.toBe(1);
  await expect(db.quarantineTransition.count({ where: { projectId: ctx.projectId } })).resolves.toBe(1);
});

it("[SC-QUA-017] rolls back record and flag when the first audit insert fails", async () => {
  const { db, test, ctx } = await prepare("rollback-open");
  await db.$executeRaw`ALTER TABLE "QuarantineTransition" ADD CONSTRAINT "test_refuse_audit" CHECK (false) NOT VALID`;
  try {
    await expect(openQuarantine(db, ctx, test.id, { reason: "Repeated failure" }, now)).rejects.toThrow();
  } finally {
    await db.$executeRaw`ALTER TABLE "QuarantineTransition" DROP CONSTRAINT "test_refuse_audit"`;
  }
  await expect(db.quarantineRecord.count({ where: { projectId: ctx.projectId } })).resolves.toBe(0);
  await expect(db.quarantineTransition.count({ where: { projectId: ctx.projectId } })).resolves.toBe(0);
  await expect(db.testCase.findUnique({ where: { id: test.id } })).resolves.toMatchObject({ isQuarantined: false });
});
