import { expect, test, type Page } from "@playwright/test";

// FR-UX-04: a screen reader hears a running run's progress at most every 10 seconds, and its outcome at once.
const orgId = "01950000-0000-7000-8000-000000000001";
const projectId = "01950000-0000-7000-8000-000000000102";
const runId = "01950000-0000-7000-8000-000000000112";
const startedAt = "2026-12-05T08:00:00.000Z";
const runsApi = `/api/v1/projects/${projectId}/runs`;
const ok = (data: unknown) => ({ success: true, data });

const project = {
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
  role: "VIEWER",
  createdAt: startedAt,
  updatedAt: startedAt,
};

function run(status: "RUNNING" | "FAILED", total: number, failed: number) {
  return {
    id: runId,
    projectId,
    runNumber: 12,
    status,
    branch: "release",
    commitSha: "abcdef0",
    ciProvider: "github",
    createdAt: startedAt,
    startedAt,
    finishedAt: status === "RUNNING" ? null : startedAt,
    lastActivityAt: startedAt,
    durationMs: status === "RUNNING" ? null : 3000,
    expectedTestCount: 5,
    shardTotal: 1,
    shardsCompleted: status === "RUNNING" ? 0 : 1,
    counters: { total, passed: total - failed, failed, skipped: 0, flaky: 0, quarantinedFailed: 0 },
  };
}

async function mockWorkspace(page: Page) {
  await page.route("**/api/v1/orgs", (route) =>
    route.fulfill({
      json: ok([
        { id: orgId, name: "Example Org", slug: "example", planTier: "FREE", role: "VIEWER", createdAt: startedAt },
      ]),
    }),
  );
  await page.route(`**/api/v1/orgs/${orgId}/projects`, (route) => route.fulfill({ json: ok([project]) }));
  await page.route("**/api/v1/realtime/ticket", (route) =>
    route.fulfill({ json: { ticket: "r".repeat(43), expiresAt: "2030-01-01T00:00:00.000Z" } }),
  );
}

test("[SC-UX-006] announces live run progress at most every 10 seconds and the outcome at once", async ({ page }) => {
  await mockWorkspace(page);
  let send: ((type: string, body: unknown) => void) | undefined;
  await page.routeWebSocket(/\/socket\.io\/?\?/, (ws) => {
    ws.onMessage((packet) => {
      if (typeof packet !== "string") return;
      if (packet.startsWith("40")) ws.send('40{"sid":"announce"}');
      const request = /^42(\d+)(\[.*\])$/.exec(packet);
      if (!request?.[2]) return;
      ws.send(`43${request[1]}[{"ok":true}]`);
      send = (type, body) => ws.send(`42${JSON.stringify([type, body])}`);
    });
    ws.send('0{"sid":"engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
  });
  let current = run("RUNNING", 2, 0);
  await page.route(
    (url) => url.pathname === `${runsApi}/12`,
    (route) => route.fulfill({ json: ok(current) }),
  );
  await page.route(
    (url) => url.pathname === `${runsApi}/${runId}/results`,
    (route) => route.fulfill({ json: { ...ok([]), meta: { cursor: null, limit: 25 } } }),
  );
  const progress = (counters: ReturnType<typeof run>["counters"]) =>
    send?.("run:progress", {
      type: "run:progress",
      eventId: `01KBE2E4C0DB8VTTDRQPTTY${String(counters.total).padStart(3, "0")}`,
      version: 1,
      occurredAt: startedAt,
      orgId,
      projectId,
      payload: { runId, counters, results: [] },
    });

  await page.goto("/o/example/p/service/runs/12");
  await expect(page.getByText("2 of 5 reported", { exact: true })).toBeVisible();
  const announcement = page.getByTestId("run-progress-announcement");
  await expect(announcement).toHaveAttribute("role", "status");
  await expect(announcement).toHaveAttribute("aria-live", "polite");
  // The page's first text is already on screen, so it is not read out.
  await expect(announcement).toHaveText("");
  await expect.poll(() => send !== undefined).toBe(true);
  const shownAt = Date.now();

  current = run("RUNNING", 3, 1);
  progress(current.counters);
  await expect(page.getByText("3 of 5 reported", { exact: true })).toBeVisible();
  current = run("RUNNING", 4, 1);
  progress(current.counters);
  await expect(page.getByText("4 of 5 reported", { exact: true })).toBeVisible();
  // Both updates arrive within the first 10 seconds: nothing is read yet, then only the latest.
  await expect(announcement).toHaveText("");
  await expect(announcement).toHaveText("Run 12 in progress: 4 of 5 reported, 1 failed.", { timeout: 15_000 });
  expect(Date.now() - shownAt).toBeGreaterThanOrEqual(9_000);

  current = run("FAILED", 5, 2);
  progress(current.counters);
  await expect(announcement).toHaveText("Run 12 failed: 5 results, 2 failed.", { timeout: 3_000 });
});
