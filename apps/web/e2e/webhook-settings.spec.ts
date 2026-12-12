import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const webId = "01950000-0000-7000-8000-000000000101";
const userId = "01950000-0000-7000-8000-000000000201";
const hookId = "01950000-0000-7000-8000-000000000301";
const createdAt = "2026-12-05T08:00:00.000Z";
const secret = `whsec_${"a".repeat(43)}`;
const hooksPath = `**/api/v1/projects/${webId}/webhooks`;

async function mockWorkspace(page: Page, role: "MEMBER" | "ADMIN") {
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

test("[SC-WH-006] lets an admin add a webhook, copy its secret once, send a test event and read the log", async ({
  page,
}) => {
  await mockWorkspace(page, "ADMIN");
  const created: unknown[] = [];
  let tests = 0;
  await page.route(hooksPath, (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { url: string; events: string[]; active: boolean };
      created.push(body);
      return route.fulfill({
        status: 201,
        json: {
          success: true,
          data: { id: hookId, projectId: webId, ...body, createdById: userId, createdAt, updatedAt: createdAt, secret },
        },
      });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });
  await page.route(`${hooksPath}/${hookId}/test`, (route) => {
    tests++;
    return route.fulfill({
      status: 202,
      json: {
        success: true,
        data: { deliveryId: "01950000-0000-7000-8000-000000000401", eventId: "01950000-0000-7000-8000-000000000402" },
      },
    });
  });
  await page.route(`${hooksPath}/${hookId}/deliveries**`, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: [
          {
            id: "01950000-0000-7000-8000-000000000401",
            eventId: "01950000-0000-7000-8000-000000000402",
            eventType: "webhook.test",
            status: "FAILED",
            attempts: 5,
            responseCode: 500,
            latencyMs: 80,
            error: "The endpoint answered 500",
            nextAttemptAt: null,
            deliveredAt: null,
            createdAt,
          },
        ],
        meta: { limit: 20, cursor: null },
      },
    }),
  );

  await page.goto("/settings/webhooks");
  await expect(page.getByRole("link", { name: "Webhooks" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "No webhooks yet" })).toBeVisible();
  await expectNoAxeViolations(page);

  await page.getByRole("button", { name: "Add webhook" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Endpoint URL").fill("http://hooks.example.com");
  await dialog.getByRole("button", { name: "Add webhook" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Enter a public URL that starts with https://.");
  await dialog.getByLabel("Endpoint URL").fill("https://hooks.example.com/testpulse");
  await dialog.getByRole("checkbox", { name: "A quarantine is overdue" }).click();
  await dialog.getByRole("checkbox", { name: "A run fails" }).click();
  await dialog.getByRole("button", { name: "Add webhook" }).click();

  await expect(page.getByRole("dialog", { name: "Copy your signing secret" })).toContainText(secret);
  expect(created).toEqual([
    { url: "https://hooks.example.com/testpulse", events: ["run.failed", "quarantine.overdue"], active: true },
  ]);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(secret)).toHaveCount(0);
  await expect(page.getByText("A run fails, A quarantine is overdue")).toBeVisible();

  await page.getByRole("button", { name: "Send a test event to https://hooks.example.com/testpulse" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Test event" })).toHaveText(
    "Test event queued. It shows in the delivery log once sent.",
  );
  expect(tests).toBe(1);
  await expect(page.getByRole("cell", { name: "Failed after 5 tries: The endpoint answered 500" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send webhook.test again" })).toBeVisible();
  await expectNoAxeViolations(page);
});

test("[SC-WH-006] shows a member that only owners and admins manage webhooks", async ({ page }) => {
  await mockWorkspace(page, "MEMBER");
  let listed = false;
  await page.route(hooksPath, (route) => {
    listed = true;
    return route.fulfill({ json: { success: true, data: [] } });
  });

  await page.goto("/settings/webhooks");
  await expect(page.getByText("Only organization owners and admins can manage webhooks.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add webhook" })).toHaveCount(0);
  expect(listed).toBe(false);
  await expectNoAxeViolations(page);
});
