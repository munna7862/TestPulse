import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { callAs, createOrgTestApp, createUser, type TestUser } from "../orgs/helpers";

const database = useTestDatabase();
let app: FastifyInstance;
let viewer: TestUser;
let projectId: string;
let foreignId: string;
const ids = new Map<string, string>();
const path = (query: string, id = projectId) => `/api/v1/projects/${id}/analytics/leaderboards?${query}`;

type Day = { date: string; results: number; failed: number; flaky: number; avg: number | null };

beforeAll(async () => {
  const { db } = database;
  app = await createOrgTestApp(db);
  viewer = await createUser(app, db, "leaderboard-viewer@example.test");
  const org = await db.organization.create({ data: { name: "Boards", slug: "leaderboards-primary" } });
  const other = await db.organization.create({ data: { name: "Other", slug: "leaderboards-other" } });
  await db.orgMember.create({ data: { orgId: org.id, userId: viewer.id, role: "VIEWER" } });
  projectId = (await db.project.create({ data: { orgId: org.id, slug: "boards", name: "Boards" } })).id;
  foreignId = (await db.project.create({ data: { orgId: other.id, slug: "boards-x", name: "Boards X" } })).id;

  const seed = async (project: string, title: string, flakyScore: number, days: Day[]) => {
    const suite = await db.testSuite.create({ data: { projectId: project, name: title, filePath: `${title}.ts` } });
    const testCase = await db.testCase.create({
      data: {
        projectId: project,
        suiteId: suite.id,
        identifier: title,
        title,
        titlePath: [title],
        lastStatus: "PASSED",
        lastSeenAt: new Date("2026-12-02T00:00:00.000Z"),
        flakyScore,
      },
    });
    ids.set(title, testCase.id);
    await db.testCaseDailyMetric.createMany({
      data: days.map((day) => ({
        projectId: project,
        testCaseId: testCase.id,
        date: new Date(`${day.date}T00:00:00.000Z`),
        resultCount: day.results,
        passedCount: day.results - day.failed - day.flaky,
        failedCount: day.failed,
        flakyCount: day.flaky,
        skippedCount: 0,
        avgDurationMs: day.avg,
      })),
    });
  };

  // alpha and bravo tie on 3 failures; alpha and delta tie on 200 ms and on 1 flaky result.
  await seed(projectId, "alpha", 10, [
    { date: "2026-12-01", results: 4, failed: 2, flaky: 1, avg: 100 },
    { date: "2026-12-02", results: 2, failed: 1, flaky: 0, avg: 400 },
  ]);
  await seed(projectId, "bravo", 0, [{ date: "2026-12-01", results: 3, failed: 3, flaky: 0, avg: 300 }]);
  await seed(projectId, "charlie", 60, [{ date: "2026-12-02", results: 5, failed: 0, flaky: 2, avg: 50 }]);
  await seed(projectId, "delta", 40, [{ date: "2026-12-02", results: 2, failed: 0, flaky: 1, avg: 200 }]);
  // Outside the window and in another organization: never ranked.
  await seed(projectId, "echo", 90, [{ date: "2026-11-30", results: 9, failed: 9, flaky: 9, avg: 9_000 }]);
  await seed(foreignId, "foxtrot", 90, [{ date: "2026-12-01", results: 9, failed: 9, flaky: 9, avg: 9_000 }]);
});

afterAll(async () => {
  await app?.close();
});

const ranked = (board: Array<{ rank: number; title: string }>) => board.map(({ rank, title }) => `${rank}:${title}`);

it("[SC-ANL-004] ranks failing, slowest and flakiest tests with deterministic tie-breaks", async () => {
  const response = await callAs(app, viewer, "GET", path("from=2026-12-01&to=2026-12-02"));
  expect(response.statusCode).toBe(200);
  const { data } = response.json<{
    data: Record<"failing" | "slowest" | "flakiest", Array<{ rank: number; title: string }>>;
  }>();
  expect(ranked(data.failing)).toEqual(["1:alpha", "2:bravo"]);
  expect(ranked(data.slowest)).toEqual(["1:bravo", "2:alpha", "3:delta", "4:charlie"]);
  // Equal flaky counts fall back to the flaky score, then the title.
  expect(ranked(data.flakiest)).toEqual(["1:charlie", "2:delta", "3:alpha"]);
  expect(data.failing[0]).toEqual({
    rank: 1,
    testCaseId: ids.get("alpha"),
    title: "alpha",
    resultCount: 6,
    failedCount: 3,
    flakyCount: 1,
    failureRate: 0.5,
    avgDurationMs: 200,
    lastFailedOn: "2026-12-02",
    lastFlakyOn: "2026-12-01",
    flakyScore: 10,
  });

  const again = await callAs(app, viewer, "GET", path("from=2026-12-01&to=2026-12-02"));
  expect(again.json()).toEqual(response.json());

  const limited = await callAs(app, viewer, "GET", path("from=2026-12-01&to=2026-12-02&limit=1"));
  expect(limited.json()).toMatchObject({
    data: { failing: [{ title: "alpha" }], slowest: [{ title: "bravo" }], flakiest: [{ title: "charlie" }] },
  });
});

it("[SC-ANL-004] refuses bad windows and limits and hides other organizations' projects", async () => {
  for (const query of ["from=2026-12-02&to=2026-12-01", "from=2026-12-01&to=2026-12-02&limit=0", "limit=5"]) {
    expect((await callAs(app, viewer, "GET", path(query))).statusCode, query).toBe(400);
  }
  const foreign = await callAs(app, viewer, "GET", path("from=2026-12-01&to=2026-12-02", foreignId));
  expect(foreign.statusCode).toBe(404);
  expect(foreign.body).not.toContain("foxtrot");
});
