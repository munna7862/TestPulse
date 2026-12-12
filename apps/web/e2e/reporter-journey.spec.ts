import { fork, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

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
    });
  });
  return { joined: () => joined, progress: () => progressReceived, annotation: () => annotationReceived };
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

test("[SC-E2E-001] [SC-E2E-002] [SC-ANN-025] two members share a real Playwright run and live case comment", async ({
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
            REPORTER_FIXTURE_OUTPUT: info.outputPath("reporter"),
            REPORTER_FIXTURE_GATE: gate,
          },
          stdio: ["ignore", "ignore", "pipe"],
        },
      );
      let deliveryWarning = false;
      reporter.stderr?.on("data", () => {
        // The fixture's expected test error goes to the list reporter's stdout, not stderr.
        deliveryWarning = true;
      });
      const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null } | null>((resolve) => {
        reporter.once("close", (code, signal) => resolve({ code, signal }));
        reporter.once("error", () => resolve(null));
      });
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
        expect(await exit).toEqual({ code: 1, signal: null });
        expect(deliveryWarning, "the reporter reported no delivery failure").toBe(false);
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
        if (reporter.exitCode === null) reporter.kill("SIGKILL");
        await exit;
      }

      await test.step("the authenticated Viewer receives an authoritative comment without a reload", async () => {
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

        await Promise.all([
          page.getByRole("button", { name: "Show comments" }).click(),
          viewer.getByRole("button", { name: "Show comments" }).click(),
        ]);
        const own = page.getByRole("region", { name: "Comments" });
        const other = viewer.getByRole("region", { name: "Comments" });
        await expect(own.getByText("No comments yet.")).toBeVisible();
        await expect(other.getByText("No comments yet.")).toBeVisible();
        await expect(other.getByRole("button", { name: "Post comment" })).toHaveCount(0);
        let viewerNavigations = 0;
        viewer.on("framenavigated", (frame) => {
          if (frame === viewer.mainFrame()) viewerNavigations++;
        });

        const comment = "The reporter journey reproduced this failure.";
        await own.getByRole("textbox", { name: "Comment", exact: true }).fill(comment);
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
