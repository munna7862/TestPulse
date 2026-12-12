import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const projectId = "01950000-0000-7000-8000-000000000102";
const caseId = "01950000-0000-7000-8000-000000000201";
const createdAt = "2026-12-05T08:00:00.000Z";

function project(role: "MEMBER" | "VIEWER") {
  return {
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
    role,
    createdAt,
    updatedAt: createdAt,
  };
}

async function mockCasePage(page: Page, role: "MEMBER" | "VIEWER", initialLabels: string[]) {
  let labels = initialLabels;
  const saves: unknown[] = [];
  await page.route("**/api/v1/orgs", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: [{ id: orgId, name: "Example Org", slug: "example", planTier: "FREE", role, createdAt }],
      },
    }),
  );
  await page.route(`**/api/v1/orgs/${orgId}/projects`, (route) =>
    route.fulfill({ json: { success: true, data: [project(role)] } }),
  );
  const endpoint = `**/api/v1/projects/${projectId}/test-cases/${caseId}`;
  await page.route(endpoint, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          id: caseId,
          title: "Signs in with a passkey",
          flakyScore: 0,
          flakyState: "STABLE",
          projectId,
          titlePath: ["Signs in with a passkey"],
          runnerProject: null,
          suite: { name: "Login", filePath: "tests/login.spec.ts" },
          tags: [],
          labels,
          lastStatus: "PASSED",
          lastSeenAt: createdAt,
          lastFlakyAt: null,
          isQuarantined: false,
          latestFailure: null,
        },
      },
    }),
  );
  await page.route(`${endpoint}/history`, (route) => route.fulfill({ json: { success: true, data: [] } }));
  await page.route(`${endpoint}/labels`, async (route) => {
    const body = route.request().postDataJSON() as { labels: string[] };
    saves.push(body);
    labels = body.labels;
    await route.fulfill({ json: { success: true, data: { labels } } });
  });
  await page.route(`**/api/v1/projects/${projectId}/labels**`, (route) =>
    route.fulfill({ json: { success: true, data: ["checkout", "slow", "team:auth"] } }),
  );
  return { saves };
}

test("[SC-ANN-005] a member adds and removes labels on the test case page", async ({ page }) => {
  const { saves } = await mockCasePage(page, "MEMBER", ["slow"]);
  await page.goto(`/o/example/p/api/tests/${caseId}`);
  await expect(page.getByRole("heading", { name: "Signs in with a passkey" })).toBeVisible();
  const applied = page.getByRole("list", { name: "Applied labels" });
  await expect(applied.getByRole("listitem")).toHaveText(["slow"]);

  const input = page.getByLabel("New label");
  await input.fill("team:auth");
  await page.getByRole("button", { name: "Add label" }).click();
  await expect(page.getByText("Added “team:auth”.")).toBeVisible();
  await expect(applied.getByRole("listitem")).toHaveText(["slow", "team:auth"]);
  await expect(input).toHaveValue("");

  await input.fill("slow");
  await page.getByRole("button", { name: "Add label" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "“slow” is already applied." })).toBeVisible();

  await page.getByRole("button", { name: "Remove label slow" }).click();
  await expect(page.getByText("Removed “slow”.")).toBeVisible();
  await expect(applied.getByRole("listitem")).toHaveText(["team:auth"]);
  expect(saves).toEqual([{ labels: ["slow", "team:auth"] }, { labels: ["team:auth"] }]);

  const scan = await new AxeBuilder({ page }).include("main").analyze();
  expect(scan.violations).toEqual([]);
});

test("[SC-ANN-005] a viewer sees labels without edit controls", async ({ page }) => {
  await mockCasePage(page, "VIEWER", ["slow", "checkout"]);
  await page.goto(`/o/example/p/api/tests/${caseId}`);
  await expect(page.getByText("slow, checkout", { exact: true })).toBeVisible();
  await expect(page.getByLabel("New label")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Remove label/u })).toHaveCount(0);
});
