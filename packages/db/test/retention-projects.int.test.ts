import { expect, it } from "vitest";
import { findRetentionProjects } from "../src/retention";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();

it("lists live projects in live organizations with their retention and plan, a page at a time", async () => {
  const { db } = database;
  const live = await db.organization.create({ data: { name: "Live", slug: "retention-live", planTier: "PRO" } });
  const gone = await db.organization.create({
    data: { name: "Gone", slug: "retention-gone", deletedAt: new Date() },
  });
  const projects = await Promise.all(
    [3, 30, 90].map((retentionDays) =>
      db.project.create({ data: { orgId: live.id, slug: `p${retentionDays}`, name: "p", retentionDays } }),
    ),
  );
  await db.project.create({ data: { orgId: live.id, slug: "deleted", name: "deleted", deletedAt: new Date() } });
  await db.project.create({ data: { orgId: gone.id, slug: "orphan", name: "orphan" } });

  const expected = projects
    .map(({ id, orgId, retentionDays }) => ({ id, orgId, retentionDays, org: { planTier: "PRO" } }))
    .sort((x, y) => x.id.localeCompare(y.id));
  const firstPage = await findRetentionProjects(db, undefined, 2);
  expect(firstPage).toEqual(expected.slice(0, 2));
  expect(await findRetentionProjects(db, firstPage.at(-1)?.id, 2)).toEqual(expected.slice(2));
  expect(await findRetentionProjects(db)).toEqual(expected);
});
