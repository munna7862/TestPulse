import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const listProject = "01950000-0000-7000-8000-000000000101";
const linkedProject = "01950000-0000-7000-8000-000000000102";
const startedAt = "2026-12-05T08:00:00.000Z";
const runId = "01950000-0000-7000-8000-000000000112";
const runPath = "/o/example/p/service/runs/12";
const runsApi = "/api/v1/projects/" + linkedProject + "/runs";
const summaryApi = runsApi + "/12";
const resultsApi = runsApi + "/" + runId + "/results";
const message = "<strong>Expected checkout to succeed</strong>";
const stack = "at checkout (tests/checkout.spec.ts:12:3)";
const ansi = String.fromCharCode(27);

const ok = (data: unknown) => ({ success: true, data });
const emptyMetrics = {
  openCount: 0,
  escalatedOpenCount: 0,
  overdueOpenCount: 0,
  resolvedCount: 0,
  dismissedCount: 0,
  mttrMs: null,
  meanTimeToDismissMs: null,
  resolutionRate: null,
  resolvedWithinSlaRate: null,
};
const paged = (data: unknown[], cursor: string | null = null) => ({ ...ok(data), meta: { cursor, limit: 25 } });

function project(id: string, name: string, slug: string) {
  return {
    id,
    orgId,
    name,
    slug,
    description: null,
    defaultBranch: "main",
    slaDays: 14,
    retentionDays: 30,
    flakyWindow: 10,
    flakyThreshold: 3,
    trackedBranches: ["main"],
    role: "VIEWER",
    createdAt: startedAt,
    updatedAt: startedAt,
  };
}

const run = {
  id: runId,
  projectId: linkedProject,
  runNumber: 12,
  status: "FAILED",
  branch: "release",
  commitSha: "abcdef0",
  ciProvider: "github",
  createdAt: startedAt,
  startedAt,
  finishedAt: startedAt,
  lastActivityAt: startedAt,
  durationMs: 3000,
  expectedTestCount: 2,
  shardTotal: 1,
  shardsCompleted: 1,
  counters: { total: 2, passed: 1, failed: 1, skipped: 0, flaky: 0, quarantinedFailed: 0 },
};

function result(id: string, title: string, status: "FAILED" | "PASSED" | "FLAKY") {
  return {
    id,
    runId,
    testCaseId: "case-" + id,
    status,
    title,
    titlePath: ["Checkout", title],
    filePath: "tests/checkout.spec.ts",
    runnerProject: "chromium",
    isQuarantined: false,
    retryCount: 0,
    durationMs: 1000,
    shardIndex: 1,
    createdAt: startedAt,
  };
}

async function mockWorkspace(page: Page, linkedProjectFirst = false, role: "VIEWER" | "MEMBER" = "VIEWER") {
  const web = project(listProject, "Web", "web");
  const service = { ...project(linkedProject, "Service", "service"), role };
  await page.route("**/api/v1/orgs", (route) =>
    route.fulfill({
      json: ok([{ id: orgId, name: "Example Org", slug: "example", planTier: "FREE", role, createdAt: startedAt }]),
    }),
  );
  await page.route("**/api/v1/orgs/" + orgId + "/projects", (route) =>
    route.fulfill({
      json: ok(linkedProjectFirst ? [service, web] : [web, service]),
    }),
  );
  // Dashboard tests that don't care about the health strip still get a valid, empty answer.
  await page.route(
    (url) => url.pathname.endsWith("/quarantines/metrics"),
    (route) => route.fulfill({ json: ok(emptyMetrics) }),
  );
}

test("[SC-DASH-002] opens a run from history and loads failure text on demand", async ({ page, context }) => {
  await mockWorkspace(page, true);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const numbers: (string | null)[] = [];
  const cursors: (string | null)[] = [];
  let detailRequests = 0;
  const failed = result("failed-result", "Rejects invalid totals", "FAILED");
  const passed = result("passed-result", "Accepts valid totals", "PASSED");
  await page.route(
    (url) => url.pathname === runsApi,
    (route) => route.fulfill({ json: paged([run]) }),
  );
  await page.route(
    (url) => url.pathname === summaryApi,
    (route) => {
      numbers.push(new URL(route.request().url()).searchParams.get("runNumber"));
      return route.fulfill({ json: ok(run) });
    },
  );
  await page.route(
    (url) => url.pathname === resultsApi,
    (route) => {
      const cursor = new URL(route.request().url()).searchParams.get("cursor");
      cursors.push(cursor);
      return route.fulfill({ json: cursor === "more" ? paged([passed]) : paged([failed], "more") });
    },
  );
  await page.route(
    (url) => url.pathname === resultsApi + "/" + failed.id,
    (route) => {
      detailRequests += 1;
      return route.fulfill({
        json: ok({ ...failed, errorMessage: ansi + "[31m" + message + ansi + "[0m", stackTrace: stack }),
      });
    },
  );

  await page.goto("/runs");
  const link = page.getByRole("link", { name: "Run #12" });
  await expect(link).toHaveAttribute("href", runPath);
  await link.press("Enter");
  await expect(page).toHaveURL(new RegExp(runPath + "$"));
  await expect(page.getByRole("heading", { name: "Run #12" })).toBeVisible();
  await expect(page.getByText("2 results", { exact: true })).toBeVisible();
  expect(numbers).toContain("12");
  const failedTitle = page.getByText(failed.title, { exact: true });
  await expect(failedTitle).toBeVisible();
  const loadMore = page.getByRole("button", { name: "Load more results" });
  await loadMore.press("Enter");
  const end = page.getByRole("button", { name: "All results loaded" });
  await expect(end).toBeFocused();
  await expect(end).toBeDisabled();
  await expect(end).toBeInViewport();
  await expect(page.getByRole("status").filter({ hasText: "2 test results loaded." })).toHaveCount(1);
  await end.press("Space");
  await expect(page.getByText(passed.title, { exact: true })).toBeVisible();
  await expect(failedTitle).toBeVisible();
  expect(cursors).toContain("more");
  expect(detailRequests).toBe(0);

  await page.getByRole("button", { name: "Show error for " + failed.title }).press("Enter");
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(page.getByText(stack, { exact: true })).toBeVisible();
  await expect(page.locator("strong").filter({ hasText: "Expected checkout to succeed" })).toHaveCount(0);
  expect(detailRequests).toBe(1);
  await page.getByRole("button", { name: "Copy error details" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(message + "\n\n" + stack);

  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("[SC-SEC-008] renders hostile test titles, error messages and stack traces as inert text", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await mockWorkspace(page);
  const hostileTitle = '<img src="x" onerror="window.__hostile = 1"> javascript:alert(1)';
  const hostileMessage = "<script>window.__hostile = 2</script> Expected <b>ok</b>";
  const hostileStack = 'at <a href="javascript:alert(3)">open</a> (tests/hostile.spec.ts:1:1)';
  const failed = result("hostile-result", hostileTitle, "FAILED");
  await page.route(/\/api\/v1\/projects\/[^/]+\/runs\/12\?/, (route) => route.fulfill({ json: ok(run) }));
  await page.route(
    (url) => url.pathname === resultsApi,
    (route) => route.fulfill({ json: paged([failed]) }),
  );
  await page.route(
    (url) => url.pathname === resultsApi + "/" + failed.id,
    (route) =>
      route.fulfill({
        json: ok({
          ...failed,
          errorMessage: ansi + "[31m" + hostileMessage + ansi + "[0m",
          stackTrace: ansi + "[2m" + hostileStack + ansi + "[22m",
        }),
      }),
  );

  await page.goto(runPath);
  await expect(page.getByRole("heading", { name: "Run #12" })).toBeVisible();
  await expect(page.getByText(hostileTitle, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show error for " + hostileTitle }).click();
  await expect(page.getByText(hostileMessage, { exact: true })).toBeVisible();
  await expect(page.getByText(hostileStack, { exact: true })).toBeVisible();

  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expect(page.locator('a[href^="javascript:" i]')).toHaveCount(0);
  const rendered = await page.evaluate(() => ({
    hostile: (window as unknown as { __hostile?: number }).__hostile,
    injectedScripts: [...document.scripts].filter((script) => script.textContent.includes("__hostile")).length,
    boldOk: [...document.querySelectorAll("b")].filter((node) => node.textContent === "ok").length,
    escapes: document.body.innerText.includes(String.fromCharCode(27)),
  }));
  expect(rendered).toEqual({ hostile: undefined, injectedScripts: 0, boldOk: 0, escapes: false });
  expect(dialogs).toEqual([]);
});

test("[SC-DASH-002] resolves shared URLs independently of the default project and handles missing or empty runs", async ({
  page,
}) => {
  await mockWorkspace(page);
  const fetchedProjects: string[] = [];
  await page.route(/\/api\/v1\/projects\/[^/]+\/runs\/12\?/, (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split("/")[4] ?? "";
    fetchedProjects.push(id);
    return route.fulfill({ json: ok(run) });
  });
  await page.route(
    (url) => url.pathname === resultsApi,
    (route) => route.fulfill({ json: paged([]) }),
  );
  await page.goto(runPath);
  await expect(page.getByRole("heading", { name: "Run #12" })).toBeVisible();
  await expect(page.getByText("No test results yet", { exact: true })).toBeVisible();
  expect(fetchedProjects.length).toBeGreaterThan(0);
  expect(fetchedProjects.every((id) => id === linkedProject)).toBe(true);

  await page.goto("/o/example/p/unknown/runs/12");
  await expect(page.getByRole("heading", { name: "Run unavailable" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Run #12" })).toHaveCount(0);
});

test("[SC-RT-007] refreshes a run in place without reloading failure details and clears it on revocation", async ({
  page,
}) => {
  await mockWorkspace(page);
  await page.route("**/api/v1/realtime/ticket", (route) =>
    route.fulfill({ json: { ticket: "r".repeat(43), expiresAt: "2030-01-01T00:00:00.000Z" } }),
  );
  let send: ((type: string, body: unknown) => void) | undefined;
  const subscriptions: unknown[] = [];
  await page.routeWebSocket(/\/socket\.io\/?\?/, (ws) => {
    ws.onMessage((packet) => {
      if (typeof packet !== "string") return;
      if (packet.startsWith("40")) ws.send('40{"sid":"detail"}');
      const request = /^42(\d+)(\[.*\])$/.exec(packet);
      if (!request?.[2]) return;
      subscriptions.push(JSON.parse(request[2]) as unknown);
      ws.send(`43${request[1]}[{"ok":true}]`);
      send = (type, body) => ws.send(`42${JSON.stringify([type, body])}`);
    });
    ws.send('0{"sid":"engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
  });

  const failed = result("failed", "Fails during the run", "FAILED");
  const passed = result("passed", "First passing test", "PASSED");
  const second = result("second", "Newly reported test", "PASSED");
  const counters = { ...run.counters, total: 3, passed: 2 };
  let finished = false;
  let denied = false;
  let details = 0;
  let summaries = 0;
  const forbidden = { status: 404, json: { success: false, error: { code: "NOT_FOUND", message: "Run not found" } } };
  await page.route(
    (url) => url.pathname === summaryApi,
    (route) => {
      summaries++;
      return route.fulfill(denied ? forbidden : { json: ok(finished ? { ...run, counters } : run) });
    },
  );
  await page.route(
    (url) => url.pathname === resultsApi,
    (route) => {
      if (denied) return route.fulfill(forbidden);
      const more = new URL(route.request().url()).searchParams.has("cursor");
      return route.fulfill({ json: more ? paged(finished ? [passed, second] : [passed]) : paged([failed], "more") });
    },
  );
  await page.route(
    (url) => url.pathname === resultsApi + "/" + failed.id,
    (route) => {
      details++;
      return route.fulfill(denied ? forbidden : { json: ok({ ...failed, errorMessage: message, stackTrace: stack }) });
    },
  );

  await page.goto(runPath);
  await expect(page.getByText("2 results", { exact: true })).toBeVisible();
  await expect.poll(() => subscriptions).toEqual([["join:project", { projectId: linkedProject }]]);
  await expect.poll(() => summaries).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Load more results" }).click();
  await expect(page.getByText(passed.title, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show error for " + failed.title }).click();
  await expect(page.getByText(stack, { exact: true })).toBeVisible();

  if (!send) throw new Error("Did not join the project's room");
  finished = true;
  send("run:progress", {
    type: "run:progress",
    eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
    version: 1,
    occurredAt: startedAt,
    orgId,
    projectId: linkedProject,
    payload: { runId, counters: { ...counters, total: 99 }, results: [] },
  });
  await expect(page.getByText("3 results", { exact: true })).toBeVisible();
  await expect(page.getByText(second.title, { exact: true })).toBeVisible();
  await expect(page.getByText(stack, { exact: true })).toBeVisible();
  expect(details).toBe(1);

  denied = true;
  send("access:revoked", { projectId: linkedProject });
  await expect(page.getByRole("heading", { name: "Run unavailable" })).toBeVisible();
  await expect(page.getByText(stack, { exact: true })).toHaveCount(0);
  await expect(page.getByText(second.title, { exact: true })).toHaveCount(0);
});

const linkedCaseId = "01950000-0000-7000-8000-000000000221";
const caseApi = `/api/v1/projects/${linkedProject}/test-cases/${linkedCaseId}`;
const casePath = `/o/example/p/service/tests/${linkedCaseId}`;
const caseResult = { ...result("checkout-failure", "Checks exact totals", "FAILED"), testCaseId: linkedCaseId };
const caseInfo = {
  id: linkedCaseId,
  projectId: linkedProject,
  title: caseResult.title,
  titlePath: caseResult.titlePath,
  runnerProject: "chromium",
  suite: { name: "Checkout suite", filePath: "tests/checkout.spec.ts" },
  tags: ["@smoke"],
  labels: ["payments"],
  lastStatus: "FAILED",
  lastSeenAt: startedAt,
  flakyState: "SUSPECTED",
  flakyScore: 35,
  lastFlakyAt: null,
  isQuarantined: false,
  latestFailure: { runId, resultId: caseResult.id },
};
const caseHistory = [
  {
    id: caseResult.id,
    runId,
    runNumber: 12,
    branch: "release",
    status: "FAILED",
    retryCount: 0,
    durationMs: 1300,
    createdAt: startedAt,
  },
  {
    id: "past-case-result",
    runId: "older",
    runNumber: 9,
    branch: "main",
    status: "PASSED",
    retryCount: 0,
    durationMs: 750,
    createdAt: startedAt,
  },
];

test("[SC-DASH-005] follows a run result to scoped test history, trend, and lazy failure details", async ({
  page,
  context,
}) => {
  await mockWorkspace(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  let failureRequests = 0;
  const requestedBranches: Array<string | null> = [];
  await page.route(
    (url) => url.pathname === summaryApi,
    (route) => route.fulfill({ json: ok(run) }),
  );
  await page.route(
    (url) => url.pathname === resultsApi,
    (route) => route.fulfill({ json: paged([caseResult]) }),
  );
  await page.route(
    (url) => url.pathname === caseApi,
    (route) => route.fulfill({ json: ok(caseInfo) }),
  );
  await page.route(
    (url) => url.pathname === caseApi + "/history",
    (route) => {
      const branch = new URL(route.request().url()).searchParams.get("branch");
      requestedBranches.push(branch);
      return route.fulfill({ json: ok(branch ? caseHistory.filter((row) => row.branch === branch) : caseHistory) });
    },
  );
  await page.route(
    (url) => url.pathname === resultsApi + "/" + caseResult.id,
    (route) => {
      failureRequests += 1;
      return route.fulfill({
        json: ok({ ...caseResult, errorMessage: ansi + "[31m" + message + ansi + "[0m", stackTrace: stack }),
      });
    },
  );

  await page.goto(runPath);
  const titleLink = page.getByRole("link", { name: caseResult.title, exact: true });
  await expect(titleLink).toHaveAttribute("href", casePath);
  await titleLink.press("Enter");
  await expect(page.getByRole("heading", { name: caseResult.title })).toBeVisible();
  const breadcrumb = page.getByRole("navigation", { name: "Test case breadcrumb" });
  await expect(breadcrumb).toContainText("Service");
  await expect(breadcrumb).toContainText("Checkout suite");
  await expect(page.getByText("@smoke", { exact: true })).toBeVisible();
  await expect(page.getByText("Suspected flaky", { exact: false })).toBeVisible();
  const history = page.getByRole("region", { name: "Execution history" });
  await expect(history.getByRole("link", { name: "Run #12" })).toHaveAttribute("href", runPath);
  await expect(history.getByRole("link", { name: "Run #9" })).toBeVisible();
  await expect(history.getByRole("img", { name: /Duration trend/ })).toBeVisible();
  await expect(history.getByRole("link", { name: "Open most recent execution" })).toHaveAttribute("href", runPath);
  expect(failureRequests).toBe(0);
  await page.getByRole("button", { name: "Copy file path" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(caseInfo.suite.filePath);
  await page.getByRole("button", { name: "Show latest failure" }).press("Enter");
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(page.getByText(stack, { exact: true })).toBeVisible();
  expect(failureRequests).toBe(1);

  await history.getByLabel("Branch").fill("main");
  await history.getByRole("button", { name: "Filter history" }).click();
  await expect(history.getByRole("link", { name: "Run #12" })).toHaveCount(0);
  await expect(history.getByRole("link", { name: "Run #9" })).toBeVisible();
  await history.getByLabel("Branch").fill("unreported");
  await history.getByRole("button", { name: "Filter history" }).click();
  await expect(history.getByText("No executions match this branch.")).toBeVisible();
  await history.getByRole("button", { name: "Clear branch filter" }).click();
  await expect(history.getByRole("link", { name: "Run #12" })).toBeVisible();
  expect(requestedBranches).toEqual([null, "main", "unreported", null]);

  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await history.getByRole("link", { name: "Run #12" }).click();
  await expect(page.getByRole("heading", { name: "Run #12" })).toBeVisible();
});

test("[SC-SEC-008] renders hostile test case titles, suites, tags and latest failure as inert text", async ({
  page,
}) => {
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await mockWorkspace(page);
  const hostileTitle = '<img src="x" onerror="window.__hostile = 1"> javascript:alert(1)';
  const hostileSuite = "<script>window.__hostile = 2</script>";
  const hostileTag = '@<b onclick="window.__hostile = 3">tag</b>';
  const hostileMessage = 'Expected <a href="javascript:alert(4)">total</a>';
  const hostileResult = { ...caseResult, title: hostileTitle, titlePath: ["Checkout", hostileTitle] };
  await page.route(
    (url) => url.pathname === caseApi,
    (route) =>
      route.fulfill({
        json: ok({
          ...caseInfo,
          title: hostileTitle,
          titlePath: hostileResult.titlePath,
          suite: { name: hostileSuite, filePath: "tests/<svg onload=alert(5)>.spec.ts" },
          tags: [hostileTag],
        }),
      }),
  );
  await page.route(
    (url) => url.pathname === caseApi + "/history",
    (route) => route.fulfill({ json: ok(caseHistory) }),
  );
  await page.route(
    (url) => url.pathname === resultsApi + "/" + caseResult.id,
    (route) =>
      route.fulfill({
        json: ok({ ...hostileResult, errorMessage: ansi + "[31m" + hostileMessage + ansi + "[0m", stackTrace: stack }),
      }),
  );

  await page.goto(casePath);
  await expect(page.getByRole("heading", { name: hostileTitle })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Test case breadcrumb" })).toContainText(hostileSuite);
  await expect(page.getByText(hostileTag, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show latest failure" }).press("Enter");
  await expect(page.getByText(hostileMessage, { exact: true })).toBeVisible();

  await expect(page.locator('img[src="x"], svg[onload], b[onclick]')).toHaveCount(0);
  await expect(page.locator('a[href^="javascript:" i]')).toHaveCount(0);
  const rendered = await page.evaluate(() => ({
    hostile: (window as unknown as { __hostile?: number }).__hostile,
    injectedScripts: [...document.scripts].filter((script) => script.textContent.includes("__hostile")).length,
    escapes: document.body.innerText.includes(String.fromCharCode(27)),
  }));
  expect(rendered).toEqual({ hostile: undefined, injectedScripts: 0, escapes: false });
  expect(dialogs).toEqual([]);
});

test("[SC-DASH-005] retries history, preserves an empty case and hides protected content when access is denied", async ({
  page,
}) => {
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === caseApi,
    (route) => route.fulfill({ json: ok({ ...caseInfo, latestFailure: null }) }),
  );
  let calls = 0;
  await page.route(
    (url) => url.pathname === caseApi + "/history",
    (route) => {
      calls++;
      if (calls === 1)
        return route.fulfill({
          status: 503,
          json: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Try again." } },
        });
      if (calls > 2)
        return route.fulfill({
          status: 403,
          json: { success: false, error: { code: "FORBIDDEN", message: "Denied." } },
        });
      return route.fulfill({ json: ok([]) });
    },
  );
  await page.goto(casePath);
  const history = page.getByRole("region", { name: "Execution history" });
  await expect(history.getByRole("alert")).toContainText("Couldn’t load execution history.");
  await page.getByRole("button", { name: "Retry history" }).click();
  await expect(page.getByText("No executions recorded yet.")).toBeVisible();
  await expect(page.getByText("No failed execution recorded.")).toBeVisible();
  await page.getByLabel("Branch").fill("main");
  await page.getByRole("button", { name: "Filter history" }).click();
  await expect(page.getByRole("heading", { name: "Test case unavailable" })).toBeVisible();
  await expect(page.getByText(caseResult.title, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Execution history" })).toHaveCount(0);
});

test("[SC-FLK-015] identifies flaky tests separately from their individual run outcomes", async ({ page }) => {
  await mockWorkspace(page);
  const rows = [
    { ...result("known", "Recently passed", "PASSED"), flakyState: "FLAKY" },
    { ...result("suspected", "Fails intermittently", "FAILED"), flakyState: "SUSPECTED" },
    { ...result("stable", "First failure", "FAILED"), flakyState: "STABLE" },
    result("older", "Missing detection data", "PASSED"),
    { ...result("retry", "Recovered in this run", "FLAKY"), flakyState: "STABLE" },
  ];
  await page.route(
    (url) => url.pathname === summaryApi,
    (route) => route.fulfill({ json: ok(run) }),
  );
  await page.route(
    (url) => url.pathname === resultsApi,
    (route) => route.fulfill({ json: paged(rows) }),
  );
  await page.goto(runPath);
  const confirmed = page.getByRole("listitem").filter({ hasText: "Recently passed" });
  const suspected = page.getByRole("listitem").filter({ hasText: "Fails intermittently" });
  await expect(confirmed.getByText("Passed", { exact: true })).toBeVisible();
  await expect(confirmed.getByText("Confirmed flaky")).toBeVisible();
  await expect(suspected.getByText("Failed", { exact: true })).toBeVisible();
  await expect(suspected.getByText("Suspected flaky")).toBeVisible();
  const retried = page.getByRole("listitem").filter({ hasText: "Recovered in this run" });
  await expect(retried.getByText("Passed on retry")).toBeVisible();
  for (const title of ["First failure", "Missing detection data", "Recovered in this run"]) {
    const row = page.getByRole("listitem").filter({ hasText: title });
    await expect(row).toBeVisible();
    await expect(row.getByText(/confirmed flaky|suspected flaky/i)).toHaveCount(0);
  }
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("[SC-FLK-017] explains all saved scoring signs in light and dark", async ({ page }) => {
  await mockWorkspace(page);
  const branch = "Release/<strong>KeepCase</strong>";
  await page.route(
    (url) => url.pathname === caseApi,
    (route) =>
      route.fulfill({
        json: ok({
          ...caseInfo,
          flakyState: "FLAKY",
          flakyScore: 90,
          latestFailure: null,
          flakyReasons: [
            { kind: "retry-flakes", count: 1 },
            { kind: "same-commit", count: 2 },
            { kind: "transitions", branch, count: 5 },
            { kind: "awaiting-clean-passes", count: 3 },
          ],
        }),
      }),
  );
  await page.route(
    (url) => url.pathname === caseApi + "/history",
    (route) => route.fulfill({ json: ok([]) }),
  );
  await page.goto(casePath);
  const why = page.getByRole("region", { name: "Why flaky?" });
  await expect(why.getByRole("listitem")).toHaveCount(4);
  await expect(why).toContainText("Passed on retry in 1 execution.");
  await expect(why).toContainText("Both passed and failed on 2 commits.");
  await expect(why).toContainText("Switched between passing and failing 5 times on " + branch);
  await expect(why).toContainText("3 of 20 consecutive passes without retries on tracked branches.");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("[SC-FLK-017] distinguishes missing, empty, and stable assessments and hides evidence on denial", async ({
  page,
}) => {
  await mockWorkspace(page);
  let summary: Record<string, unknown> = { ...caseInfo, latestFailure: null };
  await page.route(
    (url) => url.pathname === caseApi,
    (route) => route.fulfill({ json: ok(summary) }),
  );
  let denied = false;
  await page.route(
    (url) => url.pathname === caseApi + "/history",
    (route) =>
      denied
        ? route.fulfill({ status: 403, json: { success: false, error: { code: "FORBIDDEN", message: "Denied." } } })
        : route.fulfill({ json: ok([]) }),
  );
  await page.goto(casePath);
  const why = page.getByRole("region", { name: "Why flaky?" });
  await expect(why).toContainText("No explanation has been recorded yet.");
  summary = { ...summary, flakyReasons: null };
  await page.reload();
  await expect(why).toContainText("No explanation has been recorded yet.");
  summary = { ...summary, flakyReasons: [] };
  await page.reload();
  await expect(why).toContainText("The latest assessment found no signs of flakiness.");
  summary = { ...summary, flakyState: "STABLE", flakyScore: 0 };
  await page.reload();
  await expect(page.getByRole("heading", { name: caseResult.title })).toBeVisible();
  await expect(why).toHaveCount(0);
  summary = { ...summary, flakyState: "SUSPECTED", flakyScore: 35, flakyReasons: [{ kind: "retry-flakes", count: 1 }] };
  await page.reload();
  await expect(why).toContainText("Passed on retry");
  denied = true;
  await page.getByLabel("Branch").fill("main");
  await page.getByRole("button", { name: "Filter history" }).click();
  await expect(page.getByRole("heading", { name: "Test case unavailable" })).toBeVisible();
  await expect(why).toHaveCount(0);
});

const quarantineId = "01950000-0000-7000-8000-000000000225";
const quarantineApi = `/api/v1/projects/${linkedProject}/quarantines/${quarantineId}`;
const quarantineActor = "01950000-0000-7000-8000-000000000004";
const quarantineFixture = {
  id: quarantineId,
  projectId: linkedProject,
  testCaseId: linkedCaseId,
  status: "RESOLVED",
  reason: "<strong>Intermittent checkout failure</strong>",
  assigneeId: null,
  createdById: quarantineActor,
  slaDueAt: startedAt,
  createdAt: startedAt,
  updatedAt: startedAt,
  closedAt: startedAt,
  closingNote: "Fixed the checkout race.",
  warnedAt: null,
  escalatedAt: null,
  overdueFlaggedAt: null,
  transitions: [
    {
      id: "01950000-0000-7000-8000-000000000226",
      fromStatus: "INVESTIGATING",
      toStatus: "RESOLVED",
      actorUserId: quarantineActor,
      note: "<i>Fixed the race.</i>",
      createdAt: startedAt,
    },
    {
      id: "01950000-0000-7000-8000-000000000227",
      fromStatus: null,
      toStatus: "ACTIVE",
      actorUserId: null,
      note: null,
      createdAt: startedAt,
    },
  ],
};
const quarantineResponse = { ...ok(quarantineFixture), meta: { cursor: null, limit: 20 } };

async function mockQuarantineCase(page: Page, referenced = true) {
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === caseApi,
    (route) =>
      route.fulfill({
        json: ok({
          ...caseInfo,
          latestFailure: null,
          quarantine: referenced ? { id: quarantineId, status: "RESOLVED" } : null,
        }),
      }),
  );
  await page.route(
    (url) => url.pathname === caseApi + "/history",
    (route) => route.fulfill({ json: ok([]) }),
  );
}

test("[SC-QUA-037] shows a Viewer the latest quarantine and attributed audit in both themes", async ({ page }) => {
  await mockQuarantineCase(page);
  const methods: string[] = [];
  await page.route(
    (url) => url.pathname === quarantineApi,
    (route) => {
      methods.push(route.request().method());
      return route.fulfill({ json: quarantineResponse });
    },
  );
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  await expect(panel.getByText("Resolved", { exact: true })).toBeVisible();
  await expect(panel.getByText(quarantineFixture.reason, { exact: true })).toBeVisible();
  await expect(panel.getByText(quarantineFixture.closingNote, { exact: true })).toBeVisible();
  const audit = panel.getByRole("list", { name: "Recent quarantine activity" });
  const rows = audit.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Investigating → Resolved");
  await expect(rows.first()).toContainText(quarantineActor);
  await expect(rows.first()).toContainText("<i>Fixed the race.</i>");
  await expect(rows.last()).toContainText("System");
  await expect(rows.first().locator("time")).toHaveAttribute("datetime", startedAt);
  await expect(panel.getByRole("button")).toHaveCount(0);
  expect(methods).toEqual(["GET"]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("[SC-QUA-038] avoids empty lookups and rejects audit data for a different case", async ({ page }) => {
  await mockQuarantineCase(page, false);
  let calls = 0;
  await page.route(
    (url) => url.pathname === quarantineApi,
    (route) => {
      calls++;
      return route.fulfill({
        json: {
          ...quarantineResponse,
          data: { ...quarantineFixture, testCaseId: "01950000-0000-7000-8000-000000000999" },
        },
      });
    },
  );
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  await expect(panel).toContainText("No quarantine has been recorded for this test.");
  expect(calls).toBe(0);
  await mockQuarantineCase(page);
  await page.reload();
  await expect(panel.getByRole("alert")).toContainText("Couldn’t load quarantine details.");
  await expect(panel.getByText(quarantineFixture.reason, { exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Retry quarantine" })).toBeEnabled();
  expect(calls).toBe(1);
});

test("[SC-QUA-039] shows quarantine loading and retry, and removes case details on denial", async ({ page }) => {
  await mockQuarantineCase(page);
  let calls = 0;
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.pathname === quarantineApi,
    async (route) => {
      calls++;
      if (calls === 1) {
        await promise;
        return route.fulfill({
          status: 503,
          json: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Try again." } },
        });
      }
      return route.fulfill({
        status: 403,
        json: { success: false, error: { code: "FORBIDDEN", message: "Denied." } },
      });
    },
  );
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  try {
    await expect(panel.getByRole("status")).toContainText("Loading quarantine details");
  } finally {
    release();
  }
  await expect(panel.getByRole("alert")).toContainText("Couldn’t load quarantine details.");
  await panel.getByRole("button", { name: "Retry quarantine" }).click();
  await expect(page.getByRole("heading", { name: "Test case unavailable" })).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("heading", { name: caseInfo.title })).toHaveCount(0);
});

const openQuarantineApi = caseApi + "/quarantine";
const openReason = "Confirm the intermittent checkout failure.";
const activeReference = { id: quarantineId, status: "ACTIVE" };
const activeFixture = {
  ...quarantineFixture,
  status: "ACTIVE",
  reason: openReason,
  closedAt: null,
  closingNote: null,
  transitions: [quarantineFixture.transitions[1]],
};
const membersApi = `/api/v1/orgs/${orgId}/members`;
const eligibleMember = {
  userId: quarantineActor,
  name: "Ari Member",
  email: "ari@example.test",
  role: "MEMBER",
  joinedAt: startedAt,
};

async function mockOpenableCase(page: Page, role: "VIEWER" | "MEMBER", alreadyOpen = false) {
  await mockWorkspace(page, false, role);
  let opened = alreadyOpen;
  await page.route(
    (url) => url.pathname === caseApi,
    (route) =>
      route.fulfill({
        json: ok({
          ...caseInfo,
          isQuarantined: opened,
          quarantine: opened ? activeReference : null,
          latestFailure: null,
        }),
      }),
  );
  await page.route(
    (url) => url.pathname === caseApi + "/history",
    (route) => route.fulfill({ json: ok([]) }),
  );
  await page.route(
    (url) => url.pathname === quarantineApi,
    (route) => route.fulfill({ json: { ...quarantineResponse, data: activeFixture } }),
  );
  return () => {
    opened = true;
  };
}

test("[SC-QUA-040] opens a quarantine as Member with a scoped assignee and keyboard focus", async ({ page }) => {
  const markOpened = await mockOpenableCase(page, "MEMBER");
  let membersRequests = 0;
  const posts: unknown[] = [];
  await page.route(
    (url) => url.pathname === membersApi,
    (route) => {
      membersRequests++;
      return route.fulfill({
        json: ok([eligibleMember, { ...eligibleMember, userId: orgId, name: "Lee Viewer", role: "VIEWER" }]),
      });
    },
  );
  await page.route(
    (url) => url.pathname === openQuarantineApi,
    (route) => {
      expect(route.request().method()).toBe("POST");
      posts.push(route.request().postDataJSON());
      markOpened();
      const {
        updatedAt: _updated,
        closedAt: _closed,
        closingNote: _note,
        warnedAt: _warned,
        escalatedAt: _escalated,
        overdueFlaggedAt: _overdue,
        transitions: _transitions,
        ...record
      } = activeFixture;
      return route.fulfill({ status: 201, json: ok({ ...record, assigneeId: quarantineActor }) });
    },
  );
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  await expect(panel).toContainText("No quarantine has been recorded for this test.");
  expect(membersRequests).toBe(0);
  const trigger = panel.getByRole("button", { name: "Quarantine test" });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Quarantine test" });
  const reason = dialog.getByLabel("Reason");
  await expect(reason).toBeFocused();
  const assignee = dialog.getByLabel("Assignee (optional)");
  await expect(assignee.getByRole("option", { name: eligibleMember.name })).toHaveCount(1);
  await expect(assignee.getByRole("option", { name: "Lee Viewer" })).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  const submit = dialog.getByRole("button", { name: "Open quarantine" });
  await reason.fill("   ");
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("Enter a reason");
  expect(posts).toHaveLength(0);
  await reason.fill(` ${openReason} `);
  await assignee.selectOption(quarantineActor);
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByText("Active", { exact: true })).toBeVisible();
  await expect(panel.getByRole("status").filter({ hasText: "Quarantine opened." })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Quarantine", exact: true })).toBeFocused();
  await expect(trigger).toHaveCount(0);
  expect(posts).toEqual([{ reason: openReason, assigneeId: quarantineActor }]);
});

test("[SC-QUA-041] hides creation for Viewers and for open cases", async ({ page }) => {
  let requests = 0;
  await page.route(
    (url) => [membersApi, openQuarantineApi].includes(url.pathname),
    (route) => {
      requests++;
      return route.fulfill({ status: 500 });
    },
  );
  await mockOpenableCase(page, "VIEWER");
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  await expect(panel).toContainText("No quarantine has been recorded for this test.");
  await expect(panel.getByRole("button", { name: "Quarantine test" })).toHaveCount(0);
  await mockOpenableCase(page, "MEMBER", true);
  await page.reload();
  await expect(panel.getByText("Active", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Quarantine test" })).toHaveCount(0);
  expect(requests).toBe(0);
});

test("[SC-QUA-042] explains a concurrent quarantine and refreshes the case", async ({ page }) => {
  const markOpened = await mockOpenableCase(page, "MEMBER");
  let posts = 0;
  await page.route(
    (url) => url.pathname === membersApi,
    (route) => route.fulfill({ json: ok([]) }),
  );
  await page.route(
    (url) => url.pathname === openQuarantineApi,
    (route) => {
      posts++;
      expect(route.request().postDataJSON()).toEqual({ reason: openReason });
      markOpened();
      return route.fulfill({
        status: 409,
        json: { success: false, error: { code: "CONFLICT", message: "Already open." } },
      });
    },
  );
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  await panel.getByRole("button", { name: "Quarantine test" }).click();
  const dialog = page.getByRole("dialog", { name: "Quarantine test" });
  await dialog.getByLabel("Reason").fill(openReason);
  await dialog.getByRole("button", { name: "Open quarantine" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    panel.getByRole("status").filter({ hasText: "This test already has an open quarantine." }),
  ).toBeVisible();
  await expect(panel.getByText("Active", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Quarantine test" })).toHaveCount(0);
  expect(posts).toBe(1);
});

test("[SC-QUA-043] preserves the draft on a temporary error and hides the case on denial", async ({ page }) => {
  await mockOpenableCase(page, "MEMBER");
  let posts = 0;
  await page.route(
    (url) => url.pathname === membersApi,
    (route) =>
      route.fulfill({
        status: 503,
        json: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Unavailable." } },
      }),
  );
  await page.route(
    (url) => url.pathname === openQuarantineApi,
    (route) => {
      posts++;
      return posts === 1
        ? route.fulfill({
            status: 503,
            json: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Try again." } },
          })
        : route.fulfill({ status: 403, json: { success: false, error: { code: "FORBIDDEN", message: "Denied." } } });
    },
  );
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  await panel.getByRole("button", { name: "Quarantine test" }).click();
  const dialog = page.getByRole("dialog", { name: "Quarantine test" });
  await expect(dialog.getByText("Couldn’t load assignees.")).toBeVisible();
  await dialog.getByLabel("Reason").fill(openReason);
  const submit = dialog.getByRole("button", { name: "Open quarantine" });
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("Couldn’t open quarantine.");
  await expect(dialog.getByLabel("Reason")).toHaveValue(openReason);
  await submit.click();
  await expect(page.getByRole("heading", { name: "Test case unavailable" })).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  expect(posts).toBe(2);
});

async function mockInvestigationCase(page: Page, role: "VIEWER" | "MEMBER") {
  await mockWorkspace(page, false, role);
  type RecordFixture = typeof activeFixture;
  let record: RecordFixture = activeFixture;
  await page.route(
    (url) => url.pathname === caseApi,
    (route) =>
      route.fulfill({
        json: ok({
          ...caseInfo,
          latestFailure: null,
          isQuarantined: record.status === "ACTIVE" || record.status === "INVESTIGATING",
          quarantine: { id: quarantineId, status: record.status },
        }),
      }),
  );
  await page.route(
    (url) => url.pathname === caseApi + "/history",
    (route) => route.fulfill({ json: ok([]) }),
  );
  await page.route(
    (url) => url.pathname === membersApi,
    (route) =>
      route.fulfill({
        json: ok([eligibleMember, { ...eligibleMember, userId: orgId, name: "Lee Viewer", role: "VIEWER" }]),
      }),
  );
  return (next: RecordFixture) => {
    record = next;
  };
}

test("[SC-QUA-044] assigns and clears an investigator using the scoped panel", async ({ page }) => {
  const updateCase = await mockInvestigationCase(page, "MEMBER");
  const changes: unknown[] = [];
  let record: Omit<typeof activeFixture, "assigneeId" | "transitions"> & {
    assigneeId: string | null;
    transitions: {
      id: string;
      fromStatus: string | null;
      toStatus: string;
      actorUserId: string | null;
      note: string | null;
      createdAt: string;
    }[];
  } = {
    ...activeFixture,
    assigneeId: null,
    transitions: quarantineFixture.transitions.slice(1),
  };
  let memberRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === membersApi) memberRequests++;
  });
  await page.route(
    (url) => url.pathname === quarantineApi,
    (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { ...quarantineResponse, data: record } });
      expect(route.request().method()).toBe("PATCH");
      changes.push(route.request().postDataJSON());
      record = {
        ...record,
        status: "INVESTIGATING",
        assigneeId: changes.length === 1 ? quarantineActor : null,
        transitions:
          changes.length > 1
            ? record.transitions
            : [
                {
                  id: "01950000-0000-7000-8000-000000000228",
                  fromStatus: "ACTIVE",
                  toStatus: "INVESTIGATING",
                  actorUserId: quarantineActor,
                  note: null,
                  createdAt: startedAt,
                },
                ...record.transitions,
              ],
      };
      updateCase({ ...activeFixture, status: record.status });
      const {
        transitions: _rows,
        warnedAt: _warned,
        escalatedAt: _escalated,
        overdueFlaggedAt: _overdue,
        ...changed
      } = record;
      return route.fulfill({ json: ok(changed) });
    },
  );
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  await expect(panel.getByText("Active", { exact: true })).toBeVisible();
  expect(memberRequests).toBe(0);
  await panel.getByRole("button", { name: "Manage investigation" }).press("Enter");
  const select = panel.getByLabel("Investigation assignee");
  await expect(select.getByRole("option", { name: eligibleMember.name })).toHaveCount(1);
  await expect(select.getByRole("option", { name: "Lee Viewer" })).toHaveCount(0);
  await expect(select).toHaveValue("");
  const submit = panel.getByRole("button", { name: "Save investigation" });
  await expect(submit).toBeDisabled();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await select.selectOption(quarantineActor);
  await submit.click();
  await expect(panel.getByText("Investigating", { exact: true })).toBeVisible();
  await expect(panel.getByText("Active → Investigating", { exact: true })).toBeVisible();
  await expect(panel.getByLabel("Start investigation without assigning")).toHaveCount(0);
  await expect(select).toHaveValue(quarantineActor);
  await select.selectOption("");
  await submit.click();
  await expect(panel.locator("dd").getByText("Unassigned", { exact: true })).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(changes).toEqual([{ assigneeId: quarantineActor }, { assigneeId: null }]);
});

test("[SC-QUA-045] refreshes a quarantine that closed before investigation could start", async ({ page }) => {
  const updateCase = await mockInvestigationCase(page, "MEMBER");
  let closed = false;
  let patches = 0;
  await page.route(
    (url) => url.pathname === quarantineApi,
    (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: { ...quarantineResponse, data: closed ? quarantineFixture : activeFixture } });
      patches++;
      expect(route.request().method()).toBe("PATCH");
      expect(route.request().postDataJSON()).toEqual({ status: "INVESTIGATING" });
      closed = true;
      updateCase({ ...activeFixture, status: "RESOLVED" });
      return route.fulfill({ status: 409, json: { success: false, error: { code: "CONFLICT", message: "Closed." } } });
    },
  );
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  await panel.getByRole("button", { name: "Manage investigation" }).click();
  await panel.getByLabel("Start investigation without assigning").check();
  await panel.getByRole("button", { name: "Save investigation" }).click();
  await expect(panel.getByText("This quarantine changed. Check its current status before trying again.")).toBeVisible();
  await expect(panel.getByText("Resolved", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Manage investigation" })).toHaveCount(0);
  expect(patches).toBe(1);
});

test("[SC-QUA-046] keeps Viewer read-only and clears the case after a denied update", async ({ page }) => {
  await mockInvestigationCase(page, "VIEWER");
  let patches = 0;
  await page.route(
    (url) => url.pathname === quarantineApi,
    (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: { ...quarantineResponse, data: activeFixture } });
      patches++;
      return route.fulfill({ status: 403, json: { success: false, error: { code: "FORBIDDEN", message: "Denied." } } });
    },
  );
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  await expect(panel.getByText("Active", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Manage investigation" })).toHaveCount(0);
  await mockInvestigationCase(page, "MEMBER");
  await page.reload();
  await panel.getByRole("button", { name: "Manage investigation" }).click();
  await panel.getByLabel("Start investigation without assigning").check();
  await panel.getByRole("button", { name: "Save investigation" }).click();
  await expect(page.getByRole("heading", { name: "Test case unavailable" })).toBeVisible();
  await expect(panel).toHaveCount(0);
  expect(patches).toBe(1);
});

for (const action of ["Resolve", "Dismiss"] as const) {
  test(`[SC-QUA-047] Member can cancel or ${action.toLowerCase()} with required text`, async ({ page }) => {
    const updateCase = await mockInvestigationCase(page, "MEMBER");
    const note = "<strong>Checked the failing runs.</strong>";
    const status = action === "Resolve" ? "RESOLVED" : "DISMISSED";
    const closed = {
      ...quarantineFixture,
      status,
      closingNote: note,
      transitions: [
        {
          ...quarantineFixture.transitions[0],
          id: "01950000-0000-7000-8000-000000000229",
          fromStatus: "ACTIVE",
          toStatus: status,
          note,
          actorUserId: quarantineActor,
          createdAt: startedAt,
        },
      ],
    };
    const {
      transitions: _ignored,
      warnedAt: _warned,
      escalatedAt: _escalated,
      overdueFlaggedAt: _overdue,
      ...changed
    } = closed;
    const writes: unknown[] = [];
    await page.route(
      (url) => url.pathname === quarantineApi,
      (route) => {
        if (route.request().method() === "GET")
          return route.fulfill({ json: { ...quarantineResponse, data: writes.length ? closed : activeFixture } });
        expect(route.request().method()).toBe("PATCH");
        writes.push(route.request().postDataJSON());
        updateCase({ ...activeFixture, status });
        return route.fulfill({ json: ok(changed) });
      },
    );
    await page.goto(casePath);
    const panel = page.getByRole("region", { name: "Quarantine" });
    const trigger = panel.getByRole("button", { name: "Close quarantine", exact: true });
    const dialog = page.getByRole("dialog", { name: "Close quarantine" });
    await trigger.press("Enter");
    await expect(dialog.getByRole("radio", { name: "Resolve" })).toBeFocused();
    await dialog.getByLabel("Resolution note").fill("Discard this draft.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(trigger).toBeFocused();
    expect(writes).toHaveLength(0);
    await trigger.press("Enter");
    await dialog.getByRole("radio", { name: action }).check();
    const input = dialog.getByLabel(action === "Resolve" ? "Resolution note" : "Dismissal reason");
    await expect(input).toHaveValue("");
    if (action === "Resolve") {
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.evaluate(async () => {
        document.documentElement.classList.add("dark");
        await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
      });
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    }
    const submit = dialog.getByRole("button", { name: `${action} quarantine` });
    await submit.click();
    await expect(dialog.getByRole("alert")).toContainText(
      action === "Resolve" ? "Enter a resolution note" : "Enter a dismissal reason",
    );
    expect(writes).toHaveLength(0);
    await input.fill(` ${note} `);
    await submit.click();
    await expect(dialog).toHaveCount(0);
    await expect(panel.locator("dd").filter({ hasText: note })).toBeVisible();
    await expect(panel.getByRole("list", { name: "Recent quarantine activity" })).toContainText(
      action === "Resolve" ? "Active → Resolved" : "Active → Dismissed",
    );
    await expect(panel.getByRole("heading", { name: "Quarantine", exact: true })).toBeFocused();
    await expect(trigger).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Quarantine test", exact: true })).toBeVisible();
    expect(writes).toEqual([{ status, note }]);
  });
}

for (const denied of [false, true]) {
  test(`[SC-QUA-048] [SC-QUA-049] handles ${denied ? "denial" : "conflict"} and keeps Viewers read-only`, async ({
    page,
  }) => {
    await mockInvestigationCase(page, "VIEWER");
    let closed = false;
    let writes = 0;
    await page.route(
      (url) => url.pathname === quarantineApi,
      (route) => {
        if (route.request().method() === "GET")
          return route.fulfill({ json: { ...quarantineResponse, data: closed ? quarantineFixture : activeFixture } });
        writes++;
        if (denied)
          return route.fulfill({
            status: 403,
            json: { success: false, error: { code: "FORBIDDEN", message: "Denied." } },
          });
        closed = true;
        updateCase({ ...activeFixture, status: "RESOLVED" });
        return route.fulfill({
          status: 409,
          json: { success: false, error: { code: "CONFLICT", message: "Closed." } },
        });
      },
    );
    await page.goto(casePath);
    const panel = page.getByRole("region", { name: "Quarantine" });
    const trigger = panel.getByRole("button", { name: "Close quarantine", exact: true });
    await expect(panel.getByText("Active", { exact: true })).toBeVisible();
    await expect(trigger).toHaveCount(0);
    const updateCase = await mockInvestigationCase(page, "MEMBER");
    await page.reload();
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Close quarantine" });
    await dialog.getByLabel("Resolution note").fill("Checked the failing runs.");
    await dialog.getByRole("button", { name: "Resolve quarantine" }).click();
    if (denied) {
      await expect(page.getByRole("heading", { name: "Test case unavailable" })).toBeVisible();
      await expect(panel).toHaveCount(0);
    } else {
      await expect(
        panel.getByText("This quarantine changed. Check its current status before trying again."),
      ).toBeVisible();
      await expect(panel.getByText("Resolved", { exact: true })).toBeVisible();
      await expect(trigger).toHaveCount(0);
    }
    await expect(dialog).toHaveCount(0);
    expect(writes).toBe(1);
  });
}

test("[SC-QUA-051] rereads the current quarantine then catches up to a replacement after reconnect", async ({
  page,
}) => {
  await mockWorkspace(page);
  let record = { ...activeFixture, closingNote: null as string | null };
  let summaries = 0;
  let details = 0;
  let history = 0;
  const reads: string[] = [];
  const replacementId = "01950000-0000-7000-8000-000000000230";
  await page.route(
    (url) => url.pathname === caseApi,
    (route) => {
      summaries++;
      return route.fulfill({
        json: ok({
          ...caseInfo,
          latestFailure: null,
          quarantine: { id: record.id, status: record.status },
          isQuarantined: record.status === "ACTIVE",
        }),
      });
    },
  );
  await page.route(
    (url) => url.pathname === caseApi + "/history",
    (route) => {
      history++;
      return route.fulfill({ json: ok([]) });
    },
  );
  await page.route(
    (url) => url.pathname === quarantineApi || url.pathname === quarantineApi.replace(quarantineId, replacementId),
    (route) => {
      details++;
      const id = new URL(route.request().url()).pathname.split("/").at(-1);
      if (id) reads.push(id);
      // A refresh of the previous record must not disclose data from its replacement.
      const data = id === record.id ? record : quarantineFixture;
      return route.fulfill({ json: { ...quarantineResponse, data } });
    },
  );
  let tickets = 0;
  await page.route("**/api/v1/realtime/ticket", (route) => {
    tickets++;
    return route.fulfill({ json: { ticket: String(tickets).repeat(43), expiresAt: "2030-01-01T00:00:00.000Z" } });
  });
  let send: ((packet: string) => void) | undefined;
  const joins: unknown[] = [];
  await page.routeWebSocket(/\/socket\.io\/?\?/, (ws) => {
    ws.onMessage((packet) => {
      if (typeof packet !== "string") return;
      if (packet.startsWith("40")) ws.send('40{"sid":"quarantine"}');
      const join = /^42(\d+)(\[.*\])$/.exec(packet);
      if (!join?.[2]) return;
      joins.push(JSON.parse(join[2]) as unknown);
      ws.send(`43${join[1]}[{"ok":true}]`);
      send = (packet) => ws.send(packet);
    });
    ws.send('0{"sid":"engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
  });
  await page.goto(casePath);
  const panel = page.getByRole("region", { name: "Quarantine" });
  await expect(page.getByText("No executions recorded yet.")).toBeVisible();
  await expect(panel.getByText("Active", { exact: true })).toBeVisible();
  await expect.poll(() => joins.length).toBe(1);
  await expect.poll(() => summaries).toBeGreaterThanOrEqual(2);
  const coldHistory = history;
  const initialDetails = details;
  record = { ...record, status: "RESOLVED", closingNote: "Verified by another session." };
  const event = {
    type: "quarantine:changed",
    eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
    version: 1,
    occurredAt: startedAt,
    orgId,
    projectId: linkedProject,
    payload: { testCaseId: linkedCaseId, quarantineId, status: "INVESTIGATING" },
  };
  send?.(`42${JSON.stringify([event.type, event])}`);
  await expect(panel.getByText("Resolved", { exact: true })).toBeVisible();
  await expect(panel.getByText("Verified by another session.")).toBeVisible();
  expect(details).toBeGreaterThan(initialDetails);
  expect(history).toBe(coldHistory);

  send?.("41");
  record = { ...activeFixture, id: replacementId, reason: "New quarantine created while offline." };
  await expect
    .poll(() => joins)
    .toEqual([
      ["join:project", { projectId: linkedProject }],
      ["join:project", { projectId: linkedProject }],
    ]);
  await expect(panel.getByText("New quarantine created while offline.")).toBeVisible();
  await expect(panel.getByText("Verified by another session.")).toHaveCount(0);
  expect(tickets).toBe(2);
  expect(reads).toContain(replacementId);
  expect(history).toBe(coldHistory);

  send?.(`42${JSON.stringify(["access:revoked", { projectId: linkedProject }])}`);
  await expect(page.getByRole("heading", { name: "Test case unavailable" })).toBeVisible();
  await expect(panel).toHaveCount(0);
});

const quarantineListApi = `/api/v1/projects/${linkedProject}/quarantines`;
const quarantineDashboard = "/o/example/p/service/quarantines";
const investigationId = "01950000-0000-7000-8000-000000000231";
const quarantineListRow = {
  id: quarantineId,
  projectId: linkedProject,
  testCaseId: linkedCaseId,
  testCaseTitle: "<strong>Checkout totals</strong>",
  status: "ACTIVE",
  assigneeId: null,
  createdAt: startedAt,
  closedAt: null,
  slaDueAt: "2026-12-19T08:00:00.000Z",
  warnedAt: startedAt,
  escalatedAt: null,
  overdueFlaggedAt: null,
};
const investigationRow = {
  ...quarantineListRow,
  id: investigationId,
  testCaseTitle: "Investigate delayed receipt",
  status: "INVESTIGATING",
  assigneeId: quarantineActor,
  escalatedAt: startedAt,
};

test("[SC-QUA-055] opens project quarantine groups, pages independently and links to a case", async ({ page }) => {
  await mockWorkspace(page, true);
  await page.route(
    (url) => url.pathname === runsApi,
    (route) => route.fulfill({ json: paged([]) }),
  );
  const investigationCursors: Array<string | null> = [];
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => {
      const query = new URL(route.request().url()).searchParams;
      const cursor = query.get("cursor");
      if (query.get("status") === "INVESTIGATING") {
        investigationCursors.push(cursor);
        return route.fulfill({ json: paged([investigationRow]) });
      }
      expect(query.get("status")).toBe("ACTIVE");
      return route.fulfill({ json: cursor ? paged([]) : paged([quarantineListRow], quarantineId) });
    },
  );
  await page.goto("/runs");
  const link = page.getByRole("link", { name: "View quarantines" });
  await expect(link).toHaveAttribute("href", quarantineDashboard);
  await link.press("Enter");
  await expect(page.getByRole("heading", { name: "Quarantine dashboard" })).toBeVisible();
  await expect(page.getByText("Example Org / Service", { exact: true })).toBeVisible();
  const active = page.getByRole("region", { name: "Active" });
  const investigating = page.getByRole("region", { name: "Investigating" });
  const row = active.getByRole("link", { name: quarantineListRow.testCaseTitle, exact: true });
  await expect(row).toHaveAttribute("href", casePath);
  await expect(active.locator("strong")).toHaveCount(0);
  await expect(active.getByText("Unassigned", { exact: true })).toBeVisible();
  await expect(active.locator(`time[datetime="${quarantineListRow.slaDueAt}"]`)).toBeVisible();
  await expect(investigating.getByText("Escalated", { exact: true })).toBeVisible();
  const before = [...investigationCursors];
  await active.getByRole("button", { name: "Next page" }).press("Enter");
  await expect(active.getByText("No quarantines on this page.")).toBeVisible();
  const heading = active.getByRole("heading", { name: "Active" });
  await expect(heading).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(active.getByRole("button", { name: "Previous page" })).toBeFocused();
  await expect(investigating.getByRole("link", { name: investigationRow.testCaseTitle, exact: true })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(heading).toBeFocused();
  await expect(active.locator('[aria-live="polite"]').filter({ hasText: "Active, page 1, 1 quarantine." })).toHaveCount(
    1,
  );
  await page.keyboard.press("Tab");
  await expect(row).toBeFocused();
  await expect(row).toBeVisible();
  expect(investigationCursors).toEqual(before);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await mockQuarantineCase(page, false);
  await row.click();
  await expect(page.getByRole("heading", { name: caseInfo.title })).toBeVisible();
});

test("[SC-QUA-056] rejects wrong-project rows and clears both groups when paging loses access", async ({ page }) => {
  await mockWorkspace(page);
  let attempts = 0;
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.pathname === quarantineListApi,
    async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.get("status") === "INVESTIGATING") return route.fulfill({ json: paged([investigationRow]) });
      if (query.has("cursor"))
        return route.fulfill({
          status: 403,
          json: { success: false, error: { code: "FORBIDDEN", message: "Denied." } },
        });
      if (++attempts === 1) {
        await pending;
        return route.fulfill({
          json: paged([{ ...quarantineListRow, projectId: listProject, testCaseTitle: "Foreign row" }]),
        });
      }
      return route.fulfill({ json: paged([quarantineListRow], quarantineId) });
    },
  );
  await page.goto(quarantineDashboard);
  const active = page.getByRole("region", { name: "Active" });
  const investigating = page.getByRole("region", { name: "Investigating" });
  try {
    await expect(active.getByRole("status")).toContainText("Loading quarantines");
  } finally {
    release();
  }
  await expect(active.getByRole("alert")).toContainText("Couldn’t load quarantines.");
  await expect(page.getByText("Foreign row")).toHaveCount(0);
  await expect(investigating.getByRole("link", { name: investigationRow.testCaseTitle, exact: true })).toBeVisible();
  await active.getByRole("button", { name: "Retry" }).press("Enter");
  await expect(active.getByRole("heading", { name: "Active" })).toBeFocused();
  await expect(active.locator('[aria-live="polite"]')).toHaveText("Active, page 1, 1 quarantine.");
  await expect(active.getByRole("link", { name: quarantineListRow.testCaseTitle, exact: true })).toBeVisible();
  await active.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("This project is unavailable or you no longer have access.")).toBeVisible();
  await expect(active).toHaveCount(0);
  await expect(investigating).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check access again" })).toBeEnabled();
});

test("[SC-QUA-057] switches to closed results and preserves scoped URL filters across reload", async ({ page }) => {
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === membersApi,
    (route) => route.fulfill({ json: ok([eligibleMember]) }),
  );
  const requested: URLSearchParams[] = [];
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      requested.push(params);
      const status = params.get("status");
      const closed = status === "RESOLVED" || status === "DISMISSED";
      const row = closed
        ? {
            ...quarantineListRow,
            status,
            closedAt: startedAt,
            assigneeId: quarantineActor,
            testCaseTitle: status === "RESOLVED" ? "Closed after rerun" : "Dismissed duplicate",
          }
        : { ...quarantineListRow, status };
      return route.fulfill({ json: paged([row], params.has("cursor") ? null : quarantineId) });
    },
  );
  await page.goto(quarantineDashboard);
  const active = page.getByRole("region", { name: "Active" });
  await active.getByRole("button", { name: "Next page" }).click();
  await expect(active.getByText("Page 2", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Closed quarantines" }).press("Enter");
  await expect(page).toHaveURL(/\?view=closed$/);
  const resolved = page.getByRole("region", { name: "Resolved" });
  await expect(resolved.getByRole("link", { name: "Closed after rerun", exact: true })).toHaveAttribute(
    "href",
    casePath,
  );
  await expect(page.getByRole("region", { name: "Dismissed" })).toBeVisible();
  await expect(active).toHaveCount(0);
  await resolved.getByRole("button", { name: "Next page" }).click();
  await expect(resolved.getByText("Page 2", { exact: true })).toBeVisible();

  const form = page.getByRole("form", { name: "Quarantine filters" });
  await form.getByLabel("Status").selectOption("RESOLVED");
  await form.getByLabel("Assignee").selectOption(quarantineActor);
  await form.getByLabel("Escalated").selectOption("true");
  await form.getByLabel("Overdue").selectOption("false");
  await form.getByRole("button", { name: "Apply filters" }).press("Enter");
  await expect(page).toHaveURL(
    new RegExp(`view=closed&status=RESOLVED&assigneeId=${quarantineActor}&escalated=true&overdue=false$`),
  );
  await expect(resolved.getByRole("link", { name: "Closed after rerun", exact: true })).toBeVisible();
  await expect(resolved.getByText("Page 1", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Dismissed" })).toHaveCount(0);
  expect(requested.at(-1)?.get("cursor")).toBeNull();
  expect(requested.at(-1)?.get("assigneeId")).toBe(quarantineActor);
  expect(requested.at(-1)?.get("escalated")).toBe("true");
  expect(requested.at(-1)?.get("overdue")).toBe("false");
  await page.reload();
  await expect(form.getByLabel("Status")).toHaveValue("RESOLVED");
  await expect(form.getByLabel("Assignee")).toHaveValue(quarantineActor);
  await expect(resolved.getByRole("link", { name: "Closed after rerun", exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await form.getByRole("link", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\?view=closed$/);
  await expect(page.getByRole("region", { name: "Dismissed" })).toBeVisible();
});

test("[SC-QUA-058] treats repeated or invalid URL values as unset without forwarding unknown parameters", async ({
  page,
}) => {
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === membersApi,
    (route) => route.fulfill({ json: ok([]) }),
  );
  const requests: Array<Record<string, string>> = [];
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => {
      requests.push(Object.fromEntries(new URL(route.request().url()).searchParams));
      return route.fulfill({ json: paged([]) });
    },
  );
  await page.goto(
    quarantineDashboard +
      "?view=closed&status=ACTIVE&assigneeId=broken&escalated=true&escalated=false&overdue=false&projectId=foreign",
  );
  await expect(page.getByRole("link", { name: "Closed quarantines" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "Resolved" })).toContainText("No resolved quarantines.");
  await expect(page.getByRole("region", { name: "Dismissed" })).toContainText("No dismissed quarantines.");
  expect(requests).toHaveLength(2);
  expect(requests).toContainEqual({ status: "RESOLVED", overdue: "false" });
  expect(requests).toContainEqual({ status: "DISMISSED", overdue: "false" });
});

const quarantineBulkApi = quarantineListApi + "/bulk";

test("[SC-QUA-061] confirms a bulk resolve, shows partial outcomes, and reloads the first page", async ({ page }) => {
  await mockWorkspace(page, false, "MEMBER");
  await page.route(
    (url) => url.pathname === membersApi,
    (route) => route.fulfill({ json: ok([eligibleMember]) }),
  );
  const activeCursors: Array<string | null> = [];
  let submitted = false;
  let writes = 0;
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("status") === "INVESTIGATING") return route.fulfill({ json: paged([investigationRow]) });
      activeCursors.push(params.get("cursor"));
      return route.fulfill({
        json: submitted || params.has("cursor") ? paged([]) : paged([quarantineListRow], quarantineId),
      });
    },
  );
  await page.route(
    (url) => url.pathname === quarantineBulkApi,
    async (route) => {
      writes++;
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({
        quarantineIds: [quarantineId, investigationId],
        action: { status: "RESOLVED", note: "Verified by rerun" },
      });
      submitted = true;
      await route.fulfill({
        json: ok([
          { id: quarantineId, ok: true, status: "RESOLVED", assigneeId: null, changed: true },
          {
            id: investigationId,
            ok: false,
            error: { code: "CONFLICT", message: "This quarantine cannot make that transition." },
          },
        ]),
      });
    },
  );
  await page.goto(quarantineDashboard);
  const active = page.getByRole("region", { name: "Active" });
  await active.getByRole("checkbox", { name: "Select " + quarantineListRow.testCaseTitle }).check();
  await active.getByRole("button", { name: "Next page" }).click();
  await expect(active.getByText("Page 2", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select " + investigationRow.testCaseTitle }).press("Space");
  const form = page.getByRole("form", { name: "Bulk quarantine action" });
  await expect(form.getByRole("listitem").filter({ hasText: quarantineListRow.testCaseTitle })).toBeVisible();
  await expect(form.getByRole("listitem").filter({ hasText: investigationRow.testCaseTitle })).toBeVisible();
  await form.getByLabel("Action").selectOption("RESOLVED");
  await expect(form.getByRole("button", { name: "Apply to 2 quarantines" })).toBeDisabled();
  await form.getByLabel("Closing note").fill(" Verified by rerun ");
  expect(writes).toBe(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await form.getByRole("button", { name: "Apply to 2 quarantines" }).press("Enter");
  await expect(page.getByText("1 changed, 0 unchanged, 1 failed, 0 need verification.")).toBeFocused();
  await expect(
    page.getByText(investigationRow.testCaseTitle + ": This quarantine cannot make that transition."),
  ).toBeVisible();
  await expect(active.getByText("No active quarantines.")).toBeVisible();
  await expect(form).toHaveCount(0);
  expect(writes).toBe(1);
  expect(activeCursors).toEqual([null, quarantineId, null]);
});

test("[SC-QUA-062] resets bulk selection on filter changes and hides controls from Viewers and closed views", async ({
  page,
}) => {
  await mockWorkspace(page, false, "MEMBER");
  await page.route(
    (url) => url.pathname === membersApi,
    (route) => route.fulfill({ json: ok([eligibleMember]) }),
  );
  let writes = 0;
  await page.route(
    (url) => url.pathname === quarantineBulkApi,
    (route) => {
      writes++;
      return route.abort();
    },
  );
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => {
      const status = new URL(route.request().url()).searchParams.get("status");
      return route.fulfill({ json: paged([{ ...quarantineListRow, status }]) });
    },
  );
  await page.goto(quarantineDashboard);
  const active = page.getByRole("region", { name: "Active" });
  const selection = active.getByRole("checkbox");
  await selection.check();
  const filters = page.getByRole("form", { name: "Quarantine filters" });
  await filters.getByLabel("Status").selectOption("ACTIVE");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/\?status=ACTIVE$/);
  await expect(selection).not.toBeChecked();
  await expect(page.getByRole("form", { name: "Bulk quarantine action" })).toHaveCount(0);
  await page.getByRole("link", { name: "Closed quarantines" }).click();
  await expect(
    page
      .getByRole("region", { name: "Resolved" })
      .getByRole("link", { name: quarantineListRow.testCaseTitle, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await mockWorkspace(page, false, "VIEWER");
  await page.goto(quarantineDashboard + "?status=ACTIVE");
  await expect(active.getByRole("link", { name: quarantineListRow.testCaseTitle, exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  expect(writes).toBe(0);
});

test("[SC-QUA-063] offers eligible bulk assignees and clears stale UI when submission loses access", async ({
  page,
}) => {
  await mockWorkspace(page, false, "MEMBER");
  await page.route(
    (url) => url.pathname === membersApi,
    (route) =>
      route.fulfill({
        json: ok([eligibleMember, { ...eligibleMember, userId: orgId, name: "Lee Viewer", role: "VIEWER" }]),
      }),
  );
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => {
      const status = new URL(route.request().url()).searchParams.get("status");
      return route.fulfill({ json: paged(status === "ACTIVE" ? [quarantineListRow] : [investigationRow]) });
    },
  );
  await page.route(
    (url) => url.pathname === quarantineBulkApi,
    (route) => {
      expect(route.request().postDataJSON()).toEqual({
        quarantineIds: [quarantineId],
        action: { assigneeId: eligibleMember.userId },
      });
      return route.fulfill({
        status: 403,
        json: { success: false, error: { code: "FORBIDDEN", message: "Denied." } },
      });
    },
  );
  await page.goto(quarantineDashboard);
  await page.getByRole("checkbox", { name: "Select " + quarantineListRow.testCaseTitle }).check();
  const form = page.getByRole("form", { name: "Bulk quarantine action" });
  await form.getByLabel("Action").selectOption("assign");
  const assignee = form.getByLabel("New assignee");
  await expect(assignee.getByRole("option", { name: eligibleMember.name })).toBeAttached();
  await expect(assignee.getByRole("option", { name: "Lee Viewer" })).toHaveCount(0);
  await assignee.selectOption(eligibleMember.userId);
  await form.getByRole("button", { name: "Apply to 1 quarantine" }).click();
  await expect(page.getByText("This project is unavailable or you no longer have access.")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(form).toHaveCount(0);
  await expect(page.getByText(quarantineListRow.testCaseTitle)).toHaveCount(0);
});

const quarantineExportApi = quarantineListApi + "/export.csv";

test("[SC-QUA-066] a Viewer downloads the project CSV by keyboard without sending a list cursor", async ({ page }) => {
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === membersApi,
    (route) => route.fulfill({ json: ok([eligibleMember]) }),
  );
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      return route.fulfill({
        json: paged(
          params.has("cursor") ? [] : [{ ...quarantineListRow, status: params.get("status") }],
          params.has("cursor") ? null : quarantineId,
        ),
      });
    },
  );
  let requests = 0;
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const csv = '"id","status"\r\n"test","RESOLVED"\r\n';
  await page.route(
    (url) => url.pathname === quarantineExportApi,
    async (route) => {
      requests++;
      expect(route.request().method()).toBe("GET");
      expect(new URL(route.request().url()).search).toBe("?status=RESOLVED&overdue=false");
      await pending;
      await route.fulfill({
        contentType: "text/csv; charset=utf-8",
        headers: { "content-disposition": 'attachment; filename="ignored.txt"' },
        body: csv,
      });
    },
  );
  await page.goto(quarantineDashboard + "?view=closed&status=RESOLVED&overdue=false");
  const resolved = page.getByRole("region", { name: "Resolved" });
  await resolved.getByRole("button", { name: "Next page" }).click();
  await expect(resolved.getByText("Page 2", { exact: true })).toBeVisible();
  const button = page.getByRole("button", { name: "Download quarantine CSV" });
  await expect(button).toBeVisible();
  const received = page.waitForEvent("download");
  try {
    await button.press("Enter");
    await expect(button).toBeDisabled();
    await expect(page.getByText("Preparing CSV…")).toBeVisible();
  } finally {
    release();
  }
  const download = await received;
  expect(download.suggestedFilename()).toBe("quarantines.csv");
  expect(await readFile(await download.path(), "utf8")).toBe(csv);
  await expect(page.getByText("CSV download started.")).toBeVisible();
  await expect(button).toBeEnabled();
  expect(requests).toBe(1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("[SC-QUA-067] prompts for narrower CSV filters, then hides project data if access is lost", async ({ page }) => {
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === membersApi,
    (route) => route.fulfill({ json: ok([eligibleMember]) }),
  );
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => {
      const status = new URL(route.request().url()).searchParams.get("status");
      return route.fulfill({ json: paged([{ ...quarantineListRow, status }]) });
    },
  );
  const requests: string[] = [];
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.route(
    (url) => url.pathname === quarantineExportApi,
    (route) => {
      const search = new URL(route.request().url()).search;
      requests.push(search);
      const code = search ? "FORBIDDEN" : "PAYLOAD_TOO_LARGE";
      return route.fulfill({
        status: search ? 403 : 413,
        json: { success: false, error: { code, message: "Rejected." } },
      });
    },
  );
  await page.goto(quarantineDashboard);
  const button = page.getByRole("button", { name: "Download quarantine CSV" });
  await expect(page.getByText("Without a status filter, the CSV includes open and closed quarantines.")).toBeVisible();
  await button.click();
  const tooLarge = page
    .getByRole("alert")
    .filter({ hasText: "Too many quarantines to export. Narrow the filters and try again." });
  await expect(tooLarge).toBeVisible();
  await expect(button).toBeEnabled();
  const form = page.getByRole("form", { name: "Quarantine filters" });
  await form.getByLabel("Status").selectOption("ACTIVE");
  await form.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/\?status=ACTIVE$/);
  await expect(tooLarge).toHaveCount(0);
  await button.click();
  await expect(page.getByText("This project is unavailable or you no longer have access.")).toBeVisible();
  await expect(button).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Active" })).toHaveCount(0);
  expect(requests).toEqual(["", "?status=ACTIVE"]);
  expect(downloads).toBe(0);
});

const quarantineRecordHistory = quarantineDashboard + "/" + quarantineId;
const olderActivityId = "01950000-0000-7000-8000-000000000226";

test("[SC-QUA-068] opens the selected archived record and pages its transitions without substituting the active record", async ({
  page,
}) => {
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === membersApi,
    (route) => route.fulfill({ json: ok([eligibleMember]) }),
  );
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => {
      const status = new URL(route.request().url()).searchParams.get("status");
      const archived = {
        ...quarantineListRow,
        testCaseTitle: "Archived checkout",
        status: "RESOLVED",
        closedAt: startedAt,
      };
      return route.fulfill({ json: paged(status === "RESOLVED" ? [archived] : []) });
    },
  );
  const queries: Array<string | null> = [];
  let otherRecord = 0;
  await page.route(
    (url) => url.pathname === quarantineListApi + "/" + investigationId,
    (route) => {
      otherRecord++;
      return route.fulfill({
        json: {
          ...ok({ ...quarantineFixture, id: investigationId, reason: "New open quarantine", status: "ACTIVE" }),
          meta: { cursor: null, limit: 20 },
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === quarantineApi,
    (route) => {
      const cursor = new URL(route.request().url()).searchParams.get("cursor");
      queries.push(cursor);
      return route.fulfill({
        json: {
          ...ok({
            ...quarantineFixture,
            transitions: cursor ? quarantineFixture.transitions.slice(1) : quarantineFixture.transitions.slice(0, 1),
          }),
          meta: { cursor: cursor ? null : olderActivityId, limit: 20 },
        },
      });
    },
  );
  await page.goto(quarantineDashboard + "?view=closed");
  await expect(page.getByRole("link", { name: "Archived checkout", exact: true })).toHaveAttribute("href", casePath);
  const link = page.getByRole("link", { name: "View quarantine history for Archived checkout" });
  await expect(link).toHaveAttribute("href", quarantineRecordHistory);
  await link.press("Enter");
  await expect(page.getByRole("heading", { name: "Quarantine history" })).toBeVisible();
  await expect(page.getByText(quarantineFixture.reason, { exact: true })).toBeVisible();
  await expect(page.getByText("New open quarantine")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View test case" })).toHaveAttribute("href", casePath);
  await expect(
    page.getByRole("list", { name: "Quarantine activity" }).getByText("<i>Fixed the race.</i>"),
  ).toBeVisible();
  await expect(page.getByRole("list", { name: "Quarantine activity" }).locator("i")).toHaveCount(0);
  await page.getByRole("button", { name: "Older activity" }).press("Enter");
  await expect(page.getByRole("list", { name: "Quarantine activity" }).getByText("Quarantine opened")).toBeVisible();
  await page.getByRole("button", { name: "Newer activity" }).click();
  await expect(
    page.getByRole("list", { name: "Quarantine activity" }).getByText("<i>Fixed the race.</i>"),
  ).toBeVisible();
  expect(queries).toEqual([null, olderActivityId, null]);
  expect(otherRecord).toBe(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("[SC-QUA-069] rejects wrong-record history and hides the selected record on later access loss", async ({
  page,
}) => {
  await mockWorkspace(page);
  let reads = 0;
  await page.route(
    (url) => url.pathname === quarantineApi,
    (route) => {
      reads++;
      if (reads === 1)
        return route.fulfill({
          json: {
            ...ok({ ...quarantineFixture, id: investigationId, reason: "Unexpected record reason" }),
            meta: { cursor: null, limit: 20 },
          },
        });
      if (reads === 2)
        return route.fulfill({
          json: { ...quarantineResponse, meta: { cursor: olderActivityId, limit: 20 } },
        });
      return route.fulfill({ status: 403, json: { success: false, error: { code: "FORBIDDEN", message: "Denied." } } });
    },
  );
  await page.goto(quarantineRecordHistory);
  await expect(page.getByRole("heading", { name: "Quarantine history" })).toBeVisible();
  await expect(page.getByText("Couldn’t load quarantine history.")).toBeVisible();
  await expect(page.getByText("Unexpected record reason")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry quarantine history" }).click();
  await expect(page.getByText(quarantineFixture.reason, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Older activity" }).click();
  await expect(page.getByText("This quarantine is unavailable or you no longer have access.")).toBeVisible();
  await expect(page.getByText(quarantineFixture.reason, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View test case" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to quarantine dashboard" })).toHaveAttribute(
    "href",
    quarantineDashboard,
  );
  expect(reads).toBeGreaterThanOrEqual(3);
});

const quarantineMetricsApi = quarantineListApi + "/metrics";

test("[SC-QUA-075] a Viewer sees quarantine health numbers, with dashes where nothing has closed yet", async ({
  page,
}) => {
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => route.fulfill({ json: paged([]) }),
  );
  let reads = 0;
  await page.route(
    (url) => url.pathname === quarantineMetricsApi,
    (route) => {
      reads++;
      return route.fulfill({
        json: ok(
          reads === 1
            ? {
                ...emptyMetrics,
                openCount: 3,
                escalatedOpenCount: 2,
                overdueOpenCount: 1,
                resolvedCount: 3,
                dismissedCount: 1,
                mttrMs: 9 * 86_400_000,
                meanTimeToDismissMs: 30 * 86_400_000,
                resolutionRate: 0.75,
                resolvedWithinSlaRate: 0.6667,
              }
            : { ...emptyMetrics, openCount: 1 },
        ),
      });
    },
  );
  await page.goto(quarantineDashboard);
  const health = page.getByRole("region", { name: "Quarantine health" });
  const value = (term: string) =>
    health
      .locator("dl > div")
      .filter({ has: page.getByText(term, { exact: true }) })
      .getByRole("definition");
  await expect(value("Open")).toHaveText("3");
  await expect(value("Escalated")).toHaveText("2");
  await expect(value("Overdue")).toHaveText("1");
  await expect(value("Mean time to resolve")).toHaveText("9 days");
  await expect(value("Resolved within SLA")).toHaveText("67%");
  await expect(value("Resolved, not dismissed")).toHaveText("75%");
  await expect(health.getByText("Dismissed ones don’t count toward time to resolve.", { exact: false })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(async () => {
    document.documentElement.classList.add("dark");
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.reload();
  await expect(value("Open")).toHaveText("1");
  await expect(value("Mean time to resolve")).toHaveText("—");
  await expect(value("Resolved within SLA")).toHaveText("—");
  await expect(health.getByText("No resolved quarantines yet, so there is no time to resolve.")).toBeVisible();
});

test("[SC-QUA-076] a health read failure leaves the lists usable, and lost access hides the project", async ({
  page,
}) => {
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === quarantineListApi,
    (route) => route.fulfill({ json: paged([quarantineListRow]) }),
  );
  let reads = 0;
  await page.route(
    (url) => url.pathname === quarantineMetricsApi,
    (route) => {
      reads++;
      if (reads === 1)
        return route.fulfill({ status: 500, json: { success: false, error: { code: "INTERNAL", message: "No." } } });
      if (reads === 2) return route.fulfill({ json: ok({ ...emptyMetrics, openCount: 1 }) });
      return route.fulfill({ status: 404, json: { success: false, error: { code: "NOT_FOUND", message: "No." } } });
    },
  );
  await page.goto(quarantineDashboard);
  const health = page.getByRole("region", { name: "Quarantine health" });
  await expect(health.getByText("Couldn’t load quarantine health.")).toBeVisible();
  const active = page.getByRole("region", { name: "Active" });
  await expect(active.getByRole("link", { name: quarantineListRow.testCaseTitle, exact: true })).toBeVisible();
  await health.getByRole("button", { name: "Retry quarantine health" }).click();
  await expect(health.getByText("No resolved quarantines yet, so there is no time to resolve.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("This project is unavailable or you no longer have access.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Quarantine health" })).toHaveCount(0);
  await expect(page.getByText(quarantineListRow.testCaseTitle, { exact: true })).toHaveCount(0);
  expect(reads).toBeGreaterThanOrEqual(3);
});

test("[SC-QUA-013] shows failures of quarantined tests apart from new failures", async ({ page }) => {
  await mockWorkspace(page, true);
  const knownRun = {
    ...run,
    expectedTestCount: 3,
    counters: { total: 3, passed: 0, failed: 3, skipped: 0, flaky: 0, quarantinedFailed: 2 },
  };
  const newFailure = result("new-failure", "Rejects expired cards", "FAILED");
  const knownFailure = { ...result("known-failure", "Loads saved cards", "FAILED"), isQuarantined: true };
  await page.route(
    (url) => url.pathname === runsApi,
    (route) => route.fulfill({ json: paged([knownRun]) }),
  );
  await page.route(
    (url) => url.pathname === summaryApi,
    (route) => route.fulfill({ json: ok(knownRun) }),
  );
  await page.route(
    (url) => url.pathname === resultsApi,
    (route) => route.fulfill({ json: paged([newFailure, knownFailure]) }),
  );

  await page.goto("/runs");
  await expect(page.getByText(/1 new, 2 known \(quarantined\)/u).first()).toBeVisible();
  await page.getByRole("link", { name: "Run #12" }).click();
  await expect(page.getByRole("heading", { name: "Run #12" })).toBeVisible();
  await expect(page.getByText("0 passed · 1 new, 2 known (quarantined) · 0 flaky · 0 skipped")).toBeVisible();
  const known = page.getByRole("listitem").filter({ hasText: knownFailure.title });
  await expect(known.getByText("Known failure (quarantined)")).toBeVisible();
  const fresh = page.getByRole("listitem").filter({ hasText: newFailure.title });
  await expect(fresh.getByText("Known failure (quarantined)")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("[SC-DASH-002] windows large runs and filters from the first cursor", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === summaryApi,
    (route) => route.fulfill({ json: ok(run) }),
  );
  await page.route(
    (url) => url.pathname === resultsApi,
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("status") === "FAILED" && !params.has("cursor"))
        return route.fulfill({ json: paged([result("fail", "Only failure", "FAILED")]) });
      return route.fulfill({
        json: paged(
          Array.from({ length: 10000 }, (_, i) => ({
            ...result("r" + i, "Synthetic test " + i, "PASSED"),
            testCaseId: linkedCaseId,
          })),
        ),
      });
    },
  );
  await page.goto(runPath);
  const list = page.getByRole("list", { name: "Test results" });
  await expect(list.getByRole("listitem").first()).toHaveAttribute("aria-setsize", "10000");
  expect(await list.getByRole("listitem").count()).toBeLessThan(60);
  await list.getByRole("link").first().focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press("Tab");
  await expect(page.getByText("Synthetic test 20", { exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByText("Synthetic test 19", { exact: true })).toBeFocused();
  await page.getByLabel("Result status").selectOption("FAILED");
  await expect(page.getByText("Only failure")).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(1);
});

test("[SC-DASH-002] keeps focus after live insertion and restarts filtered pagination", async ({ page }) => {
  await mockWorkspace(page);
  await page.route("**/api/v1/realtime/ticket", (route) =>
    route.fulfill({ json: { ticket: "r".repeat(43), expiresAt: "2030-01-01T00:00:00.000Z" } }),
  );
  let send: ((type: string, body: unknown) => void) | undefined;
  const subscriptions: unknown[] = [];
  await page.routeWebSocket(/\/socket\.io\/?\?/, (ws) => {
    ws.onMessage((packet) => {
      if (typeof packet !== "string") return;
      if (packet.startsWith("40")) ws.send('40{"sid":"detail"}');
      const request = /^42(\d+)(\[.*\])$/.exec(packet);
      if (!request?.[2]) return;
      subscriptions.push(JSON.parse(request[2]) as unknown);
      ws.send(`43${request[1]}[{"ok":true}]`);
      send = (type, body) => ws.send(`42${JSON.stringify([type, body])}`);
    });
    ws.send('0{"sid":"engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
  });

  let inserted = false;
  const rows = Array.from({ length: 101 }, (_, i) => ({
    ...result("row" + i, "Case " + i, "PASSED"),
    testCaseId: linkedCaseId,
  }));
  await page.route(
    (u) => u.pathname === summaryApi,
    (r) => r.fulfill({ json: ok(run) }),
  );
  await page.route(
    (u) => u.pathname === resultsApi,
    (r) => {
      const params = new URL(r.request().url()).searchParams;
      if (params.has("status") && !params.has("cursor")) return r.fulfill({ json: paged([]) });
      const current = inserted ? [{ ...rows[0], id: "new", title: "Live insertion" }, ...rows] : rows;
      return r.fulfill({
        json: params.has("cursor") ? paged(current.slice(100)) : paged(current.slice(0, 100), "more"),
      });
    },
  );
  await page.goto(runPath);
  const list = page.getByRole("list", { name: "Test results" });
  await expect(list.getByRole("listitem")).toHaveCount(100);
  await page.getByRole("button", { name: "Load more results" }).click();
  await page.getByRole("button", { name: "Show all loaded tests" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(101);
  await page.getByRole("button", { name: "Use scrolling list" }).click();
  await expect.poll(() => subscriptions.length).toBeGreaterThan(0);
  const first = page.getByText("Case 0", { exact: true });
  await first.focus();
  if (!send) throw new Error("No subscription");
  inserted = true;
  send("run:progress", {
    type: "run:progress",
    eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
    version: 1,
    occurredAt: startedAt,
    orgId,
    projectId: linkedProject,
    payload: { runId, counters: { ...run.counters, total: 102 }, results: [] },
  });

  await expect(page.getByText("Live insertion")).toBeVisible();
  await expect(first).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByLabel("Result status").selectOption("FAILED");
  await expect(page.getByText("No matching results")).toBeVisible();
});
