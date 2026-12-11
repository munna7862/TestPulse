import { expect, it } from "vitest";
import { findDueQuarantineSlaRecords, findPendingQuarantineSlaEvents } from "../src/quarantine-sla";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const opened = new Date("2026-12-01T00:00:00.000Z");
const due = new Date("2026-12-11T00:00:00.000Z");
const at = (days: number) => new Date(opened.getTime() + days * 86_400_000);

async function fixture(slug: string) {
  const db = database.db;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Project", slug: "project" } });
  const suite = await db.testSuite.create({ data: { projectId: project.id, filePath: "a.spec.ts", name: "A" } });
  const record = async (identifier: string, data: Record<string, unknown> = {}) => {
    const test = await db.testCase.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        identifier,
        title: identifier,
        titlePath: [identifier],
        lastStatus: "FAILED",
        lastSeenAt: opened,
      },
    });
    return await db.quarantineRecord.create({
      data: {
        projectId: project.id,
        testCaseId: test.id,
        reason: "Private",
        createdById: "triager",
        createdAt: opened,
        slaDueAt: due,
        ...data,
      },
    });
  };
  return { db, org, project, record };
}

it("[SC-QUA-011] discovers only open live records with a marker due, earliest due date first", async () => {
  const { db, org, project, record } = await fixture("sla-discovery");
  const own = (rows: Array<{ id: string }>, ids: string[]) => rows.map(({ id }) => id).filter((id) => ids.includes(id));
  const waiting = await record("waiting");
  const warned = await record("warned", { warnedAt: at(8) });
  const done = await record("done", { warnedAt: at(8), escalatedAt: at(10), overdueFlaggedAt: at(20) });
  const closed = await record("closed", { status: "RESOLVED", closedAt: at(1) });
  const ids = [waiting.id, warned.id, done.id, closed.id];

  expect(own(await findDueQuarantineSlaRecords(db, new Date(at(8).getTime() - 1)), ids)).toEqual([]);
  expect(own(await findDueQuarantineSlaRecords(db, at(8)), ids)).toEqual([waiting.id]);
  const late = await findDueQuarantineSlaRecords(db, at(30));
  expect(own(late, ids).sort()).toEqual([waiting.id, warned.id].sort());
  expect(late.find(({ id }) => id === warned.id)).toMatchObject({
    orgId: org.id,
    projectId: project.id,
    warnedAt: at(8),
    escalatedAt: null,
  });
  await db.organization.update({ where: { id: org.id }, data: { deletedAt: at(30) } });
  expect(own(await findDueQuarantineSlaRecords(db, at(30)), ids)).toEqual([]);
});

it("[SC-QUA-009] lists unreceived marker events oldest first with lean scoped data", async () => {
  const { db, org, project, record } = await fixture("sla-pending");
  const first = await record("first", { warnedAt: at(8), escalatedAt: at(10), escalatedReceivedAt: at(10) });
  const second = await record("second", { warnedAt: at(9) });
  const scoped = (quarantineId: string) => ({ quarantineId, orgId: org.id, projectId: project.id });
  const pending = (await findPendingQuarantineSlaEvents(db)).filter(({ data }) =>
    [first.id, second.id].includes(data.quarantineId),
  );
  expect(pending).toEqual([
    { name: "quarantine.sla_warning", data: scoped(first.id) },
    { name: "quarantine.sla_warning", data: scoped(second.id) },
  ]);
  await db.project.update({ where: { id: project.id }, data: { deletedAt: at(11) } });
  expect((await findPendingQuarantineSlaEvents(db)).filter(({ data }) => data.projectId === project.id)).toEqual([]);
});
