import { expect, it } from "vitest";
import { lockProjectSlaDays, recomputeOpenQuarantineSlaDueAt } from "../src/project-sla";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const opened = new Date("2026-12-01T00:00:00.000Z");

it("[SC-QUA-070] reads the live project SLA under lock and moves only open due dates in that project", async () => {
  const db = database.db;
  const org = await db.organization.create({ data: { name: "sla-lock", slug: "sla-lock" } });
  const project = await db.project.create({ data: { orgId: org.id, name: "P", slug: "p", slaDays: 30 } });
  const suite = await db.testSuite.create({ data: { projectId: project.id, filePath: "a.spec.ts", name: "A" } });
  const record = async (identifier: string, status: "ACTIVE" | "RESOLVED") => {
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
        status,
        reason: "R",
        createdById: "u",
        createdAt: opened,
        slaDueAt: opened,
      },
    });
  };
  const open = await record("open", "ACTIVE");
  const closed = await record("closed", "RESOLVED");
  const scope = { orgId: org.id, projectId: project.id };

  await expect(db.$transaction((tx) => lockProjectSlaDays(tx, scope))).resolves.toBe(30);
  await expect(db.$transaction((tx) => lockProjectSlaDays(tx, { ...scope, orgId: project.id }))).resolves.toBe(
    undefined,
  );
  const now = new Date("2026-12-05T00:00:00.000Z");
  await expect(db.$transaction((tx) => recomputeOpenQuarantineSlaDueAt(tx, scope, 30, now))).resolves.toBe(1);
  await expect(db.$transaction((tx) => recomputeOpenQuarantineSlaDueAt(tx, scope, 30, now))).resolves.toBe(0);
  const read = (id: string) => db.quarantineRecord.findUniqueOrThrow({ where: { id } });
  expect(await read(open.id)).toMatchObject({ slaDueAt: new Date("2026-12-31T00:00:00.000Z"), updatedAt: now });
  expect((await read(closed.id)).slaDueAt).toEqual(opened);

  await db.organization.update({ where: { id: org.id }, data: { deletedAt: now } });
  await expect(db.$transaction((tx) => lockProjectSlaDays(tx, scope))).resolves.toBe(undefined);
});
