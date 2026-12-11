import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it, vi } from "vitest";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";
import { processors, type ProcessorDeps } from "../../src/queues/processors";
import { applyQuarantineSlaMarkers } from "../../src/queues/quarantine-sla";

const database = useTestDatabase();
const openedAt = new Date("2026-12-01T00:00:00Z");
const DAY = 86_400_000;
const after = (days: number) => new Date(openedAt.getTime() + days * DAY);
const SLA_EVENTS = ["quarantine.sla_warning", "quarantine.sla_escalated", "quarantine.overdue"] as const;

function deps(now: Date): ProcessorDeps {
  return { db: database.db, redis: { set: vi.fn(), get: vi.fn(), del: vi.fn() }, now: () => now };
}

async function prepare(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const other = await db.organization.create({ data: { name: `${slug}-other`, slug: `${slug}-other` } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Checkout", slug: "checkout", slaDays: 10 } });
  const person = async (name: string, role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER", orgId = org.id) => {
    const user = await db.user.create({ data: { email: `${slug}-${name}@example.test`, name } });
    await db.orgMember.create({ data: { orgId, userId: user.id, role } });
    return user.id;
  };
  const people = {
    owner: await person("owner", "OWNER"),
    admin: await person("admin", "ADMIN"),
    assignee: await person("assignee", "MEMBER"),
    bystander: await person("bystander", "MEMBER"),
    viewer: await person("viewer", "VIEWER"),
    foreignAdmin: await person("foreign-admin", "ADMIN", other.id),
  };
  const suite = await db.testSuite.create({ data: { projectId: project.id, filePath: "pay.spec.ts", name: "Pay" } });
  const ctx = { orgId: org.id, projectId: project.id, userId: people.owner };
  const quarantine = async (title: string, assigneeId: string | null) => {
    const testCase = await db.testCase.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        identifier: title,
        title,
        titlePath: [title],
        lastStatus: "FAILED",
        lastSeenAt: openedAt,
      },
    });
    const record = await openQuarantine(db, ctx, testCase.id, { reason: "Private reason" }, openedAt);
    await db.quarantineRecord.update({ where: { id: record.id }, data: { assigneeId } });
    return record.id;
  };
  const deliver = async (quarantineId: string, now: Date) => {
    await applyQuarantineSlaMarkers(db, now);
    for (const name of SLA_EVENTS) {
      await processors[name]({ orgId: org.id, projectId: project.id, quarantineId }, deps(now));
    }
  };
  const inbox = async (quarantineId: string) =>
    (
      await db.notification.findMany({
        where: { dedupeKey: { startsWith: quarantineId } },
        select: { userId: true, type: true, orgId: true, title: true, body: true, linkPath: true },
      })
    ).map((row) => ({ ...row, who: Object.entries(people).find(([, id]) => id === row.userId)?.[0] }));
  return { db, org, other, people, quarantine, deliver, inbox };
}

const recipients = (rows: Array<{ who?: string; type: string }>, type: string) =>
  rows
    .filter((row) => row.type === type)
    .map((row) => row.who)
    .sort();

it("[SC-NOT-001] routes SLA warnings to the assignee and escalations to the assignee and org admins", async () => {
  const { org, people, quarantine, deliver, inbox } = await prepare("not-route");
  const id = await quarantine("pays with a saved card", people.assignee);

  await deliver(id, after(8));
  let rows = await inbox(id);
  expect(recipients(rows, "quarantine.sla_warning")).toEqual(["assignee"]);
  expect(rows[0]).toMatchObject({
    orgId: org.id,
    title: "Quarantine due soon",
    body: "“pays with a saved card” in Checkout has used 80% of its SLA.",
    linkPath: `/o/not-route/p/checkout/quarantines/${id}`,
  });

  await deliver(id, after(10));
  await deliver(id, after(20));
  rows = await inbox(id);
  expect(recipients(rows, "quarantine.sla_escalated")).toEqual(["admin", "assignee", "owner"]);
  expect(recipients(rows, "quarantine.overdue")).toEqual(["admin", "assignee", "owner"]);
  expect(rows.map((row) => row.who)).not.toContain("foreignAdmin");
  expect(rows.map((row) => row.who)).not.toContain("bystander");
  expect(rows.every((row) => !row.body.includes("Private reason"))).toBe(true);

  const unassigned = await quarantine("refunds an order", null);
  await deliver(unassigned, after(20));
  rows = await inbox(unassigned);
  expect(recipients(rows, "quarantine.sla_warning")).toEqual([]);
  expect(recipients(rows, "quarantine.sla_escalated")).toEqual(["admin", "owner"]);
});

it("[SC-NOT-001] never notifies an assignee who has left the organization", async () => {
  const { db, org, people, quarantine, deliver, inbox } = await prepare("not-left");
  const id = await quarantine("ships an order", people.assignee);
  await db.orgMember.delete({ where: { orgId_userId: { orgId: org.id, userId: people.assignee } } });
  await deliver(id, after(10));
  const rows = await inbox(id);
  expect(recipients(rows, "quarantine.sla_warning")).toEqual([]);
  expect(recipients(rows, "quarantine.sla_escalated")).toEqual(["admin", "owner"]);
});

it("[SC-NOT-002] retried and concurrent SLA jobs never notify anyone twice", async () => {
  const { db, org, other, people, quarantine, inbox } = await prepare("not-retry");
  const id = await quarantine("applies a coupon", people.assignee);
  await applyQuarantineSlaMarkers(db, after(20));
  const data = { orgId: org.id, projectId: (await db.project.findFirstOrThrow({ where: { orgId: org.id } })).id };
  const job = { ...data, quarantineId: id };
  await Promise.all([
    processors["quarantine.sla_escalated"](job, deps(after(21))),
    processors["quarantine.sla_escalated"](job, deps(after(21))),
  ]);
  await processors["quarantine.sla_escalated"](job, deps(after(22)));
  await processors["quarantine.sla_escalated"]({ ...job, orgId: other.id }, deps(after(22)));
  const rows = await inbox(id);
  expect(recipients(rows, "quarantine.sla_escalated")).toEqual(["admin", "assignee", "owner"]);
  expect(await db.notification.count({ where: { OR: [{ orgId: other.id }, { userId: people.foreignAdmin }] } })).toBe(
    0,
  );
});
