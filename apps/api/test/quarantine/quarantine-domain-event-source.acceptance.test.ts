import { findPendingQuarantineLifecycleEvents } from "@testpulse/db";
import { useTestDatabase } from "@testpulse/db/testing";
import { QuarantineLifecycleJobSchema } from "@testpulse/shared";
import { expect, it } from "vitest";
import { changeQuarantine } from "../../src/modules/quarantine/change-quarantine.service";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";

const database = useTestDatabase();
const openedAt = new Date("2026-12-11T05:00:00Z");
const investigatedAt = new Date("2026-12-11T05:15:00Z");
const closedAt = new Date("2026-12-11T05:30:00Z");

async function prepare(slug: string) {
  const { db } = database;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Project", slug: "project" } });
  const member = await db.user.create({ data: { email: slug + "@example.test", name: "Member" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: member.id, role: "MEMBER" } });
  const suite = await db.testSuite.create({
    data: { projectId: project.id, filePath: "retry.spec.ts", name: "Suite" },
  });
  const testCase = await db.testCase.create({
    data: {
      projectId: project.id,
      suiteId: suite.id,
      identifier: "retry",
      title: "Retry",
      titlePath: ["Retry"],
      lastStatus: "FAILED",
      lastSeenAt: openedAt,
    },
  });
  return { db, ctx: { orgId: org.id, projectId: project.id, userId: member.id }, id: testCase.id };
}

it("[SC-QUA-030] recovers the same lean opening and closing identities independently of Redis", async () => {
  const { db, ctx, id } = await prepare("recoverable");
  const record = await openQuarantine(db, ctx, id, { reason: "Private opening text" }, openedAt);
  await changeQuarantine(
    db,
    ctx,
    record.id,
    { status: "INVESTIGATING", note: "Private investigation" },
    investigatedAt,
  );
  await changeQuarantine(db, ctx, record.id, { status: "RESOLVED", note: "Private closing text" }, closedAt);
  const [opening, investigation, closing] = await db.quarantineTransition.findMany({
    where: { quarantineId: record.id },
    orderBy: { createdAt: "asc" },
  });
  if (!opening || !investigation || !closing) throw new Error("The lifecycle audit is incomplete.");
  const scope = { orgId: ctx.orgId, projectId: ctx.projectId };
  const load = async () =>
    (await findPendingQuarantineLifecycleEvents(db)).filter(({ data }) => data.projectId === ctx.projectId);
  const expected = [
    { name: "quarantine.created", data: { ...scope, eventId: opening.id } },
    { name: "quarantine.closed", data: { ...scope, eventId: closing.id } },
  ];
  expect(await load()).toEqual(expected);
  expect(await load()).toEqual(expected);
  expect(QuarantineLifecycleJobSchema.safeParse({ ...expected[0]?.data, note: "Private" }).success).toBe(false);

  // Model a worker receipt written to PostgreSQL; audit content remains unchanged.
  await db.quarantineTransition.update({ where: { id: opening.id }, data: { domainReceivedAt: closedAt } });
  expect(await load()).toEqual([expected[1]]);
  const replacement = await openQuarantine(db, ctx, id, { reason: "New incident" }, new Date(closedAt.getTime() + 100));
  const newAudit = await db.quarantineTransition.findFirstOrThrow({ where: { quarantineId: replacement.id } });
  expect(await load()).toEqual([expected[1], { name: "quarantine.created", data: { ...scope, eventId: newAudit.id } }]);
});

it("[SC-QUA-031] excludes deleted tenants and never discovers an event after audit rollback", async () => {
  const open = await prepare("rollback-domain");
  const hidden = await prepare("deleted-project");
  const hiddenOrg = await prepare("deleted-org");
  await openQuarantine(hidden.db, hidden.ctx, hidden.id, { reason: "Hidden" }, openedAt);
  await openQuarantine(hiddenOrg.db, hiddenOrg.ctx, hiddenOrg.id, { reason: "Hidden organization" }, openedAt);
  await hidden.db.project.update({ where: { id: hidden.ctx.projectId }, data: { deletedAt: closedAt } });
  await hiddenOrg.db.organization.update({ where: { id: hiddenOrg.ctx.orgId }, data: { deletedAt: closedAt } });
  await open.db
    .$executeRaw`ALTER TABLE "QuarantineTransition" ADD CONSTRAINT "test_reject_domain_audit" CHECK (false) NOT VALID`;
  try {
    await expect(openQuarantine(open.db, open.ctx, open.id, { reason: "Roll back" }, openedAt)).rejects.toThrow(
      /test_reject_domain_audit/,
    );
  } finally {
    await open.db.$executeRaw`ALTER TABLE "QuarantineTransition" DROP CONSTRAINT "test_reject_domain_audit"`;
  }
  const excluded = [open.ctx.projectId, hidden.ctx.projectId, hiddenOrg.ctx.projectId];
  expect(
    (await findPendingQuarantineLifecycleEvents(open.db)).filter(({ data }) => excluded.includes(data.projectId)),
  ).toEqual([]);
  await expect(open.db.testCase.findUnique({ where: { id: open.id } })).resolves.toMatchObject({
    isQuarantined: false,
  });
});
