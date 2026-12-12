import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const projectId = "01950000-0000-7000-8000-000000000102";
const caseId = "01950000-0000-7000-8000-000000000221";
const recordId = "01950000-0000-7000-8000-000000000225";
const actorId = "01950000-0000-7000-8000-000000000004";
const commentId = "01950000-0000-7000-8000-000000000401";
const oldId = "01950000-0000-7000-8000-000000000402";
const at = "2026-12-05T08:00:00.000Z";
const later = "2026-12-11T08:00:00.000Z";
const path = `/o/example/p/service/quarantines/${recordId}`;
const history = `/api/v1/projects/${projectId}/quarantines/${recordId}`;
const annotations = `/api/v1/projects/${projectId}/test-cases/${caseId}/annotations`;
const ok = (data: unknown) => ({ success: true, data });
const pageOf = (data: unknown[], cursor: string | null = null) => ({ ...ok(data), meta: { cursor, limit: 20 } });
const failure = (code: string) => ({ success: false, error: { code, message: "Request failed." } });
const comment = (id: string, body: string) => ({
  id,
  projectId,
  testCaseId: caseId,
  body,
  authorName: "Asha",
  authoredByRequester: false,
  createdAt: later,
  editedAt: null,
});
const record = {
  id: recordId,
  projectId,
  testCaseId: caseId,
  status: "RESOLVED",
  reason: "Archived checkout reason",
  assigneeId: null,
  createdById: actorId,
  slaDueAt: at,
  createdAt: at,
  updatedAt: at,
  closedAt: at,
  closingNote: "Fixed the race.",
  warnedAt: null,
  escalatedAt: null,
  overdueFlaggedAt: null,
  transitions: [
    {
      id: "01950000-0000-7000-8000-000000000226",
      fromStatus: "INVESTIGATING",
      toStatus: "RESOLVED",
      actorUserId: actorId,
      note: "Record-specific resolution",
      createdAt: at,
    },
  ],
};

async function mockHistory(page: Page, role: "VIEWER" | "MEMBER" = "VIEWER") {
  await page.route("**/api/v1/orgs", (route) =>
    route.fulfill({
      json: ok([{ id: orgId, name: "Example", slug: "example", planTier: "FREE", role, createdAt: at }]),
    }),
  );
  await page.route(`**/api/v1/orgs/${orgId}/projects`, (route) =>
    route.fulfill({
      json: ok([
        {
          id: projectId,
          orgId,
          name: "Service",
          slug: "service",
          description: null,
          defaultBranch: "main",
          slaDays: 14,
          retentionDays: 30,
          flakyWindow: 10,
          flakyThreshold: 3,
          trackedBranches: ["main"],
          role,
          createdAt: at,
          updatedAt: at,
        },
      ]),
    }),
  );
  await page.route(
    (url) => url.pathname === history,
    (route) => route.fulfill({ json: { ...ok(record), meta: { cursor: null, limit: 20 } } }),
  );
}

test("[SC-QUA-007] archived record activity shows exact transitions and case-wide paged comments", async ({ page }) => {
  await mockHistory(page, "MEMBER");
  const requested: Array<string | null> = [];
  const hostile = "<script>literal</script> [unsafe](javascript:example())";
  await page.route(
    (url) => url.pathname === annotations,
    (route) => {
      expect(route.request().method()).toBe("GET");
      const cursor = new URL(route.request().url()).searchParams.get("cursor");
      requested.push(cursor);
      return route.fulfill({
        json: cursor ? pageOf([comment(oldId, "Earlier case note")]) : pageOf([comment(commentId, hostile)], commentId),
      });
    },
  );
  await page.goto(path);
  const activity = page.getByRole("region", { name: "Quarantine activity" });
  await expect(activity.getByText("Record-specific resolution")).toBeVisible();
  expect(requested).toEqual([]);
  await activity.getByRole("button", { name: "Show test case comments" }).press("Enter");
  const feed = activity.getByRole("region", { name: "Comments" });
  await expect(feed.getByText("These comments belong to the test case, not this quarantine record.")).toBeVisible();
  await expect(feed.getByText(hostile, { exact: true })).toBeVisible();
  await expect(feed.locator("script, a[href^='javascript:']")).toHaveCount(0);
  await expect(activity.getByText("Record-specific resolution")).toBeVisible();
  await expect(feed.getByRole("button", { name: "Post comment" })).toHaveCount(0);
  await expect(feed.getByRole("button", { name: "Edit comment" })).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await feed.getByRole("button", { name: "Next page" }).press("Enter");
  await expect(feed.getByText("Earlier case note")).toBeVisible();
  await expect(activity.getByText("Record-specific resolution")).toBeVisible();
  await feed.getByRole("button", { name: "Previous page" }).click();
  await expect(feed.getByText(hostile, { exact: true })).toBeVisible();
  expect(requested).toEqual([null, commentId, null]);
});

test("[SC-QUA-077] rejects mismatched comments and retries or returns to the latest page", async ({ page }) => {
  await mockHistory(page);
  let reads = 0;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.pathname === annotations,
    async (route) => {
      const cursor = new URL(route.request().url()).searchParams.get("cursor");
      if (++reads === 1) {
        await gate;
        return route.fulfill({ json: pageOf([{ ...comment(commentId, "Cross-case secret"), testCaseId: orgId }]) });
      }
      if (cursor) return route.fulfill({ status: 404, json: failure("NOT_FOUND") });
      return route.fulfill({
        json: reads === 2 ? pageOf([comment(commentId, "Current case note")], commentId) : pageOf([]),
      });
    },
  );
  await page.goto(path);
  await page.getByRole("button", { name: "Show test case comments" }).click();
  const feed = page.getByRole("region", { name: "Comments" });
  try {
    await expect(feed.getByText("Loading comments…")).toBeVisible();
  } finally {
    release();
  }
  await expect(feed.getByRole("alert")).toContainText("Couldn’t load comments.");
  await expect(page.getByText("Cross-case secret")).toHaveCount(0);
  await expect(page.getByText("Record-specific resolution")).toBeVisible();
  await feed.getByRole("button", { name: "Retry comments" }).click();
  await expect(feed.getByText("Current case note")).toBeVisible();
  await feed.getByRole("button", { name: "Next page" }).click();
  await expect(feed.getByRole("alert")).toContainText("Couldn’t load comments.");
  await expect(page.getByText("Record-specific resolution")).toBeVisible();
  await feed.getByRole("button", { name: "Retry comments" }).click();
  await expect(feed.getByText("No comments yet.")).toBeVisible();
});

for (const denial of [403, 404]) {
  test(`[SC-QUA-078] loses access while paging case comments (${denial}) and hides the entire record`, async ({
    page,
  }) => {
    await mockHistory(page);
    let accessLost = false;
    await page.route(
      (url) => url.pathname === annotations,
      (route) => {
        if (new URL(route.request().url()).searchParams.has("cursor")) accessLost = true;
        return accessLost
          ? route.fulfill({ status: denial, json: failure(denial === 403 ? "FORBIDDEN" : "NOT_FOUND") })
          : route.fulfill({ json: pageOf([comment(commentId, "Authorized note")], commentId) });
      },
    );
    await page.goto(path);
    await page.getByRole("button", { name: "Show test case comments" }).click();
    const feed = page.getByRole("region", { name: "Comments" });
    await expect(feed.getByText("Authorized note")).toBeVisible();
    await feed.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText("This quarantine is unavailable or you no longer have access.")).toBeVisible();
    await expect(feed).toHaveCount(0);
    await expect(page.getByText("Archived checkout reason")).toHaveCount(0);
    await expect(page.getByText("Record-specific resolution")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "View test case" })).toHaveCount(0);
  });
}
