import { findPendingQuarantineSlaEvents } from "@testpulse/db";
import { useTestDatabase } from "@testpulse/db/testing";
import { QuarantineSlaJobSchema } from "@testpulse/shared";
import { expect, it, vi } from "vitest";
import { changeQuarantine } from "../../src/modules/quarantine/change-quarantine.service";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";
import { processors, type ProcessorDeps } from "../../src/queues/processors";
import { applyQuarantineSlaMarkers, sweepQuarantineSlaEvents } from "../../src/queues/quarantine-sla";

const database = useTestDatabase();
const openedAt = new Date("2026-12-01T00:00:00Z");
const DAY = 86_400_000;
const after = (days: number) => new Date(openedAt.getTime() + days * DAY);

async function prepare(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Project", slug: "project", slaDays: 10 } });
  const sibling = await db.project.create({ data: { orgId: org.id, name: "Sibling", slug: "sibling" } });
  const other = await db.organization.create({ data: { name: slug + "-other", slug: slug + "-other" } });
  const user = await db.user.create({ data: { email: slug + "@example.test", name: "Member" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "MEMBER" } });
  const suite = await db.testSuite.create({ data: { projectId: project.id, filePath: "sla.spec.ts", name: "SLA" } });
  const ctx = { orgId: org.id, projectId: project.id, userId: user.id };
  const quarantine = async (identifier: string) => {
    const testCase = await db.testCase.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        identifier,
        title: identifier,
        titlePath: [identifier],
        lastStatus: "FAILED",
        lastSeenAt: openedAt,
      },
    });
    return await openQuarantine(db, ctx, testCase.id, { reason: "Private reason" }, openedAt);
  };
  return { db, ctx, scope: { orgId: org.id, projectId: project.id }, sibling: sibling.id, other: other.id, quarantine };
}

function deps(now: Date): ProcessorDeps {
  return { db: database.db, redis: { set: vi.fn(), get: vi.fn(), del: vi.fn() }, now: () => now };
}

const markers = (id: string) =>
  database.db.quarantineRecord.findUniqueOrThrow({
    where: { id },
    select: {
      warnedAt: true,
      escalatedAt: true,
      overdueFlaggedAt: true,
      warnedReceivedAt: true,
      escalatedReceivedAt: true,
      overdueReceivedAt: true,
    },
  });

it("[SC-QUA-009] sets each marker at 80%, 100% and 200% of the SLA and delivers each event exactly once", async () => {
  const { db, scope, quarantine } = await prepare("sla-thresholds");
  const record = await quarantine("thresholds");
  expect(record.slaDueAt).toEqual(after(10));
  const enqueue = vi.fn<NonNullable<ProcessorDeps["queue"]>["enqueue"]>().mockResolvedValue("job-id");
  const tick = async (now: Date) => {
    await processors["system.quarantine-sla-sweep"]({}, deps(now));
    await sweepQuarantineSlaEvents(db, { enqueue });
    for (const [name, data] of enqueue.mock.calls.splice(0)) {
      if (name !== "quarantine.sla_warning" && name !== "quarantine.sla_escalated" && name !== "quarantine.overdue") {
        continue;
      }
      delivered.push([name, data]);
      await processors[name](QuarantineSlaJobSchema.parse(data), deps(now));
    }
  };
  const delivered: Array<[string, unknown]> = [];
  const data = { ...scope, quarantineId: record.id };

  await tick(new Date(after(8).getTime() - 1));
  expect(await markers(record.id)).toMatchObject({ warnedAt: null, escalatedAt: null, overdueFlaggedAt: null });
  await tick(after(8));
  expect(await markers(record.id)).toMatchObject({ warnedAt: after(8), warnedReceivedAt: after(8), escalatedAt: null });
  await tick(after(9));
  await tick(after(10));
  await tick(after(15));
  expect(await markers(record.id)).toMatchObject({
    warnedAt: after(8),
    escalatedAt: after(10),
    overdueFlaggedAt: null,
  });
  await tick(after(20));
  await tick(after(40));
  expect(await markers(record.id)).toEqual({
    warnedAt: after(8),
    escalatedAt: after(10),
    overdueFlaggedAt: after(20),
    warnedReceivedAt: after(8),
    escalatedReceivedAt: after(10),
    overdueReceivedAt: after(20),
  });
  expect(delivered).toEqual([
    ["quarantine.sla_warning", data],
    ["quarantine.sla_escalated", data],
    ["quarantine.overdue", data],
  ]);
  expect(QuarantineSlaJobSchema.safeParse({ ...data, reason: "Private reason" }).success).toBe(false);
});

it("[SC-QUA-010] retried or overlapping sweeps and receipts never duplicate a marker or event", async () => {
  const { db, scope, sibling, other, quarantine } = await prepare("sla-overlap");
  const record = await quarantine("overlap");
  const first = after(25);
  await Promise.all([applyQuarantineSlaMarkers(db, first), applyQuarantineSlaMarkers(db, first)]);
  const marked = await markers(record.id);
  expect(marked).toMatchObject({ warnedAt: first, escalatedAt: first, overdueFlaggedAt: first });
  await applyQuarantineSlaMarkers(db, after(30));
  expect(await markers(record.id)).toEqual(marked);

  const enqueue = vi.fn<NonNullable<ProcessorDeps["queue"]>["enqueue"]>();
  enqueue.mockRejectedValueOnce(new Error("temporary Redis error")).mockResolvedValue("job-id");
  await expect(sweepQuarantineSlaEvents(db, { enqueue })).rejects.toThrow(/quarantine SLA/);
  const ownCalls = () => enqueue.mock.calls.filter(([, data]) => JSON.stringify(data).includes(record.id));
  const data = { ...scope, quarantineId: record.id };
  for (const name of ["quarantine.sla_warning", "quarantine.sla_escalated", "quarantine.overdue"] as const) {
    expect(ownCalls()).toContainEqual([name, data, { jobId: `${name}_${record.id}` }]);
  }
  const pending = async () =>
    (await findPendingQuarantineSlaEvents(db)).filter(({ data: event }) => event.quarantineId === record.id);
  expect(await pending()).toHaveLength(3);

  const runtime = deps(after(26));
  await processors["quarantine.sla_warning"]({ ...data, projectId: sibling }, runtime);
  await processors["quarantine.sla_warning"]({ ...data, orgId: other }, runtime);
  expect((await markers(record.id)).warnedReceivedAt).toBeNull();
  await Promise.all([
    processors["quarantine.sla_warning"](data, runtime),
    processors["quarantine.sla_warning"](data, runtime),
  ]);
  await processors["quarantine.sla_warning"](data, deps(after(27)));
  expect((await markers(record.id)).warnedReceivedAt).toEqual(after(26));
  expect((await pending()).map(({ name }) => name)).toEqual(["quarantine.sla_escalated", "quarantine.overdue"]);

  const fresh = await quarantine("unmarked");
  await processors["quarantine.overdue"]({ ...scope, quarantineId: fresh.id }, runtime);
  expect((await markers(fresh.id)).overdueReceivedAt).toBeNull();
});

it("[SC-QUA-011] catches up every due marker in order after sleeping, and skips closed or deleted scope", async () => {
  const { db, ctx, quarantine } = await prepare("sla-catch-up");
  const record = await quarantine("asleep");
  const closed = await quarantine("closed");
  await changeQuarantine(db, ctx, closed.id, { status: "DISMISSED", note: "Not flaky" }, after(1));
  const deletedScope = await prepare("sla-deleted");
  const hidden = await deletedScope.quarantine("hidden");
  await db.project.update({ where: { id: deletedScope.scope.projectId }, data: { deletedAt: after(2) } });

  const woke = after(11);
  await applyQuarantineSlaMarkers(db, woke);
  expect(await markers(record.id)).toMatchObject({ warnedAt: woke, escalatedAt: woke, overdueFlaggedAt: null });
  for (const id of [closed.id, hidden.id]) {
    expect(await markers(id)).toMatchObject({ warnedAt: null, escalatedAt: null, overdueFlaggedAt: null });
  }
  const events = (await findPendingQuarantineSlaEvents(db))
    .filter(({ data }) => data.quarantineId === record.id)
    .map(({ name }) => name);
  expect(events).toEqual(["quarantine.sla_warning", "quarantine.sla_escalated"]);
  expect(
    (await findPendingQuarantineSlaEvents(db)).some(({ data }) => [closed.id, hidden.id].includes(data.quarantineId)),
  ).toBe(false);
});
