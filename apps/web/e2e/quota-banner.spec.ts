import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const ok = (data: unknown) => ({ success: true, data });

const ORG_1 = "01950000-0000-7000-8000-000000000001";
const PROJ_1 = "01950000-0000-7000-8000-000000000101";
const OWNER_ID = "01950000-0000-7000-8000-000000000010";

const usage = (used: number, limit: number | null) => ({
  planTier: limit === null ? "ENTERPRISE" : "FREE",
  runs: { used, limit, periodStart: "2026-12-01T00:00:00.000Z", resetsAt: "2027-01-01T00:00:00.000Z" },
  members: { used: 1, limit: 3 },
  projects: { used: 1, limit: 2 },
  retentionDays: 7,
});

async function mockWorkspace(page: Page, usageResponse: { status: number; json: unknown }): Promise<void> {
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      json: ok({
        user: {
          id: OWNER_ID,
          email: "owner@example.com",
          name: "Olive Owner",
          emailVerifiedAt: "2026-10-01T00:00:00.000Z",
          createdAt: "2026-10-01T00:00:00.000Z",
        },
      }),
    }),
  );
  await page.route("**/api/v1/orgs", (route) =>
    route.fulfill({
      json: ok([
        {
          id: ORG_1,
          name: "Acme QA",
          slug: "acme-qa",
          planTier: "FREE",
          role: "OWNER",
          createdAt: "2026-10-01T00:00:00.000Z",
        },
      ]),
    }),
  );
  await page.route(`**/api/v1/orgs/${ORG_1}/projects`, (route) =>
    route.fulfill({
      json: ok([
        {
          id: PROJ_1,
          orgId: ORG_1,
          name: "Checkout Web",
          slug: "checkout-web",
          description: null,
          defaultBranch: "main",
          slaDays: 14,
          retentionDays: 7,
          flakyWindow: 10,
          flakyThreshold: 3,
          trackedBranches: ["main"],
          role: "OWNER",
          createdAt: "2026-10-01T00:00:00.000Z",
          updatedAt: "2026-10-01T00:00:00.000Z",
        },
      ]),
    }),
  );
  await page.route(`**/api/v1/orgs/${ORG_1}/members`, (route) =>
    route.fulfill({
      json: ok([
        {
          userId: OWNER_ID,
          name: "Olive Owner",
          email: "owner@example.com",
          role: "OWNER",
          joinedAt: "2026-10-01T00:00:00.000Z",
        },
      ]),
    }),
  );
  await page.route(`**/api/v1/orgs/${ORG_1}/invitations`, (route) => route.fulfill({ json: ok([]) }));
  await page.route(`**/api/v1/orgs/${ORG_1}/usage`, (route) => route.fulfill(usageResponse));
}

const membersHeading = (page: Page) => page.getByRole("heading", { name: "Members & invitations", level: 1 });

test("[SC-PLAN-003] the over-quota banner says new runs are refused until the UTC reset day", async ({ page }) => {
  await mockWorkspace(page, { status: 200, json: ok(usage(500, 500)) });
  await page.goto("/settings/members");
  const banner = page.getByRole("status").filter({ hasText: "test runs for this month" });
  await expect(banner).toHaveText(
    "This organization has used all 500 test runs for this month. New runs are refused until January 1 (UTC).",
  );
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test("[SC-PLAN-003] the banner warns from 80% of the quota", async ({ page }) => {
  await mockWorkspace(page, { status: 200, json: ok(usage(450, 500)) });
  await page.goto("/settings/members");
  await expect(page.getByRole("status").filter({ hasText: "test runs this month" })).toHaveText(
    "This organization has used 450 of 500 test runs this month. The count resets on January 1 (UTC).",
  );
});

test("[SC-PLAN-003] no banner under the warning share or when usage cannot be read", async ({ page }) => {
  await mockWorkspace(page, { status: 200, json: ok(usage(10, 500)) });
  await page.goto("/settings/members");
  await expect(membersHeading(page)).toBeVisible();
  await expect(page.getByText(/test runs/)).toHaveCount(0);

  await page.unroute(`**/api/v1/orgs/${ORG_1}/usage`);
  await page.route(`**/api/v1/orgs/${ORG_1}/usage`, (route) =>
    route.fulfill({ status: 500, json: { success: false, error: { code: "INTERNAL", message: "Usage down" } } }),
  );
  await page.reload();
  await expect(membersHeading(page)).toBeVisible();
  await expect(page.getByText(/test runs/)).toHaveCount(0);
  await expect(page.getByText("Usage down")).toHaveCount(0);
});
