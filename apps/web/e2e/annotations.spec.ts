import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const projectId = "01950000-0000-7000-8000-000000000102";
const caseId = "01950000-0000-7000-8000-000000000201";
const teammateId = "01950000-0000-7000-8000-000000000301";
const oldId = "01950000-0000-7000-8000-000000000401";
const nextId = "01950000-0000-7000-8000-000000000402";
const addedId = "01950000-0000-7000-8000-000000000403";
const createdAt = "2026-12-12T00:00:00.000Z";
const path = `/o/example/p/api/tests/${caseId}`;
const endpoint = `/api/v1/projects/${projectId}/test-cases/${caseId}`;
const annotations = endpoint + "/annotations";
const ok = (data: unknown) => ({ success: true, data });
const item = (id: string, body: string, authoredByRequester = false) => ({
  id,
  projectId,
  testCaseId: caseId,
  body,
  authorName: "Asha",
  authoredByRequester,
  createdAt,
  editedAt: null,
});
const pageOf = (data: unknown[], cursor: string | null = null) => ({ ...ok(data), meta: { limit: 20, cursor } });
const fail = (code: string) => ({ success: false, error: { code, message: "Request failed" } });

async function mockCase(page: Page, role: "MEMBER" | "VIEWER") {
  await page.route("**/api/v1/orgs", (route) =>
    route.fulfill({ json: ok([{ id: orgId, name: "Workspace", slug: "example", planTier: "FREE", role, createdAt }]) }),
  );
  await page.route(`**/api/v1/orgs/${orgId}/projects`, (route) =>
    route.fulfill({
      json: ok([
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
          role,
          createdAt,
          updatedAt: createdAt,
        },
      ]),
    }),
  );
  await page.route(
    (url) => url.pathname === endpoint,
    (route) =>
      route.fulfill({
        json: ok({
          id: caseId,
          projectId,
          title: "Signs in with a passkey",
          titlePath: ["Signs in with a passkey"],
          runnerProject: null,
          suite: { name: "Login", filePath: "tests/login.spec.ts" },
          tags: [],
          labels: [],
          lastStatus: "PASSED",
          lastSeenAt: createdAt,
          flakyState: "STABLE",
          flakyScore: 0,
          lastFlakyAt: null,
          isQuarantined: false,
          latestFailure: null,
        }),
      }),
  );
  await page.route(
    (url) => url.pathname === endpoint + "/history",
    (route) => route.fulfill({ json: ok([]) }),
  );
  await page.route(`**/api/v1/orgs/${orgId}/members`, (route) =>
    route.fulfill({
      json: ok([
        {
          userId: teammateId,
          name: "Ravi",
          email: "ravi@example.test",
          role: "VIEWER",
          joinedAt: createdAt,
        },
      ]),
    }),
  );
}

test("[SC-ANN-019] Viewer reads scoped comments and pages without authoring controls; inert text in both themes", async ({
  page,
}) => {
  await mockCase(page, "VIEWER");
  const dangerous = "<script>literal</script> [link](javascript:example())";
  await page.route(
    (url) => url.pathname === annotations,
    (route) => {
      const cursor = new URL(route.request().url()).searchParams.get("cursor");
      return route.fulfill({
        json: cursor === oldId ? pageOf([item(nextId, "Earlier note")]) : pageOf([item(oldId, dangerous)], oldId),
      });
    },
  );
  await page.goto(path);
  await page.getByRole("button", { name: "Show comments" }).press("Enter");
  const feed = page.getByRole("region", { name: "Comments" });
  await expect(feed.getByText(dangerous, { exact: true })).toBeVisible();
  await expect(feed.locator("script, a[href^='javascript:']")).toHaveCount(0);
  await expect(feed.getByRole("button", { name: "Post comment" })).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await feed.getByRole("button", { name: "Next page" }).press("Enter");
  await expect(feed.getByText("Earlier note", { exact: true })).toBeVisible();
  await feed.getByRole("button", { name: "Previous page" }).press("Enter");
  await expect(feed.getByText(dangerous, { exact: true })).toBeVisible();
});

test("[SC-ANN-020] Member sees optimistic comment, failed write rolls back and an explicit teammate mention can be saved", async ({
  page,
}) => {
  await mockCase(page, "MEMBER");
  let writes = 0;
  let saved = false;
  const body = "Please review this **failure**";
  let respondFirst: () => void = () => undefined;
  const first = new Promise<void>((resolve) => {
    respondFirst = resolve;
  });
  const received: unknown[] = [];
  await page.route(
    (url) => url.pathname === annotations,
    async (route) => {
      if (route.request().method() === "POST") {
        writes++;
        received.push(route.request().postDataJSON());
        if (writes === 1) {
          await first;
          return route.fulfill({ status: 503, json: fail("SERVICE_UNAVAILABLE") });
        }
        saved = true;
        return route.fulfill({ status: 201, json: ok(item(addedId, body, true)) });
      }
      return route.fulfill({ json: pageOf(saved ? [item(addedId, body, true)] : []) });
    },
  );
  await page.goto(path);
  await page.getByRole("button", { name: "Show comments" }).click();
  const feed = page.getByRole("region", { name: "Comments" });
  await expect(feed.getByText("No comments yet.")).toBeVisible();
  await feed.getByRole("textbox", { name: "Comment", exact: true }).fill(body);
  await feed.getByRole("button", { name: "Mention teammates" }).click();
  await feed.getByRole("checkbox", { name: /Ravi/ }).check();
  await feed.getByRole("button", { name: "Post comment" }).press("Enter");
  await expect(feed.getByLabel("Pending comment")).toContainText("Please review this failure");
  respondFirst();
  await expect(feed.getByLabel("Pending comment")).toHaveCount(0);
  await expect(feed.getByRole("alert")).toContainText("Your draft is still here");
  await expect(feed.getByRole("textbox", { name: "Comment", exact: true })).toHaveValue(body);
  expect(writes).toBe(1);
  await feed.getByRole("button", { name: "Post comment" }).click();
  await expect(feed.getByRole("listitem").filter({ hasText: "Please review this failure" })).toHaveCount(1);
  await expect(feed.getByRole("textbox", { name: "Comment", exact: true })).toHaveValue("");
  expect(received).toEqual([
    { body, mentionUserIds: [teammateId] },
    { body, mentionUserIds: [teammateId] },
  ]);
});

test("[SC-ANN-021] initial denied annotation access hides the case and composer", async ({ page }) => {
  await mockCase(page, "MEMBER");
  await page.route(
    (url) => url.pathname === annotations,
    (route) => route.fulfill({ status: 403, json: fail("FORBIDDEN") }),
  );
  await page.goto(path);
  await page.getByRole("button", { name: "Show comments" }).click();
  await expect(page.getByRole("heading", { name: "Test case unavailable" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Post comment" })).toHaveCount(0);
});
