import type { PrismaClient } from "@testpulse/db";
import { changeQuarantine } from "../../src/modules/quarantine/change-quarantine.service";
import { openQuarantine } from "../../src/modules/quarantine/open-quarantine.service";

export async function prepareDomainEvents(db: PrismaClient, slug: string) {
  const org = await db.organization.create({ data: { name: slug, slug } });
  const project = await db.project.create({ data: { orgId: org.id, name: "Project", slug: "project" } });
  const sibling = await db.project.create({ data: { orgId: org.id, name: "Sibling", slug: "sibling" } });
  const other = await db.organization.create({ data: { name: slug + "-other", slug: slug + "-other" } });
  const user = await db.user.create({ data: { email: slug + "@example.test", name: "Member" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: user.id, role: "MEMBER" } });
  const suite = await db.testSuite.create({
    data: { projectId: project.id, filePath: "retry.spec.ts", name: "Retry" },
  });
  const openedAt = new Date("2026-12-11T05:00:00Z");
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
  const scope = { orgId: org.id, projectId: project.id };
  const ctx = { ...scope, userId: user.id };
  const record = await openQuarantine(db, ctx, testCase.id, { reason: "Do not include this reason" }, openedAt);
  await changeQuarantine(db, ctx, record.id, { status: "INVESTIGATING" }, new Date("2026-12-11T05:15:00Z"));
  await changeQuarantine(
    db,
    ctx,
    record.id,
    { status: "DISMISSED", note: "Do not include this note" },
    new Date("2026-12-11T05:30:00Z"),
  );
  const lookup = (toStatus: "ACTIVE" | "INVESTIGATING" | "DISMISSED") =>
    db.quarantineTransition.findFirstOrThrow({ where: { quarantineId: record.id, toStatus } });
  const [opening, investigation, closing] = await Promise.all([
    lookup("ACTIVE"),
    lookup("INVESTIGATING"),
    lookup("DISMISSED"),
  ]);
  return { scope, wrongProject: sibling.id, wrongOrg: other.id, opening, investigation, closing };
}
