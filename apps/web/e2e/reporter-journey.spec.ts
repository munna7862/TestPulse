import { fork, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import {
  FlakyStateRealtimeEventSchema,
  NotificationListResponseSchema,
  NotificationNewEventSchema,
  QuarantineChangedEventSchema,
  QuarantineDetailResponseSchema,
  type FlakyStateRealtimeEvent,
  type NotificationNewEvent,
  type QuarantineChangedEvent,
} from "@testpulse/shared";

const root = new URL("../../../", import.meta.url);
const repoPath = (relative: string) => fileURLToPath(new URL(relative, root));
const playwrightCli = createRequire(import.meta.url).resolve("@playwright/test/cli");

async function registerAndSignIn(
  page: Page,
  email: string,
  displayName: string,
  verificationTokens: Map<string, string>,
) {
  const password = randomUUID();
  await page.goto("/register");
  await page.getByLabel("Full name").fill(displayName);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await expect
    .poll(() => Boolean(verificationTokens.get(email)), { message: "fixture mailbox received verification" })
    .toBe(true);

  await page.goto("/verify-email");
  await page.getByLabel("Verification token").fill(verificationTokens.get(email) ?? "");
  await page.getByRole("button", { name: "Verify email" }).click();
  await page.getByRole("link", { name: "Continue to Sign in" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login");
}

function observeRunSocket(page: Page, host: string) {
  let joined = false;
  let progressReceived = false;
  let annotationReceived = false;
  const quarantineEvents: QuarantineChangedEvent[] = [];
  const flakyEvents: FlakyStateRealtimeEvent[] = [];
  const notificationEvents: NotificationNewEvent[] = [];
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).host !== host) return;
    let joinId: string | undefined;
    socket.on("framesent", ({ payload }) => {
      if (typeof payload === "string") joinId = /^42(\d+)\["join:project",/.exec(payload)?.[1] ?? joinId;
    });
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return;
      if (joinId && payload === `43${joinId}[{"ok":true}]`) joined = true;
      if (payload.startsWith('42["run:progress",')) progressReceived = true;
      if (payload.startsWith('42["annotation:created",')) annotationReceived = true;
      if (payload.startsWith('42["testcase:flaky-changed",')) {
        const frame: unknown = JSON.parse(payload.slice(2));
        if (Array.isArray(frame)) {
          const event = FlakyStateRealtimeEventSchema.safeParse(frame[1]);
          if (event.success) flakyEvents.push(event.data);
        }
      }
      if (payload.startsWith('42["notification:new",')) {
        const frame: unknown = JSON.parse(payload.slice(2));
        if (Array.isArray(frame)) {
          const event = NotificationNewEventSchema.safeParse(frame[1]);
          if (event.success) notificationEvents.push(event.data);
        }
      }
      if (payload.startsWith('42["quarantine:changed",')) {
        const frame: unknown = JSON.parse(payload.slice(2));
        if (Array.isArray(frame)) {
          const event = QuarantineChangedEventSchema.safeParse(frame[1]);
          if (event.success) quarantineEvents.push(event.data);
        }
      }
    });
  });
  return {
    joined: () => joined,
    progress: () => progressReceived,
    annotation: () => annotationReceived,
    quarantines: () => quarantineEvents,
    flaky: () => flakyEvents,
    notifications: () => notificationEvents,
  };
}

async function openRunningPanel(page: Page, live: ReturnType<typeof observeRunSocket>) {
  await page.goto("/runs");
  const running = page.getByRole("region", { name: "Running now" });
  await expect(running.getByText("No test runs in progress.")).toBeVisible();
  await expect.poll(live.joined, { message: "browser joined the real project room" }).toBe(true);
  return running;
}

// Don't capture the disposable password, verification token, cookie or ingestion key.
test.use({ trace: "off", screenshot: "off", video: "off" });

test("[SC-E2E-001] [SC-E2E-002] [SC-E2E-003] [SC-E2E-005] [SC-ANN-025] [SC-QUA-079] [SC-FLK-018] two members share real reported flakiness and complete quarantine triage", async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(110_000);
  const apiUrl = new URL(process.env.API_INTERNAL_URL ?? "invalid");
  const webUrl = new URL(baseURL ?? "invalid");
  const local = (url: URL) =>
    url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname) && url.href === url.origin + "/";
  if (
    process.env.NODE_ENV !== "test" ||
    !local(apiUrl) ||
    !local(webUrl) ||
    !apiUrl.port ||
    apiUrl.origin !== process.env.NEXT_PUBLIC_SOCKET_URL
  ) {
    throw new Error("The reporter journey must use matching, isolated loopback origins in NODE_ENV=test");
  }
  const childEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TMPDIR: process.env.TMPDIR,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
  };
  const api = fork(repoPath("apps/api/test/fixtures/reporter-journey-server.ts"), {
    cwd: repoPath("apps/api"),
    execArgv: ["--import", "tsx"],
    env: {
      ...childEnv,
      NODE_ENV: "test",
      HOST: apiUrl.hostname,
      PORT: apiUrl.port,
      WEB_ORIGIN: webUrl.origin,
      DATABASE_URL: process.env.DATABASE_URL,
      REDIS_URL: process.env.REDIS_URL,
    },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  let apiReady = false;
  let sweepPending = false;
  let sweepFailed = false;
  let slaResult: boolean | undefined;
  let notificationSweep: { ok: boolean; pending: number } | undefined;
  const emails: { to: string; subject: string; body: string; actionUrl: string; idempotencyKey: string }[] = [];
  const verificationTokens = new Map<string, string>();
  const invitationTokens = new Map<string, string>();
  const ownerEmail = `journey-owner-${randomUUID()}@example.test`;
  const viewerEmail = `journey-viewer-${randomUUID()}@example.test`;
  const expectedMailRecipients = new Set([ownerEmail, viewerEmail]);
  const orgSuffix = randomUUID().slice(0, 8);
  const orgName = `Reporter Example ${orgSuffix}`;
  api.on("message", (message: unknown) => {
    if (!message || typeof message !== "object" || !("kind" in message)) return;
    if (message.kind === "ready") apiReady = true;
    if (message.kind === "notification-sweep" && "ok" in message) {
      notificationSweep = {
        ok: message.ok === true && "pending" in message && typeof message.pending === "number",
        pending: "pending" in message && typeof message.pending === "number" ? message.pending : -1,
      };
    }
    if (
      message.kind === "notification-email" &&
      "to" in message &&
      typeof message.to === "string" &&
      expectedMailRecipients.has(message.to) &&
      "subject" in message &&
      typeof message.subject === "string" &&
      "body" in message &&
      typeof message.body === "string" &&
      "actionUrl" in message &&
      typeof message.actionUrl === "string" &&
      "idempotencyKey" in message &&
      typeof message.idempotencyKey === "string"
    ) {
      emails.push({
        to: message.to,
        subject: message.subject,
        body: message.body,
        actionUrl: message.actionUrl,
        idempotencyKey: message.idempotencyKey,
      });
    }
    if (message.kind === "sla-sweep" && "ok" in message) slaResult = message.ok === true;
    if (message.kind === "flaky-sweep" && "ok" in message) {
      sweepPending = false;
      sweepFailed ||= message.ok !== true;
    }
    if (
      (message.kind === "verification" || message.kind === "invitation") &&
      "to" in message &&
      typeof message.to === "string" &&
      expectedMailRecipients.has(message.to) &&
      "token" in message &&
      typeof message.token === "string"
    ) {
      (message.kind === "verification" ? verificationTokens : invitationTokens).set(message.to, message.token);
    }
  });
  // once installs an error handler; this promise is also consumed on fixture cleanup.
  const apiExit = once(api, "exit").catch(() => undefined);
  try {
    await expect.poll(() => apiReady || api.exitCode !== null, { timeout: 15_000 }).toBe(true);
    expect(apiReady, "isolated API booted against the migrated test database and Redis").toBe(true);
    await registerAndSignIn(page, ownerEmail, "Sample Maintainer", verificationTokens);
    await page.goto("/runs");

    const switcher = page.getByRole("button", { name: "Switch organization or project" });
    await switcher.click();
    await page.getByRole("menuitem", { name: "New organization" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Organization name").fill(orgName);
    await dialog.getByRole("button", { name: "Create organization" }).click();
    await expect(switcher).toContainText(orgName);
    await switcher.click();
    await page.getByRole("menuitem", { name: "New project" }).click();
    await dialog.getByLabel("Project name").fill("Browser Checks");
    await dialog.getByRole("button", { name: "Create project" }).click();
    await expect(switcher).toContainText("Browser Checks");

    // Keep warning in-app only; SLA escalation retains both default channels.
    await page.goto("/settings/notifications");
    const warningEmail = page.getByRole("checkbox", { name: "Email: SLA warning", exact: true });
    await expect(warningEmail).toBeChecked();
    await warningEmail.uncheck();
    await expect(page.getByRole("checkbox", { name: "In app: SLA warning", exact: true })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Email: SLA reached", exact: true })).toBeChecked();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Your notification settings are saved." })).toBeVisible();

    await page.goto("/settings/api-keys");
    await page.getByRole("button", { name: "Generate API key" }).click();
    await dialog.getByLabel("Key name").fill("Example reporter");
    await dialog.getByRole("button", { name: "Create API key" }).click();
    await expect(dialog.getByRole("heading", { name: "Copy your new API key" })).toBeVisible();
    const key = await dialog.locator("code").first().textContent();
    if (!key?.trim()) throw new Error("The key dialog did not reveal a fixture key");
    await page.keyboard.press("Escape");

    // A separate, verified Viewer watches the same published run with independent cookies.
    await page.goto("/settings/members");
    await page.getByRole("button", { name: "Invite member" }).click();
    const inviteDialog = page.getByRole("dialog", { name: "Invite teammate" });
    await inviteDialog.getByLabel("Email address").fill(viewerEmail);
    await inviteDialog.getByRole("combobox", { name: "Invitation role" }).click();
    await page.getByRole("option", { name: /^Viewer/ }).click();
    await inviteDialog.getByRole("button", { name: "Send invitation" }).click();
    await expect
      .poll(() => invitationTokens.has(viewerEmail), { message: "fixture mailbox received the viewer invitation" })
      .toBe(true);
    const viewerContext = await browser.newContext({ baseURL });
    try {
      const viewer = await viewerContext.newPage();
      await registerAndSignIn(viewer, viewerEmail, "Sample Viewer", verificationTokens);
      await viewer.goto("/invitations/accept");
      await viewer.getByLabel("Invitation token").fill(invitationTokens.get(viewerEmail) ?? "");
      await viewer.getByRole("button", { name: "Accept invitation" }).click();
      await expect(viewer.getByRole("heading", { name: "Invitation accepted!" })).toBeVisible();
      await expect(viewer.getByText("Viewer", { exact: true })).toBeVisible();

      const ownerLive = observeRunSocket(page, apiUrl.host);
      const viewerLive = observeRunSocket(viewer, apiUrl.host);
      const [ownerPanel, viewerPanel] = await Promise.all([
        openRunningPanel(page, ownerLive),
        openRunningPanel(viewer, viewerLive),
      ]);

      const gate = info.outputPath("finish-example");
      await mkdir(info.outputDir, { recursive: true });
      const startReporter = (recover: boolean) => {
        const reporter = spawn(
          process.execPath,
          [playwrightCli, "test", "--config", repoPath("packages/reporter/test/fixtures/journey.config.ts")],
          {
            cwd: repoPath("packages/reporter"),
            env: {
              ...childEnv,
              NODE_ENV: "test",
              TESTPULSE_API_URL: apiUrl.origin,
              TESTPULSE_API_KEY: key.trim(),
              // Two independently reported CI runs of the same commit and case.
              GITHUB_ACTIONS: "true",
              GITHUB_SHA: "abcdef1234567",
              GITHUB_REF_NAME: "main",
              TESTPULSE_RUN_ID: `journey-${orgSuffix}-${recover ? "second" : "first"}`,
              REPORTER_FIXTURE_OUTPUT: info.outputPath(recover ? "reporter-recovered" : "reporter"),
              REPORTER_FIXTURE_GATE: gate,
              REPORTER_FIXTURE_RECOVER: recover ? "1" : "0",
            },
            stdio: ["ignore", "ignore", "pipe"],
          },
        );
        let deliveryWarning = false;
        reporter.stderr?.on("data", () => {
          // The fixture's expected error goes to the list reporter's stdout, not stderr.
          deliveryWarning = true;
        });
        const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null } | null>((resolve) => {
          reporter.once("close", (code, signal) => resolve({ code, signal }));
          reporter.once("error", () => resolve(null));
        });
        return { reporter, exit, warned: () => deliveryWarning };
      };
      const first = startReporter(false);
      try {
        const detailPath = `/o/reporter-example-${orgSuffix}/p/browser-checks/runs/1`;
        await Promise.all(
          [ownerPanel, viewerPanel].map(async (panel) => {
            await expect(panel.getByText("1 / 2 reported · 0 failed")).toBeVisible({ timeout: 12_000 });
            const activeLink = panel.getByRole("link", { name: "Open live run 1" });
            await expect(activeLink).toHaveCount(1);
            await expect(activeLink).toHaveAttribute("href", detailPath);
          }),
        );
        expect(
          ownerLive.progress() && viewerLive.progress(),
          "both independent sockets received the real progress event",
        ).toBe(true);
        await writeFile(gate, "");
        expect(await first.exit).toEqual({ code: 1, signal: null });
        expect(first.warned(), "the reporter reported no delivery failure").toBe(false);
        await Promise.all(
          (
            [
              [page, ownerPanel],
              [viewer, viewerPanel],
            ] as const
          ).map(async ([window, panel]) => {
            await expect(panel.getByText("No test runs in progress.")).toBeVisible();
            const historyLink = window.getByRole("link", { name: "Run #1" });
            await expect(historyLink).toHaveCount(1);
            await historyLink.click();
            await expect(window).toHaveURL(detailPath);
            await expect(window.getByText("example success", { exact: true })).toHaveCount(1);
            await expect(window.getByText("example failure", { exact: true })).toHaveCount(1);
            await window.getByRole("button", { name: "Show error for example failure" }).click();
            await expect(
              window.getByText("Intentional failure from the reporter journey", { exact: false }).first(),
            ).toBeVisible();
          }),
        );
      } finally {
        if (first.reporter.exitCode === null) first.reporter.kill("SIGKILL");
        await first.exit;
      }

      await test.step("the Owner and Viewer share authoritative quarantine state and comments without a reload", async () => {
        // Observe fresh case connections, not the earlier Runs subscriptions.
        const ownerCase = observeRunSocket(page, apiUrl.host);
        const viewerCase = observeRunSocket(viewer, apiUrl.host);
        const ownerLink = page.getByRole("link", { name: "example failure", exact: true });
        const viewerLink = viewer.getByRole("link", { name: "example failure", exact: true });
        const casePath = await ownerLink.getAttribute("href");
        expect(casePath).toMatch(/\/tests\/[0-9a-f-]+$/);
        await expect(viewerLink).toHaveAttribute("href", casePath ?? "");
        await Promise.all([ownerLink.click(), viewerLink.click()]);
        await Promise.all([
          expect(page).toHaveURL(casePath ?? ""),
          expect(viewer).toHaveURL(casePath ?? ""),
          expect.poll(ownerCase.joined, { message: "Owner joined the real case room" }).toBe(true),
          expect.poll(viewerCase.joined, { message: "Viewer joined the real case room" }).toBe(true),
        ]);

        let ownerNavigations = 0;
        let viewerNavigations = 0;
        page.on("framenavigated", (frame) => {
          if (frame === page.mainFrame()) ownerNavigations++;
        });
        viewer.on("framenavigated", (frame) => {
          if (frame === viewer.mainFrame()) viewerNavigations++;
        });

        // Prove actual same-commit disagreement before starting triage. No seeded
        // scores or intercepted API responses: a second reporter run passes.
        await Promise.all(
          [page, viewer].map(async (window) => {
            await expect(window.getByText("Stable", { exact: true })).toBeVisible();
            await expect(window.getByText("Score 0/100", { exact: true })).toBeVisible();
          }),
        );
        const caseId = casePath?.split("/").at(-1);
        const selectedEvents = (live: ReturnType<typeof observeRunSocket>) =>
          live.flaky().filter((event) => event.payload.testCaseId === caseId);
        const second = startReporter(true);
        try {
          expect(await second.exit).toEqual({ code: 0, signal: null });
          expect(second.warned(), "the second reporter reported no delivery failure").toBe(false);
        } finally {
          if (second.reporter.exitCode === null) second.reporter.kill("SIGKILL");
          await second.exit;
        }
        await expect
          .poll(
            () => {
              if (sweepFailed) throw new Error("The fixture's real queue sweep failed");
              if (selectedEvents(ownerCase).length && selectedEvents(viewerCase).length) return true;
              if (!sweepPending) {
                sweepPending = true;
                api.send({ kind: "sweep-flaky" });
              }
              return false;
            },
            { timeout: 15_000, intervals: [100, 250, 500] },
          )
          .toBe(true);
        for (const live of [ownerCase, viewerCase]) {
          expect(selectedEvents(live)).toHaveLength(1);
          expect(selectedEvents(live)[0]?.payload).toMatchObject({
            testCaseId: caseId,
            flakyState: "FLAKY",
            flakyScore: 90,
          });
        }
        expect(selectedEvents(ownerCase)[0]).toEqual(selectedEvents(viewerCase)[0]);
        await expect.poll(() => sweepPending).toBe(false);
        expect(sweepFailed).toBe(false);
        await Promise.all(
          [page, viewer].map(async (window) => {
            await expect(window.getByText("Confirmed flaky", { exact: true })).toBeVisible();
            await expect(window.getByText("Score 90/100", { exact: true })).toBeVisible();
            await expect(window.getByRole("region", { name: "Why flaky?" })).toContainText(
              "Both passed and failed on 1 commit.",
            );
            await expect(window).toHaveURL(casePath ?? "");
          }),
        );

        await Promise.all([
          page.getByRole("button", { name: "Show comments" }).click(),
          viewer.getByRole("button", { name: "Show comments" }).click(),
        ]);
        const own = page.getByRole("region", { name: "Comments" });
        const other = viewer.getByRole("region", { name: "Comments" });
        await expect(own.getByText("No comments yet.")).toBeVisible();
        await expect(other.getByText("No comments yet.")).toBeVisible();
        await expect(other.getByRole("button", { name: "Post comment" })).toHaveCount(0);

        const ownerQuarantine = page.getByRole("region", { name: "Quarantine", exact: true });
        const viewerQuarantine = viewer.getByRole("region", { name: "Quarantine", exact: true });
        const bothPanels = [ownerQuarantine, viewerQuarantine];
        const quarantineEventsOf = (live: ReturnType<typeof observeRunSocket>) =>
          live.quarantines().filter((event) => event.payload.testCaseId === caseId);
        await Promise.all(
          bothPanels.map((panel) =>
            expect(panel.getByText("No quarantine has been recorded for this test.")).toBeVisible(),
          ),
        );
        await expect(viewerQuarantine.getByRole("button", { name: "Quarantine test" })).toHaveCount(0);
        await ownerQuarantine.getByRole("button", { name: "Quarantine test" }).click();
        const openDialog = page.getByRole("dialog", { name: "Quarantine test" });
        const reason = "Intermittent browser journey failure.";
        await openDialog.getByLabel("Reason").fill(reason);
        await openDialog.getByRole("button", { name: "Open quarantine" }).click();
        await Promise.all(
          bothPanels.map(async (panel) => {
            await expect(panel.getByText("Active", { exact: true })).toBeVisible();
            await expect(
              panel.getByRole("list", { name: "Recent quarantine activity" }).getByText(reason),
            ).toBeVisible();
            await expect(panel.getByText("Unassigned", { exact: true }).first()).toBeVisible();
          }),
        );
        await expect.poll(() => quarantineEventsOf(viewerCase).map((e) => e.payload.status)).toEqual(["ACTIVE"]);
        const quarantineId = quarantineEventsOf(viewerCase)[0]?.payload.quarantineId;
        expect(quarantineId).toBeTruthy();
        await expect(viewerQuarantine.getByRole("button", { name: "Manage investigation" })).toHaveCount(0);
        await expect(viewerQuarantine.getByRole("button", { name: "Close quarantine" })).toHaveCount(0);

        await ownerQuarantine.getByRole("button", { name: "Manage investigation" }).click();
        const assignee = ownerQuarantine.getByLabel("Investigation assignee");
        await expect(assignee.getByRole("option", { name: "Sample Maintainer" })).toHaveCount(1);
        await expect(assignee.getByRole("option", { name: "Sample Viewer" })).toHaveCount(0);
        const [actorId] = await assignee.selectOption({ label: "Sample Maintainer" });
        expect(actorId).toBeTruthy();
        await ownerQuarantine.getByRole("button", { name: "Save investigation" }).click();
        await Promise.all(
          bothPanels.map(async (panel) => {
            await expect(panel.getByText("Investigating", { exact: true })).toBeVisible();
            await expect(panel.locator("dd").getByText(`User ${actorId}`, { exact: true })).toBeVisible();
            await expect(panel.getByRole("list", { name: "Recent quarantine activity" })).toContainText(
              "Active → Investigating",
            );
          }),
        );
        await expect
          .poll(() => quarantineEventsOf(viewerCase).map((e) => e.payload.status))
          .toEqual(["ACTIVE", "INVESTIGATING"]);
        expect(quarantineEventsOf(viewerCase)[1]?.payload.assigneeId).toBe(actorId);

        const comment = "The reporter journey reproduced this failure.";
        await own.getByRole("textbox", { name: "Comment", exact: true }).fill(comment);
        await own.getByRole("button", { name: "Mention teammates" }).click();
        await own.getByRole("checkbox", { name: /Sample Viewer/ }).check();
        await own.getByRole("button", { name: "Post comment" }).click();
        await expect
          .poll(viewerCase.annotation, { message: "Viewer received the real Redis-backed annotation event" })
          .toBe(true);
        const ownerRow = own.getByRole("listitem").filter({ hasText: comment });
        const viewerRow = other.getByRole("listitem").filter({ hasText: comment });
        await expect(ownerRow).toHaveCount(1);
        await expect(viewerRow).toHaveCount(1);
        await expect(viewerRow).toContainText("Sample Maintainer");
        await expect(ownerRow.getByRole("button", { name: "Edit comment" })).toBeVisible();
        await expect(viewerRow.getByRole("button", { name: "Edit comment" })).toHaveCount(0);
        await expect(viewerRow.getByRole("button", { name: "Delete comment" })).toHaveCount(0);
        // Drive the production SLA marker and delivery sweep at the precise
        // threshold using only the isolated worker's clock, not browser time.
        const opened = quarantineEventsOf(viewerCase)[0];
        const detailUrl = `/api/v1/projects/${opened?.projectId}/quarantines/${quarantineId}`;
        const readQuarantine = async (window: Page) => {
          const response = await window.request.get(detailUrl);
          expect(response.ok()).toBe(true);
          return QuarantineDetailResponseSchema.parse(await response.json()).data;
        };
        const readNotifications = async (window: Page, type: string) => {
          const response = await window.request.get("/api/v1/notifications?limit=100");
          expect(response.ok()).toBe(true);
          return NotificationListResponseSchema.parse(await response.json()).data.filter((row) => row.type === type);
        };
        const warningEvents = (live: ReturnType<typeof observeRunSocket>) =>
          live.notifications().filter((event) => event.payload.type === "quarantine.sla_warning");
        const eventsOf = (live: ReturnType<typeof observeRunSocket>, type: string) =>
          live.notifications().filter((event) => event.payload.type === type);
        const latestNotificationSweep = () => notificationSweep;
        const sweepNotifications = async () => {
          notificationSweep = undefined;
          api.send({ kind: "sweep-notifications" });
          await expect.poll(() => notificationSweep?.ok).toBe(true);
          return latestNotificationSweep()?.pending;
        };
        const drainNotifications = async () => {
          await expect.poll(sweepNotifications, { timeout: 15_000 }).toBe(0);
        };
        const emailFor = (id: string | undefined) =>
          emails.filter((email) => email.idempotencyKey === `notification-email/${id}`);
        const mentionType = "annotation.mentioned";
        // Both channels are enabled for mentions by default. The actual
        // picker creates the event; the real worker delivers to the Viewer.
        await expect
          .poll(
            async () => {
              await sweepNotifications();
              return eventsOf(viewerCase, mentionType).length;
            },
            { timeout: 15_000 },
          )
          .toBe(1);
        const mention = eventsOf(viewerCase, mentionType)[0];
        expect(mention?.payload).toMatchObject({
          title: "Sample Maintainer mentioned you",
          type: mentionType,
          linkPath: casePath,
        });
        await expect
          .poll(
            async () => {
              await sweepNotifications();
              return emailFor(mention?.payload.notificationId).length;
            },
            { timeout: 15_000 },
          )
          .toBe(1);
        expect(emailFor(mention?.payload.notificationId)[0]).toMatchObject({
          to: viewerEmail,
          subject: "Sample Maintainer mentioned you",
          actionUrl: webUrl.origin + casePath,
        });
        expect(emailFor(mention?.payload.notificationId)[0]?.body).not.toContain(comment);
        expect(eventsOf(ownerCase, mentionType)).toEqual([]);
        expect(await readNotifications(page, mentionType)).toEqual([]);
        const mentions = await readNotifications(viewer, mentionType);
        expect(mentions).toHaveLength(1);
        expect(mentions[0]).toMatchObject({ id: mention?.payload.notificationId, linkPath: casePath, readAt: null });
        await viewer.getByRole("button", { name: /^Notifications(?:, .* unread)?$/ }).click();
        await expect(viewer.getByRole("menuitem", { name: /Sample Maintainer mentioned you/ })).toHaveAttribute(
          "href",
          casePath ?? "",
        );
        await viewer.keyboard.press("Escape");
        await drainNotifications();

        const record = await readQuarantine(page);
        expect(record.assigneeId).toBe(actorId);
        expect(record.warnedAt).toBeNull();
        const created = Date.parse(record.createdAt);
        const due = Date.parse(record.slaDueAt);
        expect(due).toBeGreaterThan(created);
        const warningAt = created + Math.round((due - created) * 0.8);
        const sweepSla = async (ms: number) => {
          slaResult = undefined;
          api.send({ kind: "sweep-sla", at: new Date(ms).toISOString() });
          await expect.poll(() => slaResult).toBe(true);
        };
        await sweepSla(warningAt - 1);
        for (const window of [page, viewer]) {
          expect((await readQuarantine(window)).warnedAt).toBeNull();
          expect(await readNotifications(window, "quarantine.sla_warning")).toEqual([]);
        }
        expect(warningEvents(ownerCase)).toEqual([]);
        expect(warningEvents(viewerCase)).toEqual([]);

        // Open both menus first so the warning must update the existing UI.
        const bell = (window: Page) => window.getByRole("button", { name: /^Notifications(?:, .* unread)?$/ });
        await Promise.all([bell(page).click(), bell(viewer).click()]);
        const warningRow = (window: Page) => window.getByRole("menuitem", { name: /Quarantine due soon/ });
        await expect(warningRow(page)).toHaveCount(0);
        await expect(warningRow(viewer)).toHaveCount(0);
        await sweepSla(warningAt);
        await expect.poll(() => warningEvents(ownerCase).length).toBe(1);
        const warning = warningEvents(ownerCase)[0];
        const warningLink = casePath?.replace(/\/tests\/[^/]+$/u, `/quarantines/${quarantineId}`);
        expect(warning?.payload).toMatchObject({
          title: "Quarantine due soon",
          type: "quarantine.sla_warning",
          linkPath: warningLink,
        });
        await expect(warningRow(page)).toBeVisible();
        await expect(warningRow(page)).toContainText("has used 80% of its SLA.");
        await expect(warningRow(page)).toHaveAttribute("href", warningLink ?? "");
        await expect(warningRow(page)).toHaveCount(1);
        for (const window of [page, viewer]) {
          const marked = await readQuarantine(window);
          expect(marked.warnedAt).toBe(new Date(warningAt).toISOString());
          expect(marked.escalatedAt).toBeNull();
          expect(marked.overdueFlaggedAt).toBeNull();
        }
        await sweepSla(warningAt);
        const warnings = await readNotifications(page, "quarantine.sla_warning");
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toMatchObject({
          id: warning?.payload.notificationId,
          projectId: opened?.projectId,
          linkPath: warningLink,
          readAt: null,
        });
        expect(await readNotifications(viewer, "quarantine.sla_warning")).toEqual([]);
        expect(warningEvents(viewerCase)).toEqual([]);
        expect(warningEvents(ownerCase)).toHaveLength(1);
        await expect(warningRow(viewer)).toHaveCount(0);
        // Email was disabled for this warning in the Owner's real settings.
        // Escalation still delivers both channels once to the same assignee/admin.
        const escalationType = "quarantine.sla_escalated";
        await sweepSla(due - 1);
        expect((await readQuarantine(page)).escalatedAt).toBeNull();
        expect(eventsOf(ownerCase, escalationType)).toEqual([]);
        await sweepSla(due);
        await expect.poll(() => eventsOf(ownerCase, escalationType).length).toBe(1);
        const escalation = eventsOf(ownerCase, escalationType)[0];
        expect(escalation?.payload).toMatchObject({
          title: "Quarantine SLA reached",
          type: escalationType,
          linkPath: warningLink,
        });
        await expect(page.getByRole("menuitem", { name: /Quarantine SLA reached/ })).toHaveAttribute(
          "href",
          warningLink ?? "",
        );
        await expect(viewer.getByRole("menuitem", { name: /Quarantine SLA reached/ })).toHaveCount(0);
        await expect
          .poll(
            async () => {
              await sweepNotifications();
              return emailFor(escalation?.payload.notificationId).length;
            },
            { timeout: 15_000 },
          )
          .toBe(1);
        expect(emailFor(escalation?.payload.notificationId)[0]).toMatchObject({
          to: ownerEmail,
          subject: "Quarantine SLA reached",
          actionUrl: webUrl.origin + warningLink,
        });
        expect(emailFor(escalation?.payload.notificationId)[0]?.body).toContain("reached its SLA due date");
        for (const window of [page, viewer]) {
          const marked = await readQuarantine(window);
          expect(marked.escalatedAt).toBe(new Date(due).toISOString());
          expect(marked.overdueFlaggedAt).toBeNull();
        }
        const escalations = await readNotifications(page, escalationType);
        expect(escalations).toHaveLength(1);
        expect(escalations[0]).toMatchObject({
          id: escalation?.payload.notificationId,
          linkPath: warningLink,
          readAt: null,
        });
        expect(await readNotifications(viewer, escalationType)).toEqual([]);
        expect(eventsOf(viewerCase, escalationType)).toEqual([]);
        await sweepSla(due);
        await drainNotifications();
        expect(emailFor(warning?.payload.notificationId)).toEqual([]);
        expect(emails.filter((email) => email.subject === "Quarantine due soon")).toEqual([]);
        expect(emails.filter((email) => email.subject === "Quarantine SLA reached")).toHaveLength(1);
        expect(emails.filter((email) => email.subject === "Sample Maintainer mentioned you")).toHaveLength(1);
        expect(eventsOf(ownerCase, escalationType)).toHaveLength(1);
        expect(eventsOf(viewerCase, mentionType)).toHaveLength(1);
        await Promise.all([page.keyboard.press("Escape"), viewer.keyboard.press("Escape")]);

        const note = "Fixed the intermittent browser check.";
        await ownerQuarantine.getByRole("button", { name: "Close quarantine" }).click();
        const closeDialog = page.getByRole("dialog", { name: "Close quarantine" });
        await closeDialog.getByRole("radio", { name: "Resolve" }).check();
        await closeDialog.getByLabel("Resolution note").fill(note);
        await closeDialog.getByRole("button", { name: "Resolve quarantine" }).click();
        await Promise.all(
          bothPanels.map(async (panel) => {
            await expect(panel.getByText("Resolved", { exact: true })).toBeVisible();
            await expect(panel.locator("dd").getByText(note, { exact: true })).toBeVisible();
            const rows = panel.getByRole("list", { name: "Recent quarantine activity" }).getByRole("listitem");
            await expect(rows).toHaveCount(3);
            const rowTitles = ["Investigating → Resolved", "Active → Investigating", "Quarantine opened"];
            for (const [index, title] of rowTitles.entries()) {
              const row = rows.nth(index);
              await expect(row.getByText(title, { exact: true })).toBeVisible();
              await expect(row).toContainText(`User ${actorId}`);
              await expect(row.locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/u);
            }
            await expect(rows.first()).toContainText(note);
            await expect(rows.last()).toContainText(reason);
            await expect(panel.getByRole("button", { name: "Close quarantine" })).toHaveCount(0);
          }),
        );
        for (const live of [ownerCase, viewerCase]) {
          await expect
            .poll(() => quarantineEventsOf(live).map((event) => event.payload.status))
            .toEqual(["ACTIVE", "INVESTIGATING", "RESOLVED"]);
          expect(quarantineEventsOf(live).map((event) => event.payload.quarantineId)).toEqual([
            quarantineId,
            quarantineId,
            quarantineId,
          ]);
          expect(new Set(quarantineEventsOf(live).map((event) => event.eventId)).size).toBe(3);
        }
        expect(quarantineEventsOf(ownerCase).map((event) => event.eventId)).toEqual(
          quarantineEventsOf(viewerCase).map((event) => event.eventId),
        );
        await expect(page).toHaveURL(casePath ?? "");
        await expect(viewer).toHaveURL(casePath ?? "");
        expect(ownerNavigations).toBe(0);
        expect(viewerNavigations).toBe(0);
      });
    } finally {
      await viewerContext.close();
    }
  } finally {
    if (api.exitCode === null) api.kill("SIGKILL");
    await apiExit;
  }
});
