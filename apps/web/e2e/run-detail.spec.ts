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

async function mockWorkspace(page: Page, linkedProjectFirst = false) {
  const web = project(listProject, "Web", "web");
  const service = project(linkedProject, "Service", "service");
  await page.route("**/api/v1/orgs", (route) =>
    route.fulfill({
      json: ok([
        { id: orgId, name: "Example Org", slug: "example", planTier: "FREE", role: "VIEWER", createdAt: startedAt },
      ]),
    }),
  );
  await page.route("**/api/v1/orgs/" + orgId + "/projects", (route) =>
    route.fulfill({
      json: ok(linkedProjectFirst ? [service, web] : [web, service]),
    }),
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
  await page.getByRole("button", { name: "Load more results" }).click();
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
