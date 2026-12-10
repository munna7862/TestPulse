import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const webId = "01950000-0000-7000-8000-000000000101";
const apiId = "01950000-0000-7000-8000-000000000102";
const caseId = "01950000-0000-7000-8000-000000000201";
const otherCaseId = "01950000-0000-7000-8000-000000000202";
const suiteId = "01950000-0000-7000-8000-000000000301";
const createdAt = "2026-12-05T08:00:00.000Z";
const path = "/o/example/p/api/flaky";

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

function ranked(id: string, title: string, flakyScore: number, flakyState: "FLAKY" | "SUSPECTED") {
  return {
    id,
    title,
    flakyScore,
    flakyState,
    projectId: apiId,
    titlePath: [title],
    runnerProject: null,
    suite: { id: suiteId, name: "Login", filePath: "tests/login.spec.ts" },
    tags: [],
    labels: [],
    lastStatus: "FLAKY",
    lastSeenAt: createdAt,
    lastFlakyAt: createdAt,
    isQuarantined: false,
  };
}

const pageResponse = (data: ReturnType<typeof ranked>[], cursor: string | null = null) => ({
  success: true,
  data,
  meta: { cursor, limit: 25 },
});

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

test("[SC-FLK-010] opens the active project's ranked list from Test Runs", async ({ page }) => {
  await mockWorkspace(page);
  await page.route(`**/api/v1/projects/${webId}/runs**`, (route) => route.fulfill({ json: pageResponse([]) }));
  await page.route(`**/api/v1/projects/${webId}/flaky-tests`, (route) => route.fulfill({ json: pageResponse([]) }));
  await page.goto("/runs");
  await page.getByRole("link", { name: "View flaky tests" }).click();
  await expect(page).toHaveURL(/\/o\/example\/p\/web\/flaky$/u);
  await expect(page.getByText("No flaky tests detected.")).toBeVisible();
});

test("[SC-FLK-010] shows scoped ranking, keyboard pagination and accessible history links", async ({ page }) => {
  await mockWorkspace(page);
  const requests: string[] = [];
  await page.route("**/api/v1/projects/*/flaky-tests**", (route) => {
    const url = new URL(route.request().url());
    requests.push(url.pathname);
    const cursor = url.searchParams.get("cursor");
    return route.fulfill({
      json:
        cursor === "next-page"
          ? pageResponse([ranked(otherCaseId, "Handles timeout", 34, "SUSPECTED")])
          : pageResponse([ranked(caseId, "Retries sign in", 91, "FLAKY")], "next-page"),
    });
  });
  await page.goto(path);
  await expect(page.getByText("Example Org / Service API")).toBeVisible();
  await expect(page.getByText("Confirmed flaky")).toBeVisible();
  await expect(page.getByText("91/100")).toBeVisible();
  await expect(page.getByRole("link", { name: "Retries sign in" })).toHaveAttribute(
    "href",
    `/o/example/p/api/tests/${caseId}`,
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Next page" }).press("Enter");
  await expect(page.getByText("Suspected flaky")).toBeVisible();
  await expect(page.getByRole("link", { name: "Retries sign in" })).toHaveCount(0);
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(page.getByRole("link", { name: "Retries sign in" })).toBeVisible();
  expect(requests).toEqual(Array(3).fill(`/api/v1/projects/${apiId}/flaky-tests`));
});

test("[SC-FLK-010] retries transient errors and clears rows and navigation on access loss", async ({ page }) => {
  await mockWorkspace(page);
  let calls = 0;
  let release: () => void = () => undefined;
  const waitForDenial = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/v1/projects/${apiId}/flaky-tests**`, async (route) => {
    calls += 1;
    if (calls === 1) {
      await route.fulfill({
        status: 500,
        json: { success: false, error: { code: "INTERNAL", message: "unavailable" } },
      });
    } else if (calls === 2) {
      await route.fulfill({ json: pageResponse([ranked(caseId, "Retries sign in", 91, "FLAKY")], "next-page") });
    } else {
      await waitForDenial;
      await route.fulfill({ status: 403, json: { success: false, error: { code: "FORBIDDEN", message: "denied" } } });
    }
  });
  await page.goto(path);
  await expect(page.getByText("Couldn’t load flaky tests.")).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("link", { name: "Retries sign in" })).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  try {
    await expect(page.getByText("Loading flaky tests…")).toBeVisible();
    await expect(page.getByRole("link", { name: "Retries sign in" })).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByText("This project is unavailable or you no longer have access.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Previous page" })).toHaveCount(0);
});
