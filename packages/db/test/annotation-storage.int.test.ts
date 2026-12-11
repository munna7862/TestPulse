import { expect, it } from "vitest";
import { createTenantDb } from "../src/tenant-client";
import { TenantScopeError } from "../src/tenant-scope";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();
const now = new Date("2026-12-11T00:00:00.000Z");

async function fixtures(slug: string) {
  const db = database.db;
  const org = await db.organization.create({ data: { name: slug, slug } });
  const external = await db.organization.create({ data: { name: slug + "-external", slug: slug + "-external" } });
  const author = await db.user.create({ data: { name: "Comment author", email: slug + "@example.test" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: author.id, role: "MEMBER" } });
  async function makeCase(orgId: string, projectSlug: string) {
    const project = await db.project.create({ data: { orgId, slug: projectSlug, name: projectSlug } });
    const tenant = createTenantDb(db, { orgId, projectId: project.id });
    const suite = await tenant.testSuite.create({
      data: { projectId: project.id, name: "Sample", filePath: "sample.spec.ts" },
    });
    const test = await tenant.testCase.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        identifier: "sample-case",
        title: "Sample",
        titlePath: ["Sample"],
        lastStatus: "FAILED",
        lastSeenAt: now,
      },
    });
    return { tenant, projectId: project.id, testCaseId: test.id };
  }
  return {
    author,
    orgId: org.id,
    own: await makeCase(org.id, "primary"),
    sibling: await makeCase(org.id, "sibling"),
    foreign: await makeCase(external.id, "foreign"),
  };
}

it("[SC-ANN-007] stores text, bounded length, mentions and annotation lifecycle without erasing history", async () => {
  const { author, own } = await fixtures("annotation-lifecycle");
  const input = { projectId: own.projectId, testCaseId: own.testCaseId, authorId: author.id };
  const created = await own.tenant.annotation.create({ data: { ...input, body: "Observed in CI", createdAt: now } });
  expect(created).toMatchObject({ ...input, createdAt: now, editedAt: null, deletedAt: null, mentionedUserIds: [] });
  const later = new Date(now.getTime() + 1000);
  const limit = "a".repeat(5000);
  await expect(
    own.tenant.annotation.updateMany({
      where: { id: created.id },
      data: { body: limit, editedAt: later, mentionedUserIds: [author.id] },
    }),
  ).resolves.toEqual({ count: 1 });
  await expect(own.tenant.annotation.findFirst({ where: { id: created.id } })).resolves.toMatchObject({
    body: limit,
    editedAt: later,
    mentionedUserIds: [author.id],
  });
  for (const body of ["", "a".repeat(5001)]) {
    await expect(own.tenant.annotation.create({ data: { ...input, body } })).rejects.toThrow(
      /Annotation_body_length_check/,
    );
  }
  await own.tenant.annotation.updateMany({ where: { id: created.id }, data: { deletedAt: later } });
  await expect(own.tenant.annotation.findFirst({ where: { id: created.id, deletedAt: null } })).resolves.toBeNull();
  await expect(own.tenant.annotation.findFirst({ where: { id: created.id } })).resolves.toMatchObject({
    deletedAt: later,
  });
});

it("[SC-ANN-008] rejects sibling and foreign case links and only reads or changes its own annotation rows", async () => {
  const { author, orgId, own, sibling, foreign } = await fixtures("annotation-scope");
  const body = "Scoped note";
  for (const target of [sibling, foreign]) {
    await expect(
      own.tenant.annotation.create({
        data: { projectId: own.projectId, testCaseId: target.testCaseId, authorId: author.id, body },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
  }
  const other = await sibling.tenant.annotation.create({
    data: { projectId: sibling.projectId, testCaseId: sibling.testCaseId, authorId: author.id, body },
  });
  await expect(foreign.tenant.annotation.findFirst({ where: { id: other.id } })).resolves.toBeNull();
  await expect(own.tenant.annotation.findFirst({ where: { id: other.id } })).resolves.toBeNull();
  await expect(
    own.tenant.annotation.updateMany({ where: { id: other.id }, data: { body: "Changed" } }),
  ).resolves.toEqual({ count: 0 });
  await expect(sibling.tenant.annotation.findFirst({ where: { id: other.id } })).resolves.toEqual(other);
  await expect(createTenantDb(database.db, { orgId }).annotation.findMany()).rejects.toBeInstanceOf(TenantScopeError);
  await expect(
    own.tenant.annotation.create({
      data: { projectId: sibling.projectId, testCaseId: sibling.testCaseId, authorId: author.id, body },
    }),
  ).rejects.toBeInstanceOf(TenantScopeError);
});

it("[SC-ANN-009] preserves attribution after membership removal, nulls a deleted user and removes case data on purge", async () => {
  const { author, orgId, own, sibling } = await fixtures("annotation-purge");
  const annotation = await own.tenant.annotation.create({
    data: { projectId: own.projectId, testCaseId: own.testCaseId, authorId: author.id, body: "Recorded finding" },
  });
  const siblingAnnotation = await sibling.tenant.annotation.create({
    data: { projectId: sibling.projectId, testCaseId: sibling.testCaseId, authorId: author.id, body: "Sibling note" },
  });
  await createTenantDb(database.db, { orgId }).orgMember.deleteMany({ where: { userId: author.id } });
  await expect(own.tenant.annotation.findFirst({ where: { id: annotation.id } })).resolves.toMatchObject({
    authorId: author.id,
  });
  await database.db.user.delete({ where: { id: author.id } });
  await expect(own.tenant.annotation.findFirst({ where: { id: annotation.id } })).resolves.toMatchObject({
    authorId: null,
    body: "Recorded finding",
  });
  await own.tenant.testCase.deleteMany({ where: { id: own.testCaseId } });
  await expect(own.tenant.annotation.findFirst({ where: { id: annotation.id } })).resolves.toBeNull();
  await expect(sibling.tenant.annotation.findFirst({ where: { id: siblingAnnotation.id } })).resolves.toMatchObject({
    body: "Sibling note",
    authorId: null,
  });
  await createTenantDb(database.db, { orgId }).project.deleteMany({ where: { id: sibling.projectId } });
  await expect(sibling.tenant.annotation.findFirst({ where: { id: siblingAnnotation.id } })).resolves.toBeNull();
});
