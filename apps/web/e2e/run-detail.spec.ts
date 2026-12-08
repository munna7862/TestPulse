import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const listProject = "01950000-0000-7000-8000-000000000101";
const linkedProject = "01950000-0000-7000-8000-000000000102";
const startedAt = "2026-12-05T08:00:00.000Z";
const runId = "sample-opaque-run";
const runPath = "/o/example/p/service/runs/12";
const runsApi = "/api/v1/projects/" + linkedProject + "/runs";
const summaryApi = runsApi + "/12";
const resultsApi = runsApi + "/" + runId + "/results";
const message = "<strong>Expected checkout to succeed</strong>";
const stack = "at checkout (tests/checkout.spec.ts:12:3)";
const ansi = String.fromCharCode(27);

const ok = (data: unknown) => ({ success: true, data });
const paged = (data: unknown[], cursor: string | null = null) => ({ ...ok(data), meta: { cursor, limit: 25 } });

function project(id: string, name: string, slug: string) {
  return {
    id,
    orgId,
    name,
    slug,
    description: null,
    defaultBranch: "main",
    slaDays: 14,
    retentionDays: 30,
    flakyWindow: 10,
    flakyThreshold: 3,
    trackedBranches: ["main"],
    role: "VIEWER",
    createdAt: startedAt,
    updatedAt: startedAt,
  };
}

const run = {
  id: runId,
  projectId: linkedProject,
  runNumber: 12,
  status: "FAILED",
  branch: "release",
  commitSha: "abcdef0",
  ciProvider: "github",
  createdAt: startedAt,
  startedAt,
  finishedAt: startedAt,
  lastActivityAt: startedAt,
  durationMs: 3000,
  expectedTestCount: 2,
  shardTotal: 1,
  shardsCompleted: 1,
  counters: { total: 2, passed: 1, failed: 1, skipped: 0, flaky: 0, quarantinedFailed: 0 },
};

function result(id: string, title: string, status: "FAILED" | "PASSED") {
  return {
    id,
    runId,
    testCaseId: "case-" + id,
    status,
    title,
    titlePath: ["Checkout", title],
    filePath: "tests/checkout.spec.ts",
    runnerProject: "chromium",
    isQuarantined: false,
    retryCount: 0,
    durationMs: 1000,
    shardIndex: 1,
    createdAt: startedAt,
  };
}

async function mockWorkspace(page: Page, linkedProjectFirst = false) {
  const web = project(listProject, "Web", "web");
  const service = project(linkedProject, "Service", "service");
  await page.route("**/api/v1/orgs", (route) =>
    route.fulfill({
      json: ok([
        { id: orgId, name: "Example Org", slug: "example", planTier: "FREE", role: "VIEWER", createdAt: startedAt },
      ]),
    }),
  );
  await page.route("**/api/v1/orgs/" + orgId + "/projects", (route) =>
    route.fulfill({
      json: ok(linkedProjectFirst ? [service, web] : [web, service]),
    }),
  );
}

test("[SC-DASH-002] opens a run from history and loads failure text on demand", async ({ page, context }) => {
  await mockWorkspace(page, true);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const numbers: (string | null)[] = [];
  const cursors: (string | null)[] = [];
  let detailRequests = 0;
  const failed = result("failed-result", "Rejects invalid totals", "FAILED");
  const passed = result("passed-result", "Accepts valid totals", "PASSED");
  await page.route(
    (url) => url.pathname === runsApi,
    (route) => route.fulfill({ json: paged([run]) }),
  );
  await page.route(
    (url) => url.pathname === summaryApi,
    (route) => {
      numbers.push(new URL(route.request().url()).searchParams.get("runNumber"));
      return route.fulfill({ json: ok(run) });
    },
  );
  await page.route(
    (url) => url.pathname === resultsApi,
    (route) => {
      const cursor = new URL(route.request().url()).searchParams.get("cursor");
      cursors.push(cursor);
      return route.fulfill({ json: cursor === "more" ? paged([passed]) : paged([failed], "more") });
    },
  );
  await page.route(
    (url) => url.pathname === resultsApi + "/" + failed.id,
    (route) => {
      detailRequests += 1;
      return route.fulfill({
        json: ok({ ...failed, errorMessage: ansi + "[31m" + message + ansi + "[0m", stackTrace: stack }),
      });
    },
  );

  await page.goto("/runs");
  const link = page.getByRole("link", { name: "Run #12" });
  await expect(link).toHaveAttribute("href", runPath);
  await link.press("Enter");
  await expect(page).toHaveURL(new RegExp(runPath + "$"));
  await expect(page.getByRole("heading", { name: "Run #12" })).toBeVisible();
  await expect(page.getByText("2 results", { exact: true })).toBeVisible();
  expect(numbers).toContain("12");
  const failedTitle = page.getByText(failed.title, { exact: true });
  await expect(failedTitle).toBeVisible();
  await page.getByRole("button", { name: "Load more results" }).click();
  await expect(page.getByText(passed.title, { exact: true })).toBeVisible();
  await expect(failedTitle).toBeVisible();
  expect(cursors).toContain("more");
  expect(detailRequests).toBe(0);

  await page.getByRole("button", { name: "Show error for " + failed.title }).press("Enter");
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(page.getByText(stack, { exact: true })).toBeVisible();
  await expect(page.locator("strong").filter({ hasText: "Expected checkout to succeed" })).toHaveCount(0);
  expect(detailRequests).toBe(1);
  await page.getByRole("button", { name: "Copy error details" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(message + "\n\n" + stack);

  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("[SC-DASH-002] resolves shared URLs independently of the default project and handles missing or empty runs", async ({
  page,
}) => {
  await mockWorkspace(page);
  const fetchedProjects: string[] = [];
  await page.route(/\/api\/v1\/projects\/[^/]+\/runs\/12\?/, (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split("/")[4] ?? "";
    fetchedProjects.push(id);
    return route.fulfill({ json: ok(run) });
  });
  await page.route(
    (url) => url.pathname === resultsApi,
    (route) => route.fulfill({ json: paged([]) }),
  );
  await page.goto(runPath);
  await expect(page.getByRole("heading", { name: "Run #12" })).toBeVisible();
  await expect(page.getByText("No test results yet", { exact: true })).toBeVisible();
  expect(fetchedProjects.length).toBeGreaterThan(0);
  expect(fetchedProjects.every((id) => id === linkedProject)).toBe(true);

  await page.goto("/o/example/p/unknown/runs/12");
  await expect(page.getByRole("heading", { name: "Run unavailable" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Run #12" })).toHaveCount(0);
});
