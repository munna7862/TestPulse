import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { expect, test, type Page, type WebSocket } from "@playwright/test";
import {
  ResultsBatchResponseSchema,
  OrgListResponseSchema,
  ProjectListResponseSchema,
  RunRealtimeEventSchema,
  StartRunResponseSchema,
  type RunRealtimeEvent,
  type ResultsBatchBody,
} from "@testpulse/shared";

const batchSize = 1_000;
const batches = 10;
const total = batchSize * batches;
const stallBudgetMs = 200;
const root = new URL("../../../", import.meta.url);
type ProgressEvent = Extract<RunRealtimeEvent, { type: "run:progress" }>;

type Measurement = {
  elapsedMs: number;
  longTasks: number[];
  frameGaps: number[];
  hidden: boolean;
  windowedSamples: number;
  maxWindowedRows: number;
  missingWindowSamples: number;
};
declare global {
  interface Window {
    dashboardMeasurement?: () => Promise<Measurement>;
    dashboardObserveWindow?: boolean;
  }
}

async function startMeasurement(page: Page) {
  await page.evaluate(() => {
    if (!PerformanceObserver.supportedEntryTypes.includes("longtask")) {
      throw new Error("Chromium Long Tasks API unavailable");
    }
    if (window.dashboardMeasurement || document.visibilityState !== "visible") {
      throw new Error("Measurement requires a fresh, visible document");
    }
    const tasks: PerformanceEntry[] = [];
    const observer = new PerformanceObserver((entries) => tasks.push(...entries.getEntries()));
    observer.observe({ type: "longtask", buffered: true });
    const start = performance.now();
    const frameGaps: number[] = [];
    let lastFrame = start;
    let hidden = false;
    let windowedSamples = 0;
    let maxWindowedRows = 0;
    let missingWindowSamples = 0;
    const onVisibility = () => {
      hidden ||= document.visibilityState !== "visible";
    };
    document.addEventListener("visibilitychange", onVisibility);
    let frame = requestAnimationFrame(function sample() {
      const now = performance.now();
      frameGaps.push(now - lastFrame);
      lastFrame = now;
      if (window.dashboardObserveWindow) {
        const list = document.querySelector("ul[aria-labelledby='run-results-heading']");
        const rows = list?.childElementCount ?? 0;
        windowedSamples++;
        maxWindowedRows = Math.max(maxWindowedRows, rows);
        if (rows === 0) missingWindowSamples++;
      }
      frame = requestAnimationFrame(sample);
    });
    window.dashboardMeasurement = async () => {
      // Give the final render and pending observer notifications a chance to run.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const end = performance.now();
      tasks.push(...observer.takeRecords());
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", onVisibility);
      delete window.dashboardMeasurement;
      delete window.dashboardObserveWindow;
      return {
        elapsedMs: end - start,
        longTasks: tasks
          .filter((entry) => entry.startTime < end && entry.startTime + entry.duration > start)
          .map((entry) => entry.duration),
        frameGaps,
        hidden: hidden || document.visibilityState !== "visible",
        windowedSamples,
        maxWindowedRows,
        missingWindowSamples,
      };
    };
  });
}

async function stopMeasurement(page: Page): Promise<Measurement> {
  return page.evaluate(async () => {
    if (!window.dashboardMeasurement) throw new Error("Measurement was reset or not started");
    return window.dashboardMeasurement();
  });
}

function max(values: number[]) {
  return values.reduce((result, value) => Math.max(result, value), 0);
}

function p95(values: number[]) {
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] ?? 0;
}

function withinBudget(measurement: Measurement) {
  return max(measurement.longTasks) <= stallBudgetMs;
}

function validateMeasurement(measurement: Measurement) {
  expect(measurement.hidden, "the observed document stayed visible").toBe(false);
  expect(measurement.frameGaps.length, "the browser actually produced animation frames").toBeGreaterThan(1);
  expect(measurement.elapsedMs).toBeGreaterThan(0);
  expect([...measurement.longTasks, ...measurement.frameGaps].every((n) => Number.isFinite(n) && n >= 0)).toBe(true);
}

function observeSocket(page: Page, host: string) {
  let selected: WebSocket | undefined;
  let joinId: string | undefined;
  let joined = false;
  let invalid = false;
  let closed = false;
  let projectId: string | undefined;
  const events: ProgressEvent[] = [];
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).host !== host) return;
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") return;
      const join = /^42(\d+)\["join:project",/.exec(payload);
      if (!join) return;
      if (selected) {
        invalid = true;
        return;
      }
      selected = socket;
      joinId = join[1];
      try {
        const frame: unknown = JSON.parse(payload.slice(2 + (joinId?.length ?? 0)));
        const request: unknown = Array.isArray(frame) ? frame[1] : null;
        if (request && typeof request === "object" && "projectId" in request && typeof request.projectId === "string") {
          projectId = request.projectId;
        } else {
          invalid = true;
        }
      } catch {
        invalid = true;
      }
    });
    socket.on("framereceived", ({ payload }) => {
      if (socket !== selected || typeof payload !== "string") return;
      if (joinId && payload === `43${joinId}[{"ok":true}]`) joined = true;
      if (!payload.startsWith('42["run:progress",')) return;
      try {
        const frame: unknown = JSON.parse(payload.slice(2));
        const event = RunRealtimeEventSchema.safeParse(Array.isArray(frame) ? frame[1] : null);
        if (!joined || !event.success || event.data.type !== "run:progress") {
          invalid = true;
          return;
        }
        events.push(event.data);
      } catch {
        invalid = true;
      }
    });
    socket.on("close", () => {
      if (socket === selected) closed = true;
    });
    socket.on("socketerror", () => {
      if (socket === selected) invalid = true;
    });
  });
  return {
    ready: () => joined,
    project: () => projectId,
    healthy: () => joined && !closed && !invalid,
    events,
  };
}

async function visibleResultsMatch(page: Page, events: ProgressEvent[], batch: number) {
  const expected = new Map(
    events.flatMap((event) => event.payload.results.map((row) => [row.title, row.testCaseId] as const)),
  );
  const wanted = new Set(events[batch]?.payload.results.map((row) => row.title) ?? []);
  const rows = await page
    .getByRole("list", { name: "Test results" })
    .getByRole("listitem")
    .evaluateAll((items) =>
      items.map((item) => {
        const link = item.querySelector("a");
        return { title: link?.textContent?.trim() ?? "", caseId: link?.getAttribute("href")?.split("/").at(-1) ?? "" };
      }),
    );
  return (
    rows.length > 0 &&
    rows.length < 100 &&
    new Set(rows.map((row) => row.caseId)).size === rows.length &&
    rows.every((row) => expected.get(row.title) === row.caseId) &&
    rows.some((row) => wanted.has(row.title))
  );
}

function loopbackOrigin(value: string | undefined) {
  const url = new URL(value ?? "invalid");
  if (
    url.protocol !== "http:" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.href !== url.origin + "/" ||
    !url.port
  ) {
    throw new Error("Dashboard benchmark requires explicit loopback origins");
  }
  return url;
}

function assertTestServices() {
  const database = new URL(process.env.DATABASE_URL ?? "invalid");
  const redis = new URL(process.env.REDIS_URL ?? "invalid");
  if (
    process.env.TESTPULSE_DASHBOARD_STREAM !== "1" ||
    process.env.NODE_ENV !== "test" ||
    !["postgres:", "postgresql:"].includes(database.protocol) ||
    !["localhost", "127.0.0.1"].includes(database.hostname) ||
    database.pathname !== "/testpulse_test" ||
    database.search ||
    database.hash ||
    redis.protocol !== "redis:" ||
    !["localhost", "127.0.0.1"].includes(redis.hostname) ||
    redis.username ||
    redis.password ||
    redis.search ||
    redis.hash ||
    !["", "/"].includes(redis.pathname)
  ) {
    throw new Error("Dashboard benchmark requires opt-in, fresh disposable loopback test services");
  }
}

async function createOrgAndProject(page: Page, email: string, verificationTokens: Map<string, string>) {
  const password = randomUUID();
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Dashboard Benchmark");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await expect.poll(() => verificationTokens.has(email)).toBe(true);
  await page.goto("/verify-email");
  await page.getByLabel("Verification token").fill(verificationTokens.get(email) ?? "");
  await page.getByRole("button", { name: "Verify email" }).click();
  await page.getByRole("link", { name: "Continue to Sign in" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login");
  await page.goto("/runs");
  const orgName = "Dashboard Benchmark " + randomUUID().slice(0, 8);
  const switcher = page.getByRole("button", { name: "Switch organization or project" });
  await switcher.click();
  await page.getByRole("menuitem", { name: "New organization" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Organization name").fill(orgName);
  await dialog.getByRole("button", { name: "Create organization" }).click();
  await expect(switcher).toContainText(orgName);
  await switcher.click();
  await page.getByRole("menuitem", { name: "New project" }).click();
  await dialog.getByLabel("Project name").fill("Stream Checks");
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(switcher).toContainText("Stream Checks");
  // Establish identity independently of which project the socket requests.
  const orgResponse = await page.request.get("/api/v1/orgs");
  expect(orgResponse.status()).toBe(200);
  const org = OrgListResponseSchema.parse(await orgResponse.json()).data.find((entry) => entry.name === orgName);
  if (!org) throw new Error("New benchmark organization not found");
  const projectResponse = await page.request.get("/api/v1/orgs/" + org.id + "/projects");
  expect(projectResponse.status()).toBe(200);
  const project = ProjectListResponseSchema.parse(await projectResponse.json()).data.find(
    (entry) => entry.name === "Stream Checks",
  );
  if (!project) throw new Error("New benchmark project not found");
  await page.goto("/settings/api-keys");
  await page.getByRole("button", { name: "Generate API key" }).click();
  await dialog.getByLabel("Key name").fill("Isolated dashboard benchmark");
  await dialog.getByRole("button", { name: "Create API key" }).click();
  await expect(dialog.getByRole("heading", { name: "Copy your new API key" })).toBeVisible();
  const key = await dialog.locator("code").first().textContent();
  if (!key?.trim()) throw new Error("Fixture API key not created");
  await page.keyboard.press("Escape");
  return { key: key.trim(), orgId: org.id, projectId: project.id };
}

test.use({ trace: "off", screenshot: "off", video: "off" });

test("Long Tasks threshold detects a deliberately blocking browser task", async ({ page }) => {
  await page.goto("about:blank");
  await page.setContent('<button type="button">Block briefly</button><p role="status">Ready</p>');
  await page.evaluate(() => {
    document.querySelector("button")?.addEventListener("click", () => {
      const start = performance.now();
      while (performance.now() - start < 250) {
        // Deliberate blocking work in a normal browser input task. DevTools
        // Runtime.evaluate itself is not a reliable Long Tasks stimulus.
      }
      const status = document.querySelector("[role='status']");
      if (status) status.textContent = "Done";
    });
  });
  await startMeasurement(page);
  await page.getByRole("button", { name: "Block briefly" }).click();
  await expect(page.getByRole("status")).toHaveText("Done");
  await new Promise((resolve) => setTimeout(resolve, 500));
  const result = await stopMeasurement(page);
  validateMeasurement(result);
  console.info("[dashboard-negative-control] " + JSON.stringify({ maxLongTaskMs: max(result.longTasks) }));
  expect(withinBudget(result), "a >200 ms browser task must not pass the acceptance gate").toBe(false);
});

test("[SC-DASH-001] a live run renders 10000 authenticated results with a virtualized list and no task over 200 ms", async ({
  page,
  baseURL,
  browser,
}) => {
  test.setTimeout(180_000);
  assertTestServices();
  const apiUrl = loopbackOrigin(process.env.API_INTERNAL_URL);
  const webUrl = loopbackOrigin(baseURL);
  if (apiUrl.origin !== process.env.NEXT_PUBLIC_SOCKET_URL) throw new Error("Mismatched socket origin");
  const email = `journey-owner-${randomUUID()}@example.test`;
  const verificationTokens = new Map<string, string>();
  const api = fork(fileURLToPath(new URL("apps/api/test/fixtures/reporter-journey-server.ts", root)), {
    cwd: fileURLToPath(new URL("apps/api", root)),
    execArgv: ["--import", "tsx"],
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TMPDIR: process.env.TMPDIR,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      NODE_ENV: "test",
      HOST: apiUrl.hostname,
      PORT: apiUrl.port,
      WEB_ORIGIN: webUrl.origin,
      DATABASE_URL: process.env.DATABASE_URL,
      REDIS_URL: process.env.REDIS_URL,
    },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  let ready = false;
  api.on("message", (message: unknown) => {
    if (!message || typeof message !== "object" || !("kind" in message)) return;
    if (message.kind === "ready") ready = true;
    if (
      message.kind === "verification" &&
      "to" in message &&
      message.to === email &&
      "token" in message &&
      typeof message.token === "string"
    ) {
      verificationTokens.set(email, message.token);
    }
  });
  const exit = once(api, "exit").catch(() => undefined);
  try {
    await expect.poll(() => ready || api.exitCode !== null, { timeout: 15_000 }).toBe(true);
    expect(ready, "isolated real API fixture ready").toBe(true);
    const { key, orgId, projectId } = await createOrgAndProject(page, email, verificationTokens);
    async function send(path: string, body: unknown, status: number) {
      const response = await fetch(apiUrl.origin + "/api/v1/ingest/runs" + path, {
        method: "POST",
        headers: { authorization: "Bearer " + key, "content-type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
      expect(response.status, "authenticated ingestion HTTP status").toBe(status);
      return response.json() as Promise<unknown>;
    }
    const { data: started } = StartRunResponseSchema.parse(
      await send(
        "",
        {
          externalRunId: "dashboard-" + randomUUID(),
          branch: "main",
          commitSha: "abcdef0",
          ciProvider: "local",
          shardIndex: 1,
          shardTotal: 1,
          expectedTestCount: total,
          runner: { name: "playwright" },
          reporterVersion: "1",
          startedAt: new Date().toISOString(),
        },
        201,
      ),
    );
    const dashboard = new URL(started.dashboardUrl);
    expect(dashboard.origin).toBe(webUrl.origin);
    expect(dashboard.pathname).toMatch(/^\/o\/[^/]+\/p\/[^/]+\/runs\/\d+$/u);
    const live = observeSocket(page, apiUrl.host);
    await page.goto(dashboard.href);
    await expect(page.getByRole("heading", { name: "Run #" + started.runNumber })).toBeVisible();
    await expect(page.getByText("0 of 10000 reported", { exact: true })).toBeVisible();
    await expect.poll(live.ready).toBe(true);
    expect(live.project()).toBe(projectId);
    await expect(page.getByRole("status").filter({ hasText: /^Live$/u })).toBeVisible();
    let navigations = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) navigations++;
    });
    const expectedTitles = new Set<string>();
    const httpMs: number[] = [];
    const resultList = page.getByRole("list", { name: "Test results" });
    const windowToggle = page.getByRole("button", { name: "Show all loaded tests" });
    await startMeasurement(page);
    for (let batch = 0; batch < batches; batch++) {
      const results: ResultsBatchBody["results"] = Array.from({ length: batchSize }, (_, i) => {
        const title = "Dashboard synthetic case " + (batch * batchSize + i);
        expectedTitles.add(title);
        return {
          filePath: "tests/dashboard-stream.spec.ts",
          titlePath: [title],
          runnerProject: "chromium",
          status: "passed",
          retryCount: 0,
          durationMs: 20,
        };
      });
      const start = performance.now();
      const reply = ResultsBatchResponseSchema.parse(
        await send(
          "/" + started.runId + "/results",
          {
            batchId: randomUUID(),
            shardIndex: 1,
            results,
          },
          200,
        ),
      );
      httpMs.push(performance.now() - start);
      expect(reply.data.accepted).toBe(batchSize);
      expect(reply.data.counters.total).toBe((batch + 1) * batchSize);
      if (batch === 0) {
        // Exercise real pagination during the measured live run; then keep
        // the windowed view open while the remaining nine batches arrive.
        await expect(page.getByText("1000 of 10000 reported", { exact: true })).toBeVisible();
        const more = page.getByRole("button", { name: "Load more results" });
        for (const count of [50, 75, 100, 125]) {
          await expect(more).toBeEnabled();
          await more.press("Enter");
          await expect(page.getByRole("status").filter({ hasText: `${count} test results loaded.` })).toHaveCount(1);
        }
        await expect(windowToggle).toBeVisible();
        await expect(page.getByText("125 loaded", { exact: true })).toBeVisible();
        await expect
          .poll(async () => {
            const n = await resultList.getByRole("listitem").count();
            return n > 0 && n < 100;
          })
          .toBe(true);
        await expect.poll(() => live.events.length).toBe(1);
        await expect.poll(() => visibleResultsMatch(page, live.events, 0)).toBe(true);
        await page.evaluate(() => {
          window.dashboardObserveWindow = true;
        });
      }
    }
    await expect.poll(() => live.events.length, { timeout: 15_000 }).toBe(batches);
    await expect(page.getByText("10000 of 10000 reported", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("10000 passed · 0 failed · 0 flaky · 0 skipped", { exact: true })).toBeVisible();
    await expect(windowToggle).toBeVisible();
    await expect(page.getByText("125 loaded", { exact: true })).toBeVisible();
    await expect
      .poll(async () => {
        const n = await resultList.getByRole("listitem").count();
        return n > 0 && n < 100;
      })
      .toBe(true);
    await resultList.evaluate((list) => list.parentElement?.scrollTo({ top: 0 }));
    await expect.poll(() => visibleResultsMatch(page, live.events, batches - 1)).toBe(true);
    // Bound the tail to expose pending render/observer work and unexpected duplicate events.
    await new Promise((resolve) => setTimeout(resolve, 500));
    const measured = await stopMeasurement(page);
    validateMeasurement(measured);
    expect(measured.windowedSamples).toBeGreaterThan(1);
    expect(measured.missingWindowSamples).toBe(0);
    expect(measured.maxWindowedRows).toBeGreaterThan(0);
    expect(measured.maxWindowedRows).toBeLessThan(100);
    expect(navigations).toBe(0);
    await expect(page).toHaveURL(dashboard.href);
    expect(live.healthy(), "no reconnect, disconnect, invalid frame or fallback").toBe(true);
    await expect(page.getByRole("status").filter({ hasText: /^Live$/u })).toBeVisible();
    expect(live.events).toHaveLength(batches);
    expect(new Set(live.events.map((event) => event.eventId)).size).toBe(batches);
    expect(live.events.map((event) => event.payload.counters.total)).toEqual(
      Array.from({ length: batches }, (_, i) => (i + 1) * batchSize),
    );
    const deliveredTitles = new Set<string>();
    const deliveredCases = new Set<string>();
    for (const event of live.events) {
      expect(event.projectId).toBe(projectId);
      expect(event.orgId).toBe(orgId);
      expect(event.payload.runId).toBe(started.runId);
      expect(event.payload.expectedTestCount).toBe(total);
      expect(event.payload.results).toHaveLength(batchSize);
      for (const result of event.payload.results) {
        deliveredTitles.add(result.title);
        deliveredCases.add(result.testCaseId);
        if (result.status !== "PASSED" || result.durationMs !== 20)
          throw new Error("Unexpected delivered result shape");
      }
    }
    expect(deliveredTitles.size).toBe(total);
    expect(deliveredCases.size).toBe(total);
    expect([...deliveredTitles].every((title) => expectedTitles.has(title))).toBe(true);
    console.info(
      "[SC-DASH-001] " +
        JSON.stringify({
          browser: browser.version(),
          batchCount: batches,
          results: deliveredCases.size,
          renderedRows: await resultList.getByRole("listitem").count(),
          maxSampledWindowedRows: measured.maxWindowedRows,
          windowedSamples: measured.windowedSamples,
          elapsedMs: measured.elapsedMs,
          longTaskCount: measured.longTasks.length,
          maxLongTaskMs: max(measured.longTasks),
          p95LongTaskMs: p95(measured.longTasks),
          frameCount: measured.frameGaps.length,
          maxFrameGapMs: max(measured.frameGaps),
          p95FrameGapMs: p95(measured.frameGaps),
          httpMs,
        }),
    );
    expect(withinBudget(measured), "no observed main-thread long task above 200 ms").toBe(true);
  } finally {
    if (api.exitCode === null) api.kill("SIGKILL");
    await exit;
  }
});
