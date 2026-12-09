import { fork, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const root = new URL("../../../", import.meta.url);
const repoPath = (relative: string) => fileURLToPath(new URL(relative, root));
const playwrightCli = createRequire(import.meta.url).resolve("@playwright/test/cli");

// Don't capture the disposable password, verification token, cookie or ingestion key.
test.use({ trace: "off", screenshot: "off", video: "off" });

test("[SC-E2E-001] a new workspace sees the Playwright reporter stream an example run", async ({
  page,
  baseURL,
}, info) => {
  test.setTimeout(75_000);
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
  let token: string | undefined;
  const email = `journey-${randomUUID()}@example.test`;
  const password = randomUUID();
  const orgSuffix = randomUUID().slice(0, 8);
  const orgName = `Reporter Example ${orgSuffix}`;
  api.on("message", (message: unknown) => {
    if (!message || typeof message !== "object" || !("kind" in message)) return;
    if (message.kind === "ready") apiReady = true;
    if (
      message.kind === "verification" &&
      "to" in message &&
      message.to === email &&
      "token" in message &&
      typeof message.token === "string"
    ) {
      token = message.token;
    }
  });
  // once installs an error handler; this promise is also consumed on fixture cleanup.
  const apiExit = once(api, "exit").catch(() => undefined);
  try {
    await expect.poll(() => apiReady || api.exitCode !== null, { timeout: 15_000 }).toBe(true);
    expect(apiReady, "isolated API booted against the migrated test database and Redis").toBe(true);
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Sample Maintainer");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    await expect.poll(() => Boolean(token), { message: "fixture mailbox received verification" }).toBe(true);

    await page.goto("/verify-email");
    await page.getByLabel("Verification token").fill(token ?? "");
    await page.getByRole("button", { name: "Verify email" }).click();
    await page.getByRole("link", { name: "Continue to Sign in" }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((url) => url.pathname !== "/login");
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

    let joined = false;
    let progressReceived = false;
    page.on("websocket", (socket) => {
      if (new URL(socket.url()).host !== apiUrl.host) return;
      let joinId: string | undefined;
      socket.on("framesent", ({ payload }) => {
        if (typeof payload === "string") joinId = /^42(\d+)\["join:project",/.exec(payload)?.[1] ?? joinId;
      });
      socket.on("framereceived", ({ payload }) => {
        if (typeof payload !== "string") return;
        if (joinId && payload === `43${joinId}[{"ok":true}]`) joined = true;
        if (payload.startsWith('42["run:progress",')) progressReceived = true;
      });
    });
    await page.goto("/runs");
    const running = page.getByRole("region", { name: "Running now" });
    await expect(running.getByText("No test runs in progress.")).toBeVisible();
    await expect.poll(() => joined, { message: "browser joined the real project room" }).toBe(true);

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
      await expect(running.getByText("1 / 2 reported · 0 failed")).toBeVisible({ timeout: 12_000 });
      expect(progressReceived, "the real socket delivered a progress event before the run could finish").toBe(true);
      const liveLink = running.getByRole("link", { name: "Open live run 1" });
      const detailPath = await liveLink.getAttribute("href");
      expect(detailPath).toBe(`/o/reporter-example-${orgSuffix}/p/browser-checks/runs/1`);
      await writeFile(gate, "");
      expect(await exit).toEqual({ code: 1, signal: null });
      expect(deliveryWarning, "the reporter reported no delivery failure").toBe(false);
      await expect(running.getByText("No test runs in progress.")).toBeVisible();
      await page.getByRole("link", { name: "Run #1" }).click();
      await expect(page).toHaveURL(detailPath ?? "");
      await expect(page.getByText("example success", { exact: true })).toHaveCount(1);
      await expect(page.getByText("example failure", { exact: true })).toHaveCount(1);
      await page.getByRole("button", { name: "Show error for example failure" }).click();
      await expect(
        page.getByText("Intentional failure from the reporter journey", { exact: false }).first(),
      ).toBeVisible();
    } finally {
      if (reporter.exitCode === null) reporter.kill("SIGKILL");
      await exit;
    }
  } finally {
    if (api.exitCode === null) api.kill("SIGKILL");
    await apiExit;
  }
});
