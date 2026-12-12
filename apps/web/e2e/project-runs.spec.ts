import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const orgId = "01950000-0000-7000-8000-000000000001";
const projectId = "01950000-0000-7000-8000-000000000101";
const otherId = "01950000-0000-7000-8000-000000000102";
const createdAt = "2026-12-05T08:00:00.000Z";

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
    createdAt,
    updatedAt: createdAt,
  };
}

function run(runNumber: number, status: "RUNNING" | "FAILED" | "PASSED", expectedTestCount: number | null = 12) {
  return {
    id: `fixture-run-${runNumber}`,
    projectId,
    runNumber,
    status,
    branch: "main",
    commitSha: "abcdef0",
    ciProvider: "github",
    createdAt,
    startedAt: createdAt,
    finishedAt: status === "RUNNING" ? null : createdAt,
    lastActivityAt: createdAt,
    durationMs: status === "RUNNING" ? null : 1000,
    expectedTestCount,
    shardTotal: 1,
    shardsCompleted: status === "RUNNING" ? 0 : 1,
    counters: { total: 8, passed: 7, failed: 1, skipped: 0, flaky: 0, quarantinedFailed: 0 },
  };
}

function response(data: ReturnType<typeof run>[], cursor: string | null = null) {
  return { success: true, data, meta: { cursor, limit: 25 } };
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
      json: {
        success: true,
        data: [project(projectId, "Web App", "web"), project(otherId, "Service API", "api")],
      },
    }),
  );
}

test("[SC-DASH-003] renders project runs, pages by cursor, and restores filters from the URL", async ({ page }) => {
  await mockWorkspace(page);
  const requested: string[] = [];
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${projectId}/runs`,
    (route) => {
      const query = new URL(route.request().url()).searchParams;
      requested.push(query.toString());
      if (query.get("status") === "FAILED") return route.fulfill({ json: response([run(11, "FAILED")]) });
      if (query.get("cursor") === "older-page") return route.fulfill({ json: response([run(10, "PASSED")]) });
      return route.fulfill({ json: response([run(12, "RUNNING")], "older-page") });
    },
  );
  await page.goto("/runs");
  await expect(page.getByText("Run #12", { exact: true })).toBeVisible();
  await expect(page.getByText("Running", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Load more runs" }).click();
  await expect(page.getByText("Run #10", { exact: true })).toBeVisible();
  await expect(page.getByText("Run #12", { exact: true })).toBeVisible();
  expect(requested.some((request) => new URLSearchParams(request).get("cursor") === "older-page")).toBe(true);

  await page.getByLabel("Status", { exact: true }).selectOption("failed");
  await page.getByLabel("Branch", { exact: true }).fill("main");
  await page.getByLabel("From", { exact: true }).fill("2026-12-01");
  await page.getByLabel("To", { exact: true }).fill("2026-12-05");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/status=failed.*branch=main.*from=2026-12-01.*to=2026-12-05/u);
  await expect(page.getByText("Run #11", { exact: true })).toBeVisible();
  await expect(page.getByText("Run #12", { exact: true })).not.toBeVisible();
  const filters = requested.map((request) => Object.fromEntries(new URLSearchParams(request)));
  expect(filters).toContainEqual({
    status: "FAILED",
    branch: "main",
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-05T23:59:59.999Z",
  });

  await page.reload();
  await expect(page.getByLabel("Status", { exact: true })).toHaveValue("failed");
  await expect(page.getByLabel("Branch", { exact: true })).toHaveValue("main");
  await expect(page.getByText("Run #11", { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("[SC-UX-004] hides the old project's runs during a switch and lets the user retry the new project", async ({
  page,
}) => {
  await mockWorkspace(page);
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${projectId}/runs`,
    (route) => route.fulfill({ json: response([run(12, "RUNNING")]) }),
  );
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${otherId}/runs`,
    async (route) => {
      // The panel has its own small request; the delayed failure below belongs to history.
      if (new URL(route.request().url()).searchParams.get("limit") === "3") {
        return route.fulfill({ json: response([]) });
      }
      calls += 1;
      if (calls === 1) {
        await gate;
        return await route.fulfill({
          status: 503,
          json: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Unavailable" } },
        });
      }
      return await route.fulfill({ json: response([]) });
    },
  );
  await page.goto("/runs");
  await expect(page.getByText("Run #12", { exact: true })).toBeVisible();
  try {
    await page.getByRole("button", { name: "Switch organization or project" }).click();
    await page.getByRole("menuitem", { name: "Service API" }).click();
    await expect(page.getByRole("status", { name: "Loading test runs" })).toBeVisible();
    await expect(page.getByText("Run #12", { exact: true })).not.toBeVisible();
    await expect(page.getByRole("region", { name: "Running now" }).getByText("#12", { exact: true })).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByText("Runs unavailable", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("No test runs recorded", { exact: true })).toBeVisible();
  expect(calls).toBe(2);
});

test("[SC-RT-007] rejoins with a fresh ticket and catches up after a server disconnect", async ({ page }) => {
  await mockWorkspace(page);
  const tickets: string[] = [];
  await page.route("**/api/v1/realtime/ticket", (route) => {
    expect(route.request().method()).toBe("POST");
    const ticket = (tickets.length ? "b" : "a").repeat(43);
    tickets.push(ticket);
    return route.fulfill({ json: { ticket, expiresAt: "2030-01-01T00:00:00.000Z" } });
  });
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${projectId}/runs`,
    (route) => route.fulfill({ json: response([run(12, joins.length === 2 ? "PASSED" : "RUNNING")]) }),
  );
  const handshakes: string[] = [];
  const joins: unknown[] = [];
  let drop: (() => void) | undefined;
  await page.routeWebSocket(/\/socket\.io\/?\?/, (ws) => {
    const sid = `peer-${handshakes.length}`;
    ws.onMessage((message) => {
      if (typeof message !== "string") return;
      if (message.startsWith("40")) {
        const { ticket } = JSON.parse(message.slice(2)) as { ticket: string };
        handshakes.push(ticket);
        ws.send(`40${JSON.stringify({ sid })}`);
      }
      const packet = /^42(\d+)(\[.*\])$/.exec(message);
      if (!packet?.[2]) return;
      joins.push(JSON.parse(packet[2]) as unknown);
      ws.send(`43${packet[1]}[{"ok":true}]`);
      drop = () => ws.send("41");
    });
    ws.send(
      `0${JSON.stringify({ sid, upgrades: [], pingInterval: 25_000, pingTimeout: 20_000, maxPayload: 1_000_000 })}`,
    );
  });

  await page.goto("/runs");
  await expect(page.getByText("Running", { exact: true })).toBeVisible();
  const join = ["join:project", { projectId }];
  await expect.poll(() => joins).toEqual([join]);
  // Between connections the only updated data is the REST snapshot; the socket emits no run event.
  if (!drop) throw new Error("Gateway did not join before disconnect");
  drop();
  await expect.poll(() => joins).toEqual([join, join]);
  expect(handshakes).toEqual(["a".repeat(43), "b".repeat(43)]);
  expect(tickets).toEqual(handshakes);
  await expect(page.getByRole("listitem").getByText("Passed", { exact: true })).toBeVisible();
});

test("[SC-RT-009] polls run history during an outage and hides the notice after rejoining", async ({ page }) => {
  await mockWorkspace(page);
  await page.clock.install();
  let available = false;
  let ticketRequests = 0;
  await page.route("**/api/v1/realtime/ticket", (route) => {
    ticketRequests++;
    return available
      ? route.fulfill({
          json: { ticket: "t".repeat(43), expiresAt: "2030-01-01T00:00:00.000Z" },
        })
      : route.fulfill({
          status: 503,
          json: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Down" } },
        });
  });
  let current = run(12, "RUNNING");
  let reads = 0;
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${projectId}/runs`,
    (route) => {
      reads++;
      return route.fulfill({ json: response([current]) });
    },
  );
  let joins = 0;
  await page.routeWebSocket(/\/socket\.io\/?\?/, (ws) => {
    ws.onMessage((packet) => {
      if (typeof packet !== "string") return;
      if (packet.startsWith("40")) ws.send('40{"sid":"recover"}');
      const request = /^42(\d+)\[/.exec(packet);
      if (request?.[1]) {
        joins++;
        ws.send(`43${request[1]}[{"ok":true}]`);
      }
    });
    ws.send('0{"sid":"engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
  });

  await page.goto("/runs");
  await expect(page.getByText("Running", { exact: true })).toBeVisible();
  await expect.poll(() => ticketRequests).toBeGreaterThan(0);
  const notice = page.getByText("Live connection unavailable. Checking for updates every 5 seconds.");
  await expect(notice).toHaveCount(0);

  await page.clock.fastForward(15_100);
  await expect(notice).toBeVisible();
  await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
  current = run(12, "PASSED");
  await page.clock.fastForward(5_200);
  await expect(page.getByRole("listitem").getByText("Passed", { exact: true })).toBeVisible();

  available = true;
  await page.clock.fastForward(31_000);
  await expect.poll(() => joins).toBe(1);
  await expect(notice).toHaveCount(0);
});

test("[SC-DASH-004] shows bounded active runs and updates the panel in place", async ({ page }) => {
  await mockWorkspace(page);
  await page.route("**/api/v1/realtime/ticket", (route) =>
    route.fulfill({
      json: { ticket: "t".repeat(43), expiresAt: "2030-01-01T00:00:00.000Z" },
    }),
  );

  let emit: ((type: string, payload: unknown) => void) | undefined;
  let joins = 0;
  await page.routeWebSocket(/\/socket\.io\/?\?/, (ws) => {
    ws.onMessage((packet) => {
      if (typeof packet !== "string") return;
      if (packet.startsWith("40")) ws.send('40{"sid":"running"}');
      const request = /^42(\d+)\[/.exec(packet);
      if (request?.[1]) {
        joins++;
        ws.send(`43${request[1]}[{"ok":true}]`);
        emit = (type, payload) => ws.send(`42${JSON.stringify([type, payload])}`);
      }
    });
    ws.send('0{"sid":"engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
  });

  let active = [run(12, "RUNNING"), run(11, "RUNNING"), run(10, "RUNNING")];
  let history = [run(12, "RUNNING"), run(9, "PASSED")];
  let denied = false;
  let limits: (string | null)[] = [];
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${projectId}/runs`,
    (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.get("status") === "RUNNING") {
        limits = [...limits, query.get("limit")];
        if (denied) {
          return route.fulfill({
            status: 403,
            json: { success: false, error: { code: "FORBIDDEN", message: "Forbidden" } },
          });
        }
        return route.fulfill({ json: response(active, "older-live") });
      }
      return route.fulfill({ json: response(history) });
    },
  );
  await page.goto("/runs");

  const running = page.getByRole("region", { name: "Running now" });
  const recent = page.getByRole("region", { name: "Recent runs" });
  await expect(running.getByRole("listitem")).toHaveCount(3);
  await expect(running.getByRole("link", { name: "View all running runs" })).toHaveAttribute(
    "href",
    "/runs?status=running",
  );
  await expect(running.getByRole("progressbar").first()).toHaveAttribute("value", "8");
  await expect.poll(() => limits.length).toBeGreaterThanOrEqual(2); // Initial query and first socket catch-up.
  expect(limits.every((limit) => limit === "3")).toBe(true);
  expect(joins).toBe(1);

  const next = run(13, "RUNNING", null);
  active = [next, run(11, "RUNNING"), run(10, "RUNNING")];
  history = [next, run(12, "PASSED"), run(9, "PASSED")];
  if (!emit) throw new Error("Gateway did not acknowledge the project room");
  const runId = "01950000-0000-7000-8000-000000000113";
  const event = {
    eventId: "01KBE2E4C0DB8VTTDRQPTTYZ1K",
    type: "run:started",
    version: 1,
    occurredAt: createdAt,
    orgId,
    projectId,
    payload: { runId, runNumber: 13, branch: "main", commitSha: "abcdef0", startedAt: createdAt },
  };
  emit("run:started", event);
  const first = running.getByRole("listitem").first();
  await expect(first.getByText("#13", { exact: true })).toBeVisible();
  await expect(first.getByRole("progressbar")).toHaveCount(0);
  await expect(first.getByRole("link", { name: "Open live run 13" })).toHaveAttribute(
    "href",
    "/o/example/p/web/runs/13",
  );
  await expect(running.getByText("#12", { exact: true })).toHaveCount(0);
  await expect(recent.getByRole("listitem").first().getByRole("link", { name: "Run #13" })).toBeVisible();

  denied = true;
  emit("run:started", { ...event, eventId: "01KBE2E4C0DB8VTTDRQPTTYZ2K" });
  await expect(page.getByRole("heading", { name: "Runs unavailable" })).toBeVisible();
  await expect(running).toHaveCount(0);
  await expect(recent).toHaveCount(0);
});

test("[SC-RT-009] the header shows the live connection state instead of a fixed Live label", async ({ page }) => {
  await mockWorkspace(page);
  await page.clock.install();
  let available = false;
  await page.route("**/api/v1/realtime/ticket", (route) =>
    available
      ? route.fulfill({ json: { ticket: "t".repeat(43), expiresAt: "2030-01-01T00:00:00.000Z" } })
      : route.fulfill({
          status: 503,
          json: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Down" } },
        }),
  );
  await page.route(
    (url) => url.pathname === `/api/v1/projects/${projectId}/runs`,
    (route) => route.fulfill({ json: response([run(12, "RUNNING")]) }),
  );
  let joins = 0;
  await page.routeWebSocket(/\/socket\.io\/?\?/, (ws) => {
    ws.onMessage((packet) => {
      if (typeof packet !== "string") return;
      if (packet.startsWith("40")) ws.send('40{"sid":"pill"}');
      const request = /^42(\d+)\[/.exec(packet);
      if (request?.[1]) {
        joins++;
        ws.send(`43${request[1]}[{"ok":true}]`);
      }
    });
    ws.send('0{"sid":"engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
  });

  await page.goto("/runs");
  const header = page.getByRole("banner");
  await expect(header.getByText("Reconnecting", { exact: true })).toBeVisible();
  await expect(header.getByText("Live", { exact: true })).toHaveCount(0);

  await page.clock.fastForward(15_100);
  await expect(header.getByText("Offline", { exact: true })).toBeVisible();

  available = true;
  await page.clock.fastForward(31_000);
  await expect.poll(() => joins).toBeGreaterThan(0);
  await expect(header.getByText("Live", { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
