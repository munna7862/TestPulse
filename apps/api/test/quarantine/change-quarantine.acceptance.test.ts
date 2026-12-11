import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { changeQuarantine } from "../../src/modules/quarantine/change-quarantine.service";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";

const database = useTestDatabase();
const openedAt = new Date("2026-12-11T06:00:00Z");
const changedAt = new Date("2026-12-11T06:30:00Z");

async function prepare(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Project", slug: "project" } });
  const sibling = await db.project.create({ data: { orgId: org.id, name: "Sibling", slug: "sibling" } });
  const actor = await db.user.create({ data: { email: slug + "-actor@example.com", name: "Member" } });
  const viewer = await db.user.create({ data: { email: slug + "-viewer@example.com", name: "Viewer" } });
  const assignee = await db.user.create({ data: { email: slug + "-assignee@example.com", name: "Admin" } });
  const outsider = await db.user.create({ data: { email: slug + "-outside@example.com", name: "Outsider" } });
  await db.orgMember.createMany({
    data: [
      { orgId: org.id, userId: actor.id, role: "MEMBER" },
      { orgId: org.id, userId: viewer.id, role: "VIEWER" },
      { orgId: org.id, userId: assignee.id, role: "ADMIN" },
    ],
  });
  const suite = await db.testSuite.create({ data: { projectId: project.id, filePath: "spec.ts", name: "Suite" } });
  const test = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "payment",
      title: "Payment",
      titlePath: ["Payment"],
      lastStatus: "FAILED",
      lastSeenAt: openedAt,
    },
  });
  const ctx = { orgId: org.id, projectId: project.id, userId: actor.id };
  const record = await openQuarantine(db, ctx, test.id, { reason: "Repeated failure" }, openedAt);
  const audit = () => db.quarantineTransition.findMany({ where: { quarantineId: record.id } });
  const readRecord = () => db.quarantineRecord.findUnique({ where: { id: record.id } });
  const readCase = () => db.testCase.findUnique({ where: { id: test.id } });
  return { db, ctx, record, test, sibling, viewer, assignee, outsider, audit, readRecord, readCase };
}

it("[SC-QUA-014] starts investigation on assignment, then atomically records an attributed resolution", async () => {
  const { db, ctx, record, assignee, audit, readCase } = await prepare("assign-resolve");
  const change = (input: Parameters<typeof changeQuarantine>[3]) =>
    changeQuarantine(db, ctx, record.id, input, changedAt);
  await expect(change({ assigneeId: assignee.id })).resolves.toMatchObject({
    status: "INVESTIGATING",
    assigneeId: assignee.id,
    closedAt: null,
  });
  await expect(change({ assigneeId: null })).resolves.toMatchObject({ status: "INVESTIGATING", assigneeId: null });
  await expect(readCase()).resolves.toMatchObject({ isQuarantined: true });
  await expect(change({ status: "RESOLVED", note: "  Fixed the wait  " })).resolves.toMatchObject({
    status: "RESOLVED",
    closedAt: changedAt,
    closingNote: "Fixed the wait",
  });
  await expect(readCase()).resolves.toMatchObject({ isQuarantined: false });
  expect(await audit()).toHaveLength(3);
  expect(await audit()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        fromStatus: "ACTIVE",
        toStatus: "INVESTIGATING",
        actorUserId: ctx.userId,
        createdAt: changedAt,
      }),
      expect.objectContaining({
        fromStatus: "INVESTIGATING",
        toStatus: "RESOLVED",
        actorUserId: ctx.userId,
        createdAt: changedAt,
        note: "Fixed the wait",
      }),
    ]),
  );
});

it("[SC-QUA-006] preserves closed history and does not touch the replacement quarantine", async () => {
  const { db, ctx, record, test, audit, readRecord, readCase } = await prepare("reopen-case");
  await changeQuarantine(db, ctx, record.id, { status: "RESOLVED", note: "Fixed" }, changedAt);
  const closed = await readRecord();
  const replacement = await openQuarantine(db, ctx, test.id, { reason: "New failure" }, changedAt);
  expect(replacement.id).not.toBe(record.id);
  await expect(changeQuarantine(db, ctx, record.id, { assigneeId: ctx.userId }, changedAt)).rejects.toMatchObject({
    statusCode: 409,
    code: "CONFLICT",
    details: { reason: "INVALID_QUARANTINE_TRANSITION" },
  });
  await expect(readRecord()).resolves.toEqual(closed);
  await expect(readCase()).resolves.toMatchObject({ isQuarantined: true });
  await expect(audit()).resolves.toHaveLength(2);
});

it("[SC-QUA-005] rejects missing closing text and preserves all persisted state", async () => {
  const { db, ctx, record, audit, readRecord, readCase } = await prepare("reject-close");
  for (const [status, code] of [
    ["RESOLVED", "QUARANTINE_CLOSING_NOTE_REQUIRED"],
    ["DISMISSED", "QUARANTINE_DISMISSAL_REASON_REQUIRED"],
  ] as const) {
    await expect(changeQuarantine(db, ctx, record.id, { status, note: " " })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      details: { reason: code },
    });
  }
  await expect(audit()).resolves.toHaveLength(1);
  await expect(readRecord()).resolves.toEqual(record);
  await expect(readCase()).resolves.toMatchObject({ isQuarantined: true });
});

it("[SC-QUA-020] rejects low roles, sibling records, and ineligible assignees", async () => {
  const { db, ctx, record, sibling, viewer, assignee, outsider, audit, readRecord } = await prepare("reject-access");
  const target = { status: "INVESTIGATING" } as const;
  await expect(changeQuarantine(db, { ...ctx, userId: outsider.id }, record.id, target)).rejects.toMatchObject({
    statusCode: 404,
  });
  await expect(changeQuarantine(db, { ...ctx, userId: viewer.id }, record.id, target)).rejects.toMatchObject({
    statusCode: 403,
  });
  await expect(changeQuarantine(db, { ...ctx, projectId: sibling.id }, record.id, target)).rejects.toMatchObject({
    statusCode: 404,
  });
  await db.user.update({ where: { id: assignee.id }, data: { deletedAt: changedAt } });
  for (const { id } of [viewer, assignee, outsider]) {
    await expect(changeQuarantine(db, ctx, record.id, { assigneeId: id })).rejects.toMatchObject({ statusCode: 400 });
  }
  await expect(audit()).resolves.toHaveLength(1);
  await expect(readRecord()).resolves.toEqual(record);
});

it("[SC-QUA-014] rolls back the closing write and case flag if its audit insert fails", async () => {
  const { db, ctx, record, audit, readRecord, readCase } = await prepare("reject-audit");
  await db.$executeRaw`ALTER TABLE "QuarantineTransition" ADD CONSTRAINT "test_refuse_close_audit" CHECK (false) NOT VALID`;
  try {
    await expect(changeQuarantine(db, ctx, record.id, { status: "DISMISSED", note: "Not flaky" })).rejects.toThrow(
      /test_refuse_close_audit/,
    );
  } finally {
    await db.$executeRaw`ALTER TABLE "QuarantineTransition" DROP CONSTRAINT "test_refuse_close_audit"`;
  }
  await expect(audit()).resolves.toHaveLength(1);
  await expect(readRecord()).resolves.toEqual(record);
  await expect(readCase()).resolves.toMatchObject({ isQuarantined: true });
});

it("[SC-QUA-021] serializes two overlapping closures and appends exactly one closing audit", async () => {
  const { db, ctx, record, test, audit, readRecord, readCase } = await prepare("overlapping-close");
  let complete: Promise<PromiseSettledResult<Awaited<ReturnType<typeof changeQuarantine>>>[]> | undefined;
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "TestCase" WHERE "id" = ${test.id} FOR UPDATE`;
    complete = Promise.allSettled([
      changeQuarantine(db, ctx, record.id, { status: "RESOLVED", note: "Fixed" }, changedAt),
      changeQuarantine(db, ctx, record.id, { status: "DISMISSED", note: "Not flaky" }, changedAt),
    ]);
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
  if (!actions) throw new Error("The competing closures were not started.");
  const winner = actions.find(({ status }) => status === "fulfilled");
  if (winner?.status !== "fulfilled") throw new Error("Neither closure succeeded.");
  expect(actions.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(actions.find(({ status }) => status === "rejected")).toMatchObject({ reason: { statusCode: 409 } });
  expect(await audit()).toHaveLength(2);
  await expect(readRecord()).resolves.toMatchObject({
    status: winner.value.status,
    closingNote: winner.value.closingNote,
  });
  await expect(readCase()).resolves.toMatchObject({ isQuarantined: false });
});
