import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const ok = (data: unknown) => ({ success: true, data });

const ORG_1 = "01950000-0000-7000-8000-000000000001";
const PROJ_1 = "01950000-0000-7000-8000-000000000101";
const OWNER_ID = "01950000-0000-7000-8000-000000000010";

const usage = {
  planTier: "FREE",
  runs: { used: 1, limit: 500, periodStart: "2026-12-01T00:00:00.000Z", resetsAt: "2027-01-01T00:00:00.000Z" },
  members: { used: 1, limit: 3 },
  projects: { used: 1, limit: 2 },
  retentionDays: 7,
};

async function mockWorkspace(page: Page): Promise<void> {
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
  await page.route(`**/api/v1/orgs/${ORG_1}/usage`, (route) => route.fulfill({ json: ok(usage) }));
}

const waking = (page: Page) => page.getByRole("status").filter({ hasText: "Waking up the server" });

test("[SC-DASH-006] shows a waking-up state while the API starts, then the page, never an error", async ({ page }) => {
  await mockWorkspace(page);
  let sleeping = 2;
  await page.route("**/api/v1/orgs", async (route) => {
    if (sleeping > 0) {
      sleeping--;
      // What a gateway in front of a sleeping free-tier API answers: a page, not an API error.
      return route.fulfill({ status: 503, contentType: "text/html", body: "<html>Service is waking up</html>" });
    }
    return route.fallback();
  });

  await page.goto("/settings/members");
  await expect(waking(page)).toHaveText("Waking up the server… This can take up to a minute after a quiet spell.");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await expect(page.getByRole("heading", { name: "Members & invitations", level: 1 })).toBeVisible({
    timeout: 15_000,
  });
  await expect(waking(page)).toHaveCount(0);
  expect(sleeping).toBe(0);
  await expect(page.getByText("Service is waking up")).toHaveCount(0);
});

test("[SC-DASH-006] an API error is shown as before, without waiting", async ({ page }) => {
  await mockWorkspace(page);
  await page.route(`**/api/v1/orgs/${ORG_1}/usage`, (route) =>
    route.fulfill({ status: 503, json: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Down" } } }),
  );
  await page.goto("/settings/members");
  await expect(page.getByRole("heading", { name: "Members & invitations", level: 1 })).toBeVisible();
  await expect(waking(page)).toHaveCount(0);
});
