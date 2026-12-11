import { createTenantDb, lockProjectSlaDays } from "@testpulse/db";
import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it } from "vitest";
import { ProjectService } from "../../src/modules/projects/projects.service";
import { changeQuarantine } from "../../src/modules/quarantine/change-quarantine.service";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";

const database = useTestDatabase();
const openedAt = new Date("2026-12-01T00:00:00Z");
const DAY = 86_400_000;
const after = (days: number) => new Date(openedAt.getTime() + days * DAY);

async function prepare(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Project", slug: "project" } });
  const sibling = await db.project.create({ data: { orgId: org.id, name: "Sibling", slug: "sibling" } });
  const admin = await db.user.create({ data: { email: slug + "@example.test", name: "Admin" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: admin.id, role: "ADMIN" } });
  const ctx = { orgId: org.id, projectId: project.id, userId: admin.id };
  const quarantine = async (identifier: string, projectId = project.id) => {
    const suite = await db.testSuite.upsert({
      where: { projectId_filePath: { projectId, filePath: "sla.spec.ts" } },
      create: { projectId, filePath: "sla.spec.ts", name: "SLA" },
      update: {},
    });
    const testCase = await db.testCase.create({
      data: {
        projectId,
        suiteId: suite.id,
        identifier,
        title: identifier,
        titlePath: [identifier],
        lastStatus: "FAILED",
        lastSeenAt: openedAt,
      },
    });
    return await openQuarantine(db, { ...ctx, projectId }, testCase.id, { reason: "Flaky" }, openedAt);
  };
  const settings = { ...ctx, role: "ADMIN" as const, minRole: "ADMIN" as const };
  return { db, ctx, settings, sibling: sibling.id, quarantine, service: new ProjectService(db) };
}

const dueOf = async (id: string) => (await database.db.quarantineRecord.findUniqueOrThrow({ where: { id } })).slaDueAt;

it("[SC-QUA-070] changing slaDays moves only this project's open due dates and keeps markers already set", async () => {
  const { db, ctx, settings, sibling, quarantine, service } = await prepare("sla-days-recompute");
  const active = await quarantine("active");
  const investigating = await quarantine("investigating");
  const closed = await quarantine("closed");
  const elsewhere = await quarantine("elsewhere", sibling);
  await changeQuarantine(db, ctx, investigating.id, { status: "INVESTIGATING" }, after(1));
  await changeQuarantine(db, ctx, closed.id, { status: "RESOLVED", note: "Fixed the wait" }, after(1));
  await db.quarantineRecord.update({ where: { id: active.id }, data: { warnedAt: after(12) } });
  expect(await dueOf(active.id)).toEqual(after(14));

  expect((await service.update(settings, { slaDays: 7 })).slaDays).toBe(7);
  expect(await dueOf(active.id)).toEqual(after(7));
  expect(await dueOf(investigating.id)).toEqual(after(7));
  expect(await dueOf(closed.id)).toEqual(after(14));
  expect(await dueOf(elsewhere.id)).toEqual(after(14));
  await expect(db.quarantineRecord.findUniqueOrThrow({ where: { id: active.id } })).resolves.toMatchObject({
    warnedAt: after(12),
  });

  await service.update(settings, { name: "Renamed" });
  expect(await dueOf(active.id)).toEqual(after(7));
  await service.update(settings, { slaDays: 60 });
  expect(await dueOf(active.id)).toEqual(after(60));
});

it("[SC-QUA-071] an SLA change waits for an opening that already read the old SLA, then moves its due date", async () => {
  const { db, ctx, settings, quarantine, service } = await prepare("sla-days-race");
  const first = await quarantine("first");
  let locked!: () => void;
  let release!: () => void;
  const lockTaken = new Promise<void>((resolve) => (locked = resolve));
  const gate = new Promise<void>((resolve) => (release = resolve));
  let raceId = "";
  // Model an opening paused between its SLA read and its commit.
  const opening = createTenantDb(db, ctx).$transaction(async (tx) => {
    const slaDays = await lockProjectSlaDays(tx, ctx);
    if (slaDays === undefined) throw new Error("project not found");
    const suite = await tx.testSuite.findFirstOrThrow({ where: { filePath: "sla.spec.ts" } });
    const testCase = await tx.testCase.create({
      data: {
        projectId: ctx.projectId,
        suiteId: suite.id,
        identifier: "racing",
        title: "racing",
        titlePath: ["racing"],
        lastStatus: "FAILED",
        lastSeenAt: openedAt,
      },
    });
    const record = await tx.quarantineRecord.create({
      data: {
        projectId: ctx.projectId,
        testCaseId: testCase.id,
        reason: "Flaky",
        createdById: ctx.userId,
        createdAt: openedAt,
        slaDueAt: new Date(openedAt.getTime() + slaDays * DAY),
      },
    });
    raceId = record.id;
    locked();
    await gate;
  });
  await lockTaken;
  let updated = false;
  const updating = service.update(settings, { slaDays: 30 }).then(() => (updated = true));
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(updated).toBe(false);
  release();
  await Promise.all([opening, updating]);
  expect(await dueOf(raceId)).toEqual(after(30));
  expect(await dueOf(first.id)).toEqual(after(30));

  const reopened = await quarantine("after-change");
  expect(await dueOf(reopened.id)).toEqual(after(30));
});
