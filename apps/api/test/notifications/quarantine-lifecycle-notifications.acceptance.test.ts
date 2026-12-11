import { useTestDatabase } from "@testpulse/db/testing";
import { expect, it, vi } from "vitest";
import { changeQuarantine } from "../../src/modules/quarantine/change-quarantine.service";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";
import { processors, type ProcessorDeps } from "../../src/queues/processors";

const database = useTestDatabase();
const openedAt = new Date("2026-12-11T05:00:00Z");
const later = (minutes: number) => new Date(openedAt.getTime() + minutes * 60_000);

function deps(now: Date): ProcessorDeps {
  return { db: database.db, redis: { set: vi.fn(), get: vi.fn(), del: vi.fn() }, now: () => now };
}

async function prepare(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Checkout", slug: "checkout" } });
  const person = async (name: string, role: "OWNER" | "MEMBER") => {
    const user = await db.user.create({ data: { email: `${slug}-${name}@example.test`, name } });
    await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role } });
    return user.id;
  };
  const owner = await person("owner", "OWNER");
  const member = await person("member", "MEMBER");
  const suite = await db.testSuite.create({ data: { projectId: project.id, filePath: "pay.spec.ts", name: "Pay" } });
  const scope = { orgId: org.id, projectId: project.id };
  const as = (userId: string) => ({ ...scope, userId });
  const open = async (title: string, actor: string, assigneeId: string) => {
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
    return (await openQuarantine(db, as(actor), testCase.id, { reason: "Secret reason", assigneeId }, openedAt)).id;
  };
  const deliver = async (quarantineId: string) => {
    const transitions = await db.quarantineTransition.findMany({
      where: { quarantineId },
      orderBy: { createdAt: "asc" },
    });
    for (const transition of transitions) {
      const name = transition.fromStatus === null ? "quarantine.created" : "quarantine.closed";
      await processors[name]({ ...scope, eventId: transition.id }, deps(later(60)));
    }
    return transitions;
  };
  const inbox = (userId: string) =>
    db.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: { type: true, title: true, body: true, linkPath: true, dedupeKey: true },
    });
  return { db, scope, owner, member, as, open, deliver, inbox };
}

it("[SC-NOT-001] tells the assignee when someone else opens or closes their quarantine", async () => {
  const { owner, member, as, open, deliver, inbox } = await prepare("not-life");
  const id = await open("pays with a saved card", owner, member);
  await changeQuarantine(database.db, as(owner), id, { status: "RESOLVED", note: "Secret note" }, later(30));
  const transitions = await deliver(id);

  expect(await inbox(member)).toEqual([
    {
      type: "quarantine.created",
      title: "Quarantine assigned to you",
      body: "“pays with a saved card” in Checkout was quarantined and assigned to you.",
      linkPath: `/o/not-life/p/checkout/quarantines/${id}`,
      dedupeKey: `${transitions[0]?.id ?? ""}:quarantine.created`,
    },
    {
      type: "quarantine.closed",
      title: "Quarantine resolved",
      body: "“pays with a saved card” in Checkout was resolved.",
      linkPath: `/o/not-life/p/checkout/quarantines/${id}`,
      dedupeKey: `${transitions[1]?.id ?? ""}:quarantine.closed`,
    },
  ]);
  expect(await inbox(owner)).toEqual([]);
});

it("[SC-NOT-001] stays quiet when the assignee acts themselves or has left", async () => {
  const { db, scope, owner, member, as, open, deliver, inbox } = await prepare("not-quiet");
  const own = await open("refunds an order", member, member);
  await changeQuarantine(db, as(member), own, { status: "DISMISSED", note: "Fixed upstream" }, later(30));
  await deliver(own);
  expect(await inbox(member)).toEqual([]);

  const gone = await open("ships an order", owner, member);
  await db.orgMember.delete({ where: { orgId_userId: { orgId: scope.orgId, userId: member } } });
  await deliver(gone);
  expect(await inbox(member)).toEqual([]);
});

it("[SC-NOT-002] a retried lifecycle job never notifies twice", async () => {
  const { db, scope, owner, member, open, inbox } = await prepare("not-life-retry");
  const id = await open("applies a coupon", owner, member);
  const opening = await db.quarantineTransition.findFirstOrThrow({ where: { quarantineId: id } });
  const job = { ...scope, eventId: opening.id };
  await Promise.all([
    processors["quarantine.created"](job, deps(later(5))),
    processors["quarantine.created"](job, deps(later(5))),
  ]);
  await processors["quarantine.created"](job, deps(later(6)));
  expect(await inbox(member)).toHaveLength(1);
});
