import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const webId = "01950000-0000-7000-8000-000000000101";
const flakyId = "01950000-0000-7000-8000-000000000201";
const createdAt = "2026-12-05T08:00:00.000Z";
const DAY_MS = 86_400_000;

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
      json: {
        success: true,
        data: [
          {
            id: webId,
            orgId,
            slug: "web",
            name: "Web App",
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
          },
        ],
      },
    }),
  );
  await page.route(`**/api/v1/projects/${webId}/runs**`, (route) =>
    route.fulfill({ json: { success: true, data: [], meta: { cursor: null, limit: 25 } } }),
  );
}

/** Each day has 2 passing runs and 10 rated results: 9 passed in the last 7 days, 8 passed in the 7 before. */
function days(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  const rows = [];
  for (let time = start; time <= end; time += DAY_MS) {
    const passed = end - time < 7 * DAY_MS ? 9 : 8;
    rows.push({
      date: new Date(time).toISOString().slice(0, 10),
      runCount: 2,
      passedRunCount: 2,
      failedRunCount: 0,
      runPassRate: 1,
      resultCount: 10,
      passedResultCount: passed,
      failedResultCount: 10 - passed,
      flakyResultCount: 0,
      skippedResultCount: 0,
      testPassRate: passed / 10,
      avgRunDurationMs: 60_000,
      p95RunDurationMs: 90_000,
    });
  }
  return rows;
}

test("[SC-DASH-007] shows pass rate, flakiest tests and quarantine health for the active project", async ({ page }) => {
  await mockWorkspace(page);
  const windows: string[] = [];
  await page.route(`**/api/v1/projects/${webId}/analytics/daily**`, (route) => {
    const url = new URL(route.request().url());
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    windows.push(`${from}..${to}`);
    return route.fulfill({ json: { success: true, data: { branch: "*", from, to, days: days(from, to) } } });
  });
  await page.route(`**/api/v1/projects/${webId}/analytics/leaderboards**`, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          from: "2026-11-13",
          to: "2026-12-12",
          failing: [],
          slowest: [],
          flakiest: [
            {
              rank: 1,
              testCaseId: flakyId,
              title: "checkout › applies a coupon",
              resultCount: 12,
              failedCount: 0,
              flakyCount: 4,
              failureRate: 0,
              avgDurationMs: 2_000,
              lastFailedOn: null,
              lastFlakyOn: "2026-12-11",
              flakyScore: 60,
            },
          ],
        },
      },
    }),
  );
  await page.route(`**/api/v1/projects/${webId}/quarantines/metrics`, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          openCount: 3,
          escalatedOpenCount: 1,
          overdueOpenCount: 1,
          resolvedCount: 4,
          dismissedCount: 1,
          mttrMs: 2 * DAY_MS,
          meanTimeToDismissMs: DAY_MS,
          resolutionRate: 0.8,
          resolvedWithinSlaRate: 0.75,
        },
      },
    }),
  );

  await page.goto("/runs");
  await page.getByRole("link", { name: "Project overview" }).click();
  await expect(page).toHaveURL(/\/o\/example\/p\/web$/u);
  await expect(page.getByRole("heading", { level: 1, name: "Web App" })).toBeVisible();

  const passRate = page.getByRole("region", { name: "Pass rate, last 7 days" });
  await expect(passRate.getByText("90.0%")).toBeVisible();
  await expect(passRate.getByText("100.0%")).toBeVisible();
  await expect(passRate.getByText("14", { exact: true })).toBeVisible();
  await expect(passRate.getByText(/Up 10\.0 percentage points compared with the 7 days before\./u)).toBeVisible();
  expect(windows).toHaveLength(1);
  const [from, to] = (windows[0] ?? "").split("..");
  expect((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS).toBe(13);

  const flakiest = page.getByRole("region", { name: "Flakiest tests, last 30 days" });
  await expect(flakiest.getByRole("link", { name: "checkout › applies a coupon" })).toHaveAttribute(
    "href",
    `/o/example/p/web/tests/${flakyId}`,
  );
  await expect(flakiest.getByText("· 4 flaky of 12")).toBeVisible();

  const health = page.getByRole("region", { name: "Quarantine health" });
  await expect(health.getByText("Open", { exact: true })).toBeVisible();
  await expect(health.getByText("Mean time to resolve")).toBeVisible();
  await expect(health.getByText("2 days")).toBeVisible();

  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("[SC-DASH-007] shows the access message for a project that is gone", async ({ page }) => {
  await mockWorkspace(page);
  await page.goto("/o/example/p/missing");
  await expect(
    page.getByRole("alert").filter({ hasText: "This project is unavailable or you no longer have access." }),
  ).toBeVisible();
});
