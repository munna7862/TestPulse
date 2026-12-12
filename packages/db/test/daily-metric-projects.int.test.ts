import { expect, it } from "vitest";
import { findDailyMetricProjects } from "../src/daily-metrics";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();

it("lists live projects in live organizations by id, a page at a time", async () => {
  const { db } = database;
  const live = await db.organization.create({ data: { name: "Live", slug: "metric-projects-live" } });
  const gone = await db.organization.create({
    data: { name: "Gone", slug: "metric-projects-gone", deletedAt: new Date() },
  });
  const projects = await Promise.all(
    ["a", "b", "c"].map((slug) => db.project.create({ data: { orgId: live.id, slug, name: slug } })),
  );
  await db.project.create({ data: { orgId: live.id, slug: "deleted", name: "deleted", deletedAt: new Date() } });
  await db.project.create({ data: { orgId: gone.id, slug: "orphan", name: "orphan" } });

  const expected = projects.map(({ id, orgId }) => ({ id, orgId })).sort((x, y) => x.id.localeCompare(y.id));
  const firstPage = await findDailyMetricProjects(db, undefined, 2);
  expect(firstPage).toEqual(expected.slice(0, 2));
  expect(await findDailyMetricProjects(db, firstPage.at(-1)?.id, 2)).toEqual(expected.slice(2));
  expect(await findDailyMetricProjects(db)).toEqual(expected);
});
