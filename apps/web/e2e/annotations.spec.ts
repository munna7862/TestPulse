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

async function mockCase(page: Page, role: "MEMBER" | "VIEWER" | "ADMIN") {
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

test("[SC-ANN-022] Member edits and removes their own comment without overwriting mention metadata", async ({
  page,
}) => {
  await mockCase(page, "MEMBER");
  let own: Omit<ReturnType<typeof item>, "editedAt"> & { editedAt: string | null } = item(
    oldId,
    "My original text",
    true,
  );
  let removed = false;
  const requests: unknown[] = [];
  await page.route(
    (url) => url.pathname === annotations,
    (route) => route.fulfill({ json: pageOf([...(removed ? [] : [own]), item(nextId, "Another person's note")]) }),
  );
  await page.route(
    (url) => url.pathname === annotations + "/" + oldId,
    (route) => {
      const method = route.request().method();
      requests.push(method === "PATCH" ? route.request().postDataJSON() : method);
      if (requests.length === 1) return route.fulfill({ status: 503, json: fail("SERVICE_UNAVAILABLE") });
      if (method === "PATCH") {
        own = { ...own, body: "Updated note", editedAt: "2026-12-12T01:00:00.000Z" };
        return route.fulfill({ json: ok(own) });
      }
      removed = true;
      return route.fulfill({ status: 204 });
    },
  );
  await page.goto(path);
  await page.getByRole("button", { name: "Show comments" }).click();
  const feed = page.getByRole("region", { name: "Comments" });
  const other = feed.getByRole("listitem").filter({ hasText: "Another person's note" });
  await expect(other).toBeVisible();
  await expect(other.getByRole("button")).toHaveCount(0);
  const mine = feed.getByRole("listitem").filter({ hasText: "(You)" });
  await mine.getByRole("button", { name: "Edit comment" }).click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await mine.getByRole("textbox", { name: "Edit comment" }).fill("Updated note");
  await mine.getByRole("button", { name: "Save changes" }).click();
  await expect(mine.getByRole("alert")).toContainText("Your draft is still here");
  await expect(mine.getByRole("textbox", { name: "Edit comment" })).toHaveValue("Updated note");
  await expect(mine.getByText("My original text")).toBeVisible();
  expect(requests).toEqual([{ body: "Updated note" }]);
  await mine.getByRole("button", { name: "Save changes" }).click();
  await expect(mine.getByText("Updated note")).toBeVisible();
  await expect(mine.getByText("Edited")).toBeVisible();
  await mine.getByRole("button", { name: "Delete comment" }).click();
  await mine.getByRole("button", { name: "Cancel" }).press("Enter");
  expect(requests).toHaveLength(2);
  await mine.getByRole("button", { name: "Delete comment" }).click();
  await mine.getByRole("button", { name: "Confirm delete" }).click();
  await expect(mine).toHaveCount(0);
  await expect(other).toBeVisible();
  expect(requests).toEqual([{ body: "Updated note" }, { body: "Updated note" }, "DELETE"]);
});

test("[SC-ANN-023] Admin may delete another user's comment; Viewer cannot change even their own", async ({ page }) => {
  await mockCase(page, "ADMIN");
  await page.route(
    (url) => url.pathname === annotations,
    (route) => route.fulfill({ json: pageOf([item(oldId, "Other user's note"), item(nextId, "My note", true)]) }),
  );
  let deleted = false;
  await page.route(
    (url) => url.pathname === annotations + "/" + oldId,
    (route) => {
      expect(route.request().method()).toBe("DELETE");
      deleted = true;
      return route.fulfill({ status: 403, json: fail("FORBIDDEN") });
    },
  );
  await page.goto(path);
  await page.getByRole("button", { name: "Show comments" }).click();
  const other = page.getByRole("listitem").filter({ hasText: "Other user's note" });
  await expect(other.getByRole("button", { name: "Edit comment" })).toHaveCount(0);
  await other.getByRole("button", { name: "Delete comment" }).click();
  await other.getByRole("button", { name: "Confirm delete" }).click();
  await expect(page.getByRole("heading", { name: "Test case unavailable" })).toBeVisible();
  expect(deleted).toBe(true);
  await mockCase(page, "VIEWER");
  await page.reload();
  await page.getByRole("button", { name: "Show comments" }).click();
  await expect(page.getByText("My note")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit comment" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete comment" })).toHaveCount(0);
});
