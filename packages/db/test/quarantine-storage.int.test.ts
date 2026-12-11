import { expect, it } from "vitest";
import { createTenantDb } from "../src/tenant-client";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const now = new Date("2026-12-11T00:00:00.000Z");
const due = new Date("2026-12-25T00:00:00.000Z");

async function fixtures(slug: string) {
  const db = database.db;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const first = await db.project.create({ data: { orgId: org.id, name: "First", slug: "first" } });
  const sibling = await db.project.create({ data: { orgId: org.id, name: "Sibling", slug: "sibling" } });
  async function makeCase(projectId: string) {
    const tenant = createTenantDb(db, { orgId: org.id, projectId });
    const suite = await tenant.testSuite.create({
      data: { projectId, filePath: "checkout.spec.ts", name: "Checkout" },
    });
    const test = await tenant.testCase.create({
      data: {
        projectId,
        suiteId: suite.id,
        identifier: "payment-case",
        title: "Payment",
        titlePath: ["Payment"],
        lastStatus: "FAILED",
        lastSeenAt: now,
      },
    });
    return {
      tenant,
      record: {
        projectId,
        testCaseId: test.id,
        reason: "Nondeterministic outcome",
        createdById: "triager",
        slaDueAt: due,
      },
    };
  }
  return { own: await makeCase(first.id), other: await makeCase(sibling.id) };
}

it("[SC-QUA-015] allows exactly one open quarantine across concurrent writes and preserves prior history", async () => {
  const { own } = await fixtures("quarantine-history");
  const { tenant, record } = own;
  const attempts = await Promise.allSettled([
    tenant.quarantineRecord.create({ data: { ...record, status: "ACTIVE" } }),
    tenant.quarantineRecord.create({ data: { ...record, status: "INVESTIGATING" } }),
  ]);
  const opened = attempts.filter((result) => result.status === "fulfilled");
  expect(opened).toHaveLength(1);
  expect(attempts.filter((result) => result.status === "rejected")).toMatchObject([{ reason: { code: "P2002" } }]);
  const first = opened[0];
  if (!first) throw new Error("Expected one open record");
  const original = first.value;
  await expect(tenant.quarantineRecord.findMany()).resolves.toHaveLength(1);
  const audit = await tenant.quarantineTransition.create({
    data: {
      projectId: record.projectId,
      quarantineId: original.id,
      fromStatus: original.status,
      toStatus: "RESOLVED",
      actorUserId: "triager",
      note: "Reliable again",
      createdAt: now,
    },
  });
  await tenant.quarantineRecord.updateMany({
    where: { id: original.id },
    data: { status: "RESOLVED", closedAt: now, closingNote: "Reliable again" },
  });
  const reopened = await tenant.quarantineRecord.create({ data: record });
  expect(reopened).toMatchObject({ status: "ACTIVE", slaDueAt: due });
  expect(reopened.id).not.toBe(original.id);
  await expect(tenant.quarantineRecord.findFirst({ where: { id: original.id } })).resolves.toMatchObject({
    status: "RESOLVED",
    closedAt: now,
    closingNote: "Reliable again",
  });
  await expect(tenant.quarantineTransition.findMany()).resolves.toEqual([audit]);
});

it("[SC-QUA-016] blocks sibling-project references and excludes their records and audit rows", async () => {
  const { own, other } = await fixtures("quarantine-scope");
  await expect(
    own.tenant.quarantineRecord.create({ data: { ...own.record, testCaseId: other.record.testCaseId } }),
  ).rejects.toMatchObject({ code: "P2003" });
  const foreign = await other.tenant.quarantineRecord.create({ data: other.record });
  const audit = await other.tenant.quarantineTransition.create({
    data: { projectId: other.record.projectId, quarantineId: foreign.id, toStatus: "ACTIVE", actorUserId: "triager" },
  });
  await expect(
    own.tenant.quarantineTransition.create({
      data: { projectId: own.record.projectId, quarantineId: foreign.id, toStatus: "ACTIVE" },
    }),
  ).rejects.toMatchObject({ code: "P2003" });
  await expect(own.tenant.quarantineRecord.findFirst({ where: { id: foreign.id } })).resolves.toBeNull();
  await expect(own.tenant.quarantineTransition.findFirst({ where: { id: audit.id } })).resolves.toBeNull();
  await expect(other.tenant.quarantineTransition.findFirst({ where: { id: audit.id } })).resolves.toEqual(audit);
});
