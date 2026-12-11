import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const webId = "01950000-0000-7000-8000-000000000101";
const createdAt = "2026-12-05T08:00:00.000Z";
const TYPES = [
  "quarantine.created",
  "quarantine.closed",
  "quarantine.sla_warning",
  "quarantine.sla_escalated",
  "quarantine.overdue",
  "annotation.mentioned",
];

async function mockWorkspace(page: Page, role: "VIEWER" | "ADMIN" = "VIEWER") {
  await page.route("**/api/v1/orgs", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: [{ id: orgId, name: "Example Org", slug: "example", planTier: "FREE", role, createdAt }],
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
            role,
            createdAt,
            updatedAt: createdAt,
          },
        ],
      },
    }),
  );
  await page.route("**/api/v1/notifications**", (route) =>
    route.fulfill({ json: { success: true, data: [], meta: { cursor: null, limit: 10, unreadCount: 0 } } }),
  );
}

async function expectNoAxeViolations(page: Page) {
  // Finite transitions must end before axe reads colours; spinners loop forever, so leave them out.
  await page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });
  const result = await new AxeBuilder({ page }).include("main").analyze();
  expect(result.violations).toEqual([]);
}

test("[SC-NOT-022] shows each notification type with its channels and saves only what changed", async ({ page }) => {
  await mockWorkspace(page);
  const channels = new Map(TYPES.map((type) => [type, ["IN_APP", "EMAIL"]]));
  const chosen = new Set<string>();
  const puts: unknown[] = [];
  await page.route(`**/api/v1/projects/${webId}/notification-preferences`, (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const body = request.postDataJSON() as { preferences: Array<{ eventType: string; channels: string[] }> };
      puts.push(body);
      for (const item of body.preferences) {
        channels.set(item.eventType, item.channels);
        chosen.add(item.eventType);
      }
    }
    return route.fulfill({
      json: {
        success: true,
        data: TYPES.map((eventType) => ({
          eventType,
          channels: channels.get(eventType),
          isDefault: !chosen.has(eventType),
        })),
      },
    });
  });

  await page.goto("/settings/notifications");
  await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible();
  const email = page.getByRole("checkbox", { name: "Email: SLA warning" });
  await expect(email).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "In app: Mentions" })).toBeChecked();
  const save = page.getByRole("button", { name: "Save" });
  await expect(save).toBeDisabled();
  await expect(page.getByRole("heading", { name: "Project defaults" })).toHaveCount(0);
  await expectNoAxeViolations(page);

  await email.click();
  await expect(email).not.toBeChecked();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "saved" })).toHaveText(
    "Your notification settings are saved.",
  );
  await expect(save).toBeDisabled();
  await expect(email).not.toBeChecked();
  expect(puts).toEqual([{ preferences: [{ eventType: "quarantine.sla_warning", channels: ["IN_APP"] }] }]);
});

test("[SC-NOT-022] explains a failed load and loads again on retry", async ({ page }) => {
  await mockWorkspace(page);
  let fail = true;
  await page.route(`**/api/v1/projects/${webId}/notification-preferences`, (route) =>
    fail
      ? route.fulfill({
          status: 500,
          json: { success: false, error: { code: "INTERNAL_ERROR", message: "Something went wrong." } },
        })
      : route.fulfill({
          json: {
            success: true,
            data: TYPES.map((eventType) => ({ eventType, channels: ["IN_APP"], isDefault: false })),
          },
        }),
  );

  await page.goto("/settings/notifications");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("We couldn’t load your notification settings.");
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("checkbox", { name: "Email: Mentions" })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "In app: Mentions" })).toBeChecked();
});

test("[SC-NOT-024] lets an admin change the project defaults that members without a choice follow", async ({
  page,
}) => {
  await mockWorkspace(page, "ADMIN");
  const defaults = new Map(TYPES.map((type) => [type, ["IN_APP", "EMAIL"]]));
  const puts: unknown[] = [];
  let preferenceReads = 0;
  await page.route(`**/api/v1/projects/${webId}/notification-defaults`, (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const body = request.postDataJSON() as { preferences: Array<{ eventType: string; channels: string[] }> };
      puts.push(body);
      for (const item of body.preferences) defaults.set(item.eventType, item.channels);
    }
    return route.fulfill({
      json: {
        success: true,
        data: TYPES.map((eventType) => ({ eventType, channels: defaults.get(eventType), isDefault: false })),
      },
    });
  });
  await page.route(`**/api/v1/projects/${webId}/notification-preferences`, (route) => {
    preferenceReads++;
    return route.fulfill({
      json: {
        success: true,
        data: TYPES.map((eventType) => ({ eventType, channels: defaults.get(eventType), isDefault: true })),
      },
    });
  });

  await page.goto("/settings/notifications");
  await expect(page.getByRole("heading", { name: "Project defaults" })).toBeVisible();
  const mentions = page.getByRole("checkbox", { name: "Project default, In app: Mentions" });
  await expect(mentions).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "In app: Mentions", exact: true })).toBeChecked();
  await expectNoAxeViolations(page);

  await mentions.click();
  await page.getByRole("button", { name: "Save project defaults" }).click();
  await expect(page.getByRole("status").filter({ hasText: "defaults are saved" })).toHaveText(
    "The project defaults are saved.",
  );
  expect(puts).toEqual([{ preferences: [{ eventType: "annotation.mentioned", channels: ["EMAIL"] }] }]);
  // The member's own view reloads, since types they haven't chosen follow the defaults.
  await expect(page.getByRole("checkbox", { name: "In app: Mentions", exact: true })).not.toBeChecked();
  expect(preferenceReads).toBeGreaterThan(1);
});
