import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const webId = "01950000-0000-7000-8000-000000000101";
const apiId = "01950000-0000-7000-8000-000000000102";
const failingId = "01950000-0000-7000-8000-000000000201";
const slowId = "01950000-0000-7000-8000-000000000202";
const createdAt = "2026-12-05T08:00:00.000Z";
const path = "/o/example/p/api/analytics";
const DAY_MS = 86_400_000;

function project(id: string, slug: string, name: string) {
  return {
    id,
    orgId,
    slug,
    name,
    description: null,
    defaultBranch: "main",
    slaDays: 14,
    retentionDays: 30,
    flakyWindow: 10,
    flakyThreshold: 3,
    trackedBranches: ["main"],
    role: "VIEWER",
    createdAt,
    updatedAt: createdAt,
  };
}

async function mockWorkspace(page: Page) {
  await page.route("**/api/v1/orgs", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: [{ id: orgId, name: "Example Org", slug: "example", planTier: "FREE", role: "VIEWER", createdAt }],
      },
    }),
  );
  await page.route(`**/api/v1/orgs/${orgId}/projects`, (route) =>
    route.fulfill({
      json: { success: true, data: [project(webId, "web", "Web App"), project(apiId, "api", "Service API")] },
    }),
  );
}

function days(from: string, to: string, withRuns: boolean) {
  const out = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY_MS) {
    const date = new Date(at).toISOString().slice(0, 10);
    const ran = withRuns && date === to;
    out.push({
      date,
      runCount: ran ? 2 : 0,
      passedRunCount: ran ? 1 : 0,
      failedRunCount: ran ? 1 : 0,
      runPassRate: ran ? 0.5 : null,
      resultCount: ran ? 10 : 0,
      passedResultCount: ran ? 8 : 0,
      failedResultCount: ran ? 1 : 0,
      flakyResultCount: ran ? 1 : 0,
      skippedResultCount: 0,
      testPassRate: ran ? 0.8 : null,
      avgRunDurationMs: ran ? 185_000 : null,
      p95RunDurationMs: ran ? 240_000 : null,
    });
  }
  return out;
}

function entry(rank: number, testCaseId: string, title: string) {
  return {
    rank,
    testCaseId,
    title,
    resultCount: 4,
    failedCount: 3,
    flakyCount: 0,
    failureRate: 0.75,
    avgDurationMs: 12_400,
    lastFailedOn: "2026-12-11",
    lastFlakyOn: null,
    flakyScore: 0,
  };
}

test("[SC-ANL-003] opens the active project's analytics from Test Runs", async ({ page }) => {
  await mockWorkspace(page);
  await page.route(`**/api/v1/projects/${webId}/runs**`, (route) =>
    route.fulfill({ json: { success: true, data: [], meta: { cursor: null, limit: 25 } } }),
  );
  await page.route(`**/api/v1/projects/${webId}/analytics/daily**`, (route) => {
    const url = new URL(route.request().url());
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    return route.fulfill({ json: { success: true, data: { branch: "*", from, to, days: days(from, to, false) } } });
  });
  await page.route(`**/api/v1/projects/${webId}/analytics/leaderboards**`, (route) =>
    route.fulfill({
      json: { success: true, data: { from: "2026-11-13", to: "2026-12-12", failing: [], slowest: [], flakiest: [] } },
    }),
  );
  await page.goto("/runs");
  await page.getByRole("link", { name: "View analytics" }).click();
  await expect(page).toHaveURL(/\/o\/example\/p\/web\/analytics$/u);
  await expect(page.getByText("No finished runs in this range yet.")).toBeVisible();
  await expect(page.getByText("No failures in this range.")).toBeVisible();
});

test("[SC-ANL-003] filters trends by range and branch with a data table and no axe violations", async ({ page }) => {
  await mockWorkspace(page);
  const daily: URLSearchParams[] = [];
  await page.route(`**/api/v1/projects/${apiId}/analytics/daily**`, (route) => {
    const url = new URL(route.request().url());
    daily.push(url.searchParams);
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    const branch = url.searchParams.get("branch") ?? "*";
    return route.fulfill({ json: { success: true, data: { branch, from, to, days: days(from, to, true) } } });
  });
  await page.route(`**/api/v1/projects/${apiId}/analytics/leaderboards**`, (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({
      json: {
        success: true,
        data: {
          from: url.searchParams.get("from"),
          to: url.searchParams.get("to"),
          failing: [entry(1, failingId, "Checkout fails")],
          slowest: [entry(1, slowId, "Large export")],
          flakiest: [],
        },
      },
    });
  });

  await page.goto(path);
  await expect(page.getByText("Example Org / Service API")).toBeVisible();
  await expect(page.getByRole("img", { name: /Test pass rate per day: average 80\.0% over 30 days/u })).toBeVisible();
  await expect(page.getByRole("link", { name: "Checkout fails" })).toHaveAttribute(
    "href",
    `/o/example/p/api/tests/${failingId}`,
  );
  await expect(page.getByText("3 of 4 failed (75.0%)")).toBeVisible();
  await expect(page.getByText("Average 12.4 s over 4 results")).toBeVisible();
  await expect(page.getByText("No flaky results in this range.")).toBeVisible();

  await page.getByText("Show the numbers as a table").click();
  const table = page.getByRole("table", { name: /Daily runs, pass rates and durations/u });
  await expect(table.getByRole("row")).toHaveCount(31);
  await expect(table.getByRole("cell", { name: "3m 05s" })).toBeVisible();

  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByRole("button", { name: "Last 7 days" }).click();
  await expect(page.getByRole("button", { name: "Last 7 days" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("img", { name: /Test pass rate per day: average 80\.0% over 7 days/u })).toBeVisible();
  await page.getByText("Show the numbers as a table").click();
  await expect(table.getByRole("row")).toHaveCount(8);

  await page.getByLabel("Branch for trends").fill("release/1");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("heading", { name: "Trends on release/1" })).toBeVisible();

  const spans = daily.map((query) => {
    const from = Date.parse(`${query.get("from")}T00:00:00Z`);
    const to = Date.parse(`${query.get("to")}T00:00:00Z`);
    return [(to - from) / DAY_MS + 1, query.get("branch")];
  });
  expect(spans).toEqual([
    [30, null],
    [7, null],
    [7, "release/1"],
  ]);
});

test("[SC-ANL-003] shows the access message when the project is gone", async ({ page }) => {
  await mockWorkspace(page);
  await page.route(`**/api/v1/projects/${apiId}/analytics/**`, (route) =>
    route.fulfill({ status: 404, json: { success: false, error: { code: "NOT_FOUND", message: "Not found" } } }),
  );
  await page.goto(path);
  await expect(
    page.getByRole("alert").filter({ hasText: "This project is unavailable or you no longer have access." }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Check access again" })).toBeVisible();
  await expect(page.getByRole("img", { name: /Test pass rate per day/u })).toHaveCount(0);
});
