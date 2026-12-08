import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const projectId = "01950000-0000-7000-8000-000000000101";
const createdAt = "2026-12-05T08:00:00.000Z";
const branch = "release\u00a0";
const run = {
  id: "fixture-run-12",
  projectId,
  runNumber: 12,
  status: "RUNNING",
  branch,
  commitSha: "abcdef0",
  ciProvider: "github",
  createdAt,
  startedAt: createdAt,
  finishedAt: null,
  lastActivityAt: createdAt,
  durationMs: null,
  expectedTestCount: 12,
  shardTotal: 1,
  shardsCompleted: 0,
  counters: { total: 8, passed: 7, failed: 1, skipped: 0, flaky: 0, quarantinedFailed: 0 },
};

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
            id: projectId,
            orgId,
            name: "Web App",
            slug: "web",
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
}

test("[SC-DASH-003] preserves exact branch and keyboard focus when the run filters change", async ({ page }) => {
  await mockWorkspace(page);
  const requestedBranches: (string | null)[] = [];
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${projectId}/runs`,
    (route) => {
      const query = new URL(route.request().url()).searchParams;
      requestedBranches.push(query.get("branch"));
      return route.fulfill({ json: { success: true, data: [run], meta: { cursor: null, limit: 25 } } });
    },
  );
  await page.goto("/runs?from=2026-12-01&to=2026-12-05");
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2026-12-01");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2026-12-05");
  const branchInput = page.getByLabel("Branch", { exact: true });
  await branchInput.fill(branch);
  await branchInput.press("Enter");
  await expect.poll(() => requestedBranches).toContain(branch);
  await expect(branchInput).toBeFocused();
  await expect(page.getByText("8 of 12 reported")).toBeVisible();

  const clear = page.getByRole("button", { name: "Clear filters" });
  await clear.press("Enter");
  await expect(page).toHaveURL(/\/runs$/u);
  await expect(clear).toBeFocused();
  await expect(branchInput).toHaveValue("");
});

test("[SC-DASH-003] hides previously loaded rows across retries and filters after access is withdrawn", async ({
  page,
}) => {
  await mockWorkspace(page);
  let denied = false;
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${projectId}/runs`,
    async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (!query.has("cursor")) {
        if (denied) {
          return route.fulfill({
            status: 503,
            json: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Unavailable" } },
          });
        }
        return route.fulfill({ json: { success: true, data: [run], meta: { cursor: "older", limit: 25 } } });
      }
      await pending;
      denied = true;
      return route.fulfill({
        status: 403,
        json: { success: false, error: { code: "FORBIDDEN", message: "Forbidden" } },
      });
    },
  );
  await page.goto("/runs?status=running");
  const row = page.getByRole("heading", { name: "Run #12" });
  await expect(row).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/runs$/u);
  await expect(row).toBeVisible();
  try {
    await page.getByRole("button", { name: "Load more runs" }).click();
    await expect(page.getByRole("button", { name: "Loading more runs…" })).toBeDisabled();
    await expect(row).toBeVisible();
  } finally {
    release();
  }
  const unavailable = page.getByRole("heading", { name: "Runs unavailable" });
  await expect(unavailable).toBeVisible();
  await expect(row).toHaveCount(0);

  const retryResponse = page.waitForResponse(
    (response) => response.status() === 503 && response.url().includes(`/projects/${projectId}/runs`),
  );
  await page.getByRole("button", { name: "Retry" }).click();
  await retryResponse;
  await expect(unavailable).toBeVisible();
  await expect(row).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(/status=running/u);
  await expect(unavailable).toBeVisible();
  await expect(row).toHaveCount(0);
});
