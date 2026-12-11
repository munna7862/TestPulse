import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const webId = "01950000-0000-7000-8000-000000000101";
const apiId = "01950000-0000-7000-8000-000000000102";
const createdAt = "2026-12-05T08:00:00.000Z";
const firstId = "01950000-0000-7000-8000-000000000501";
const secondId = "01950000-0000-7000-8000-000000000502";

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

function notification(id: string, title: string, linkPath: string, readAt: string | null) {
  return {
    id,
    orgId,
    projectId: apiId,
    type: "quarantine.sla_escalated",
    title,
    body: `“Retries sign in” in Service API: ${title.toLowerCase()}.`,
    linkPath,
    readAt,
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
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
      json: { success: true, data: [project(webId, "web", "Web App"), project(apiId, "api", "Service API")] },
    }),
  );
  await page.route("**/api/v1/projects/*/flaky-tests**", (route) =>
    route.fulfill({ json: { success: true, data: [], meta: { cursor: null, limit: 25 } } }),
  );
}

async function settle(page: Page) {
  // Menu open and theme colour transitions must finish before axe reads colours.
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
}

async function expectNoAxeViolations(page: Page) {
  await settle(page);
  const light = await new AxeBuilder({ page }).include('[role="menu"]').analyze();
  expect(light.violations).toEqual([]);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await settle(page);
  const dark = await new AxeBuilder({ page }).include('[role="menu"]').analyze();
  expect(dark.violations).toEqual([]);
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await settle(page);
}

test("[SC-NOT-013] shows unread notifications, marks them read and follows the link", async ({ page }) => {
  await mockWorkspace(page);
  const read = new Set<string>();
  const posts: Array<{ url: string; body: unknown }> = [];
  await page.route("**/api/v1/notifications**", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "POST") {
      const body = request.postDataJSON() as { ids?: string[] };
      posts.push({ url: url.pathname, body });
      const ids = url.pathname.endsWith("/read-all") ? [firstId, secondId] : (body.ids ?? []);
      const updated = ids.filter((id) => !read.has(id)).length;
      ids.forEach((id) => read.add(id));
      return route.fulfill({ json: { success: true, data: { updated } } });
    }
    const data = [
      notification(firstId, "Quarantine SLA reached", "/o/example/p/web/flaky", read.has(firstId) ? createdAt : null),
      notification(secondId, "Quarantine overdue", "/o/example/p/api/flaky", read.has(secondId) ? createdAt : null),
    ];
    return route.fulfill({
      json: {
        success: true,
        data,
        meta: { cursor: null, limit: 10, unreadCount: data.filter((n) => n.readAt === null).length },
      },
    });
  });

  await page.goto("/o/example/p/api/flaky");
  const bell = page.getByRole("button", { name: "Notifications, 2 unread" });
  await expect(bell).toBeVisible();
  await bell.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /Quarantine SLA reached/u })).toBeVisible();
  await expect(menu.getByText("5 min ago").first()).toBeVisible();
  await expectNoAxeViolations(page);

  await menu.getByRole("menuitem", { name: /Quarantine SLA reached/u }).click();
  await expect(page).toHaveURL(/\/o\/example\/p\/web\/flaky$/u);
  await expect(page.getByRole("button", { name: "Notifications, 1 unread" })).toBeVisible();
  expect(posts[0]).toEqual({ url: "/api/v1/notifications/read", body: { ids: [firstId] } });

  await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
  const markAll = page.getByRole("menuitem", { name: "Mark all read" });
  await markAll.click();
  // The menu stays open so the rows visibly turn read; the open menu hides the page, including the bell, from
  // assistive technology, so close it before looking at the bell's label.
  await expect(markAll).toBeDisabled();
  await expect(page.getByRole("menu").getByText("Unread:")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
  expect(posts.at(-1)).toEqual({ url: "/api/v1/notifications/read-all", body: {} });
});

test("[SC-NOT-013] shows an empty bell and recovers from a failed load", async ({ page }) => {
  await mockWorkspace(page);
  let fail = true;
  await page.route("**/api/v1/notifications**", (route) =>
    fail
      ? route.fulfill({
          status: 500,
          json: { success: false, error: { code: "INTERNAL", message: "Unexpected error." } },
        })
      : route.fulfill({ json: { success: true, data: [], meta: { cursor: null, limit: 10, unreadCount: 0 } } }),
  );
  await page.goto("/o/example/p/api/flaky");
  await page.getByRole("button", { name: "Notifications", exact: true }).click();
  await expect(page.getByText("Couldn’t load notifications.")).toBeVisible();
  fail = false;
  await page.getByRole("menuitem", { name: "Retry notifications" }).click();
  await expect(page.getByText("You’re all caught up.")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Mark all read" })).toBeDisabled();
  await expectNoAxeViolations(page);
});

test("[SC-NOT-003] updates the bell as soon as the page's live connection hears of a new notification", async ({
  page,
}) => {
  await mockWorkspace(page);
  await page.route("**/api/v1/realtime/ticket", (route) =>
    route.fulfill({ json: { ticket: "a".repeat(43), expiresAt: "2030-01-01T00:00:00.000Z" } }),
  );
  let send: ((type: string, body: unknown) => void) | undefined;
  await page.routeWebSocket(/\/socket\.io\/?\?/, (ws) => {
    ws.onMessage((message) => {
      if (typeof message !== "string") return;
      if (message.startsWith("40")) ws.send('40{"sid":"bell"}');
      const packet = /^42(\d+)(\[.*\])$/.exec(message);
      if (!packet?.[2]) return;
      ws.send(`43${packet[1]}[{"ok":true}]`);
      send = (type, body) => ws.send(`42${JSON.stringify([type, body])}`);
    });
    ws.send('0{"sid":"engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
  });
  let rows = [notification(firstId, "Quarantine SLA reached", "/o/example/p/web/flaky", null)];
  await page.route("**/api/v1/notifications**", (route) =>
    route.fulfill({
      json: { success: true, data: rows, meta: { cursor: null, limit: 10, unreadCount: rows.length } },
    }),
  );

  await page.goto("/o/example/p/api/flaky");
  await expect(page.getByRole("button", { name: "Notifications, 1 unread" })).toBeVisible();
  await expect.poll(() => send !== undefined).toBe(true);

  rows = [notification(secondId, "Asha mentioned you", "/o/example/p/api/flaky", null), ...rows];
  send?.("notification:new", {
    eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
    type: "notification:new",
    version: 1,
    occurredAt: createdAt,
    orgId,
    payload: {
      notificationId: secondId,
      type: "annotation.mentioned",
      title: "Asha mentioned you",
      linkPath: "/o/example/p/api/flaky",
    },
  });
  await expect(page.getByRole("button", { name: "Notifications, 2 unread" })).toBeVisible({ timeout: 5_000 });
});
