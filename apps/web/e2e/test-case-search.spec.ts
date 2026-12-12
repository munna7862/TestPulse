import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const projectId = "01950000-0000-7000-8000-000000000102";
const suiteId = "01950000-0000-7000-8000-000000000301";
const createdAt = "2026-12-05T08:00:00.000Z";
const caseId = (n: number) => `01950000-0000-7000-8000-${String(200 + n).padStart(12, "0")}`;

function testCase(n: number, title: string, overrides: Record<string, unknown> = {}) {
  return {
    id: caseId(n),
    projectId,
    title,
    titlePath: [title],
    runnerProject: "chromium",
    suite: { id: suiteId, name: "Login", filePath: "tests/login.spec.ts" },
    tags: [],
    labels: [],
    lastStatus: "PASSED",
    lastSeenAt: createdAt,
    flakyState: "STABLE",
    flakyScore: 0,
    isQuarantined: false,
    ...overrides,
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
      json: {
        success: true,
        data: [
          {
            id: projectId,
            orgId,
            slug: "api",
            name: "Service API",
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

test("[SC-QRY-006] filters test cases from the URL, keeps filters in the URL and pages through results", async ({
  page,
}) => {
  await mockWorkspace(page);
  const queries: string[] = [];
  await page.route(`**/api/v1/projects/${projectId}/test-cases**`, (route) => {
    const url = new URL(route.request().url());
    queries.push(url.search);
    const params = url.searchParams;
    if (params.get("q") === "login" && params.get("cursor") === "next-page") {
      return route.fulfill({
        json: { success: true, data: [testCase(3, "Login keeps the session")], meta: { cursor: null, limit: 25 } },
      });
    }
    if (params.get("q") === "login") {
      return route.fulfill({
        json: {
          success: true,
          data: [
            testCase(2, "Login with a quarantined passkey", {
              lastStatus: "FAILED",
              isQuarantined: true,
              flakyState: "FLAKY",
              flakyScore: 80,
              labels: ["team:auth"],
            }),
          ],
          meta: { cursor: "next-page", limit: 25 },
        },
      });
    }
    return route.fulfill({
      json: {
        success: true,
        data: [testCase(1, "Checkout fails", { lastStatus: "FAILED" })],
        meta: { cursor: null, limit: 25 },
      },
    });
  });

  await page.goto("/o/example/p/api/tests?status=failed");
  await expect(page.getByRole("heading", { name: "Test cases" })).toBeVisible();
  await expect(page.getByLabel("Latest result")).toHaveValue("failed");
  await expect(page.getByRole("link", { name: "Checkout fails" })).toHaveAttribute(
    "href",
    `/o/example/p/api/tests/${caseId(1)}`,
  );
  expect(queries[0]).toBe("?status=FAILED");

  await page.getByLabel("Title contains").fill("login");
  await page.getByLabel("Quarantine").selectOption("true");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/\/tests\?q=login&status=failed&quarantined=true$/u);
  const row = page.getByRole("listitem").filter({ hasText: "Login with a quarantined passkey" });
  await expect(row.getByText("Confirmed flaky")).toBeVisible();
  await expect(row.getByText("Labels: team:auth")).toBeVisible();
  expect(queries.at(-1)).toBe("?q=login&status=FAILED&quarantined=true");

  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByRole("link", { name: "Login keeps the session" })).toBeVisible();
  await expect(page.getByText("Page 2")).toBeVisible();
  expect(queries.at(-1)).toBe("?q=login&status=FAILED&quarantined=true&cursor=next-page");

  const scan = await new AxeBuilder({ page }).include("main").analyze();
  expect(scan.violations).toEqual([]);

  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page).toHaveURL(/\/tests$/u);
  await expect(page.getByLabel("Title contains")).toHaveValue("");
});

test("[SC-QRY-006] says when no test case matches the filters", async ({ page }) => {
  await mockWorkspace(page);
  await page.route(`**/api/v1/projects/${projectId}/test-cases**`, (route) =>
    route.fulfill({ json: { success: true, data: [], meta: { cursor: null, limit: 25 } } }),
  );
  await page.goto("/o/example/p/api/tests?label=missing");
  await expect(page.getByText("No test cases match these filters.")).toBeVisible();
});

test("[SC-SEC-008] shows hostile titles, suites and labels in test case search as inert text", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await mockWorkspace(page);
  const hostileTitle = '<img src="x" onerror="window.__hostile = 1"> javascript:alert(1)';
  const hostileSuite = {
    id: suiteId,
    name: "<script>window.__hostile = 2</script>",
    filePath: "tests/<svg onload=alert(3)>.ts",
  };
  const hostileLabel = '<b onclick="window.__hostile = 4">team</b>';
  await page.route(`**/api/v1/projects/${projectId}/test-cases**`, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: [testCase(1, hostileTitle, { suite: hostileSuite, labels: [hostileLabel] })],
        meta: { cursor: null, limit: 25 },
      },
    }),
  );
  await page.goto("/o/example/p/api/tests");
  await expect(page.getByRole("link", { name: hostileTitle })).toHaveAttribute(
    "href",
    `/o/example/p/api/tests/${caseId(1)}`,
  );
  await expect(
    page.getByText(`${hostileSuite.name} · ${hostileSuite.filePath} · chromium`, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(`Labels: ${hostileLabel}`, { exact: true })).toBeVisible();

  await expect(page.locator('img[src="x"], svg[onload], b[onclick]')).toHaveCount(0);
  await expect(page.locator('a[href^="javascript:" i]')).toHaveCount(0);
  const rendered = await page.evaluate(() => ({
    hostile: (window as unknown as { __hostile?: number }).__hostile,
    injectedScripts: [...document.scripts].filter((script) => script.textContent.includes("__hostile")).length,
  }));
  expect(rendered).toEqual({ hostile: undefined, injectedScripts: 0 });
  expect(dialogs).toEqual([]);
});
