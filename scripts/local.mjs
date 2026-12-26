#!/usr/bin/env node
// One-command local TestPulse (`npm run local`): runs the whole app on this computer with no hosting.
//
// What it does, in order:
//   1. Starts PostgreSQL 16 in this process (embedded-postgres, data in .pg-dev/, the same as `npm run db:start`).
//   2. Finds Redis 7: a reachable REDIS_URL or port 6379, else starts one with redis-server, Memurai or WSL.
//   3. Applies migrations to that local database only (a hosted DATABASE_URL in .env is never used here).
//   4. Builds once (again after `git pull` or with --rebuild), then starts the API with workers in-process
//      and the web app. Ctrl+C stops everything.
//
// Usage: npm run local                (start; open http://localhost:3000)
//        npm run local -- --rebuild   (force a fresh build)
//        npm run local -- --smoke     (start, check health, stop; used by the Local mode workflow)
// Docs: docs/ops/local-mode.md
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const args = new Set(process.argv.slice(2));
const smoke = args.has("--smoke");
const stateDir = path.join(root, ".local-mode");
const ports = {
  pg: Number(process.env.PG_LOCAL_PORT ?? 5433),
  redis: Number(process.env.LOCAL_REDIS_PORT ?? 6380),
  api: 4000,
  web: 3000,
};

const children = [];
const cleanups = [];
let shuttingDown = false;
let sawVerificationEmail = false;

function log(message) {
  console.info(`[local] ${message}`);
}

function fail(message) {
  console.error(`\n[local] ${message}\n`);
  return shutdown(1);
}

/** Minimal KEY=VALUE reader for the repo-root .env (comments and blank lines skipped, quotes stripped). */
function parseEnvFile(text) {
  const values = {};
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/u.exec(line);
    if (!match || line.trimStart().startsWith("#")) continue;
    values[match[1]] = match[2].replace(/^(['"])(.*)\1$/u, "$2");
  }
  return values;
}

function readDotEnv() {
  const file = path.join(root, ".env");
  return existsSync(file) ? parseEnvFile(readFileSync(file, "utf8")) : {};
}

/** Stable per-machine secrets in .local-mode/ (git-ignored), so sign-ins survive restarts. */
function localSecrets() {
  const file = path.join(stateDir, "secrets.json");
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const secrets = {
    JWT_ACCESS_SECRET: randomBytes(48).toString("base64url"),
    JWT_REFRESH_SECRET: randomBytes(48).toString("base64url"),
    WEBHOOK_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    UNSUBSCRIBE_SIGNING_SECRET: randomBytes(48).toString("base64url"),
  };
  writeFileSync(file, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });
  return secrets;
}

/** Sends a RESP PING; resolves true only for a +PONG reply. */
function pingRedis(port, host = "127.0.0.1", timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("error", () => done(false));
    socket.once("connect", () => socket.write("*1\r\n$4\r\nPING\r\n"));
    socket.once("data", (data) => done(data.toString().startsWith("+PONG")));
  });
}

/** Asks a Redis that local mode started to save and stop (a killed wsl.exe can leave redis-server running in WSL). */
function shutdownRedis(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    const done = () => {
      socket.destroy();
      resolve();
    };
    socket.setTimeout(2000, done);
    socket.once("error", done);
    socket.once("close", done);
    socket.once("connect", () => socket.write("*2\r\n$8\r\nSHUTDOWN\r\n$4\r\nSAVE\r\n"));
  });
}

function portOpen(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.setTimeout(1000, () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
  });
}

async function waitFor(check, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} did not become ready within ${Math.round(timeoutMs / 1000)} s`);
}

function commandWorks(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { stdio: "ignore", timeout: 20_000, windowsHide: true });
  return result.status === 0;
}

function prefixed(child, name) {
  for (const stream of [child.stdout, child.stderr]) {
    let buffer = "";
    stream?.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/u);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        console.info(`[${name}] ${line}`);
        if (line.includes("[Mailer:Verification]")) sawVerificationEmail = true;
        if (/^(Verification|Reset|Accept) URL:/u.test(line)) {
          log("Local mode sends no real email: open the URL above in your browser to continue.");
        }
      }
    });
  }
}

/** Starts a long-running child; if it stops on its own, local mode stops too. */
function start(name, command, commandArgs, options) {
  const child = spawn(command, commandArgs, { ...options, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  children.push(child);
  prefixed(child, name);
  child.once("exit", (code, signal) => {
    // Ctrl+C reaches every process in the terminal, so a child may stop just before our own handler runs.
    setTimeout(() => {
      if (!shuttingDown) void fail(`${name} stopped unexpectedly (${signal ?? `exit code ${code}`}).`);
    }, 1000);
  });
  child.once("error", (error) => {
    if (!shuttingDown) void fail(`${name} could not start: ${error.message}`);
  });
  return child;
}

/** Runs a step to completion with output shown; rejects on a non-zero exit. */
function run(name, command, commandArgs, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { ...options, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${name} failed (exit code ${code})`))));
  });
}

function npm(commandArgs, options) {
  // `npm run local` sets npm_execpath, so npm runs through this Node without a shell on every platform.
  const npmCli = process.env.npm_execpath;
  if (npmCli?.endsWith(".js")) return run("npm", process.execPath, [npmCli, ...commandArgs], options);
  return run("npm", isWindows ? "npm.cmd" : "npm", commandArgs, { ...options, shell: isWindows });
}

const stopSignals = ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"];

/** Ctrl+C, closing the window and Ctrl+Break all stop everything; replaces handlers that libraries added. */
function installSignalHandlers() {
  for (const signal of stopSignals) {
    process.removeAllListeners(signal);
    process.on(signal, () => void shutdown(0));
  }
}

async function startPostgres() {
  if (await portOpen(ports.pg)) {
    log(`PostgreSQL is already running on port ${ports.pg} (for example \`npm run db:start\`); using it.`);
    return;
  }
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  // The library adds its own SIGINT/SIGTERM handlers that call process.exit before our cleanup has run.
  installSignalHandlers();
  const databaseDir = path.join(root, ".pg-dev");
  let pgLog = "";
  const pg = new EmbeddedPostgres({
    databaseDir,
    port: ports.pg,
    user: "postgres",
    password: "postgres",
    persistent: true,
    // Windows would otherwise create a WIN1252 database that cannot store every test name.
    initdbFlags: isWindows ? ["--encoding=UTF8", "--locale=C"] : [],
    onLog: (message) => {
      pgLog = (pgLog + message).slice(-4000);
    },
  });
  if (!existsSync(path.join(databaseDir, "PG_VERSION"))) {
    log(`Creating a new PostgreSQL 16 database in ${databaseDir} (first run only)...`);
    await pg.initialise();
  }
  if (isWindows) {
    // postgres.exe refuses to run from an Administrator terminal; pg_ctl drops those rights first.
    const pgCtl = path.join(root, "node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe");
    const logFile = path.join(stateDir, "postgres.log");
    const started = spawnSync(pgCtl, ["start", "-D", databaseDir, "-w", "-t", "60", "-l", logFile], {
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env, PGPORT: String(ports.pg) },
    });
    if (started.status !== 0) {
      const tail = existsSync(logFile) ? readFileSync(logFile, "utf8").slice(-2000) : "";
      throw new Error(`PostgreSQL did not start (pg_ctl exit code ${started.status}).\n${tail.trim()}`);
    }
    cleanups.push(() =>
      spawnSync(pgCtl, ["stop", "-D", databaseDir, "-m", "fast", "-w"], { stdio: "ignore", windowsHide: true }),
    );
  } else {
    try {
      await pg.start();
    } catch (error) {
      throw new Error(`PostgreSQL did not start. ${error instanceof Error ? error.message : ""}\n${pgLog.trim()}`, {
        cause: error,
      });
    }
    cleanups.push(() => Promise.race([pg.stop(), new Promise((resolve) => setTimeout(resolve, 10_000))]));
  }
  // pg.createDatabase() only works after pg.start(), which Windows does not use, so create it directly.
  const admin = pg.getPgClient("postgres");
  await admin.connect();
  const existing = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'testpulse'");
  if (!existing.rowCount) await admin.query("CREATE DATABASE testpulse");
  await admin.end();
  const client = pg.getPgClient("testpulse");
  await client.connect();
  const { rows } = await client.query("SHOW server_encoding");
  await client.end();
  // SQL_ASCII keeps UTF-8 bytes as they are; any other single-byte encoding (such as WIN1252) cannot.
  if (!["UTF8", "SQL_ASCII"].includes(rows[0]?.server_encoding)) {
    log(
      `Warning: the database in ${databaseDir} uses ${rows[0]?.server_encoding} text encoding, so some test names may ` +
        "not save. Stop TestPulse, rename that folder, and run `npm run local` again to create a fresh UTF-8 database.",
    );
  }
  log(`PostgreSQL 16 is running on port ${ports.pg}.`);
}

/** Returns a REDIS_URL, starting a local Redis when none is reachable. */
async function resolveRedis(dotEnv) {
  const configured = process.env.REDIS_URL ?? dotEnv.REDIS_URL ?? "redis://127.0.0.1:6379";
  if (configured) {
    try {
      const url = new URL(configured);
      const local = ["localhost", "127.0.0.1"].includes(url.hostname);
      if (local && !url.password && (await pingRedis(Number(url.port || 6379)))) {
        log(`Using the Redis already running at ${url.host}.`);
        return `redis://127.0.0.1:${url.port || 6379}`;
      }
    } catch {
      // Not a URL; fall through to starting one.
    }
  }
  if (await pingRedis(ports.redis)) {
    log(`Using the Redis already running on port ${ports.redis}.`);
    return `redis://127.0.0.1:${ports.redis}`;
  }

  const redisUrl = `redis://127.0.0.1:${ports.redis}`;
  // LOCAL_REDIS_VIA=redis-server|wsl picks one way (the Local mode workflow tests each).
  const only = process.env.LOCAL_REDIS_VIA;
  const allowed = (way) => !only || only === way;
  const serverArgs = ["--port", String(ports.redis), "--bind", "127.0.0.1"];
  for (const binary of ["redis-server", "memurai"]) {
    if (allowed("redis-server") && commandWorks(binary, ["--version"])) {
      log(`Starting Redis with ${binary} on port ${ports.redis}...`);
      start("redis", binary, serverArgs, { cwd: stateDir });
      cleanups.push(() => shutdownRedis(ports.redis));
      return redisUrl;
    }
  }
  if (allowed("wsl") && isWindows && commandWorks("wsl.exe", ["-e", "redis-server", "--version"])) {
    log(`Starting Redis inside WSL on port ${ports.redis}...`);
    start("redis", "wsl.exe", ["-e", "redis-server", ...serverArgs], { cwd: stateDir });
    cleanups.push(() => shutdownRedis(ports.redis));
    return redisUrl;
  }
  return undefined;
}

const redisHelp = `TestPulse needs Redis 7, and none was found. Install one of these once, then run \`npm run local\` again:
  - Windows: in PowerShell run \`wsl --install\`, restart, then in Ubuntu run \`sudo apt install redis-server\`.
    Or install Memurai Developer (https://www.memurai.com/), a Redis-compatible server for Windows.
  - macOS: \`brew install redis\`. Linux: \`sudo apt install redis-server\` or your distribution's package.
Or set REDIS_URL in .env to a Redis on this computer.`;

function buildStamp(webEnv) {
  const git = (gitArgs) =>
    spawnSync("git", gitArgs, { cwd: root, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 }).stdout ??
    "";
  const lockfile = path.join(root, "package-lock.json");
  const publicEnv = Object.keys(webEnv)
    .filter((key) => key.startsWith("NEXT_PUBLIC_"))
    .sort()
    .map((key) => `${key}=${webEnv[key]}`)
    .join("\n");
  return createHash("sha256")
    .update(git(["rev-parse", "HEAD"]).trim() || "no-git")
    .update(git(["diff", "HEAD"])) // edits that are not committed yet
    .update(existsSync(lockfile) ? readFileSync(lockfile) : "")
    .update(publicEnv)
    .digest("hex");
}

async function buildIfNeeded(buildEnv) {
  const stampFile = path.join(stateDir, "build-stamp");
  const stamp = buildStamp(buildEnv);
  const built =
    existsSync(path.join(root, "apps/api/dist/server.js")) && existsSync(path.join(root, "apps/web/.next/BUILD_ID"));
  const previous = existsSync(stampFile) ? readFileSync(stampFile, "utf8").trim() : "";
  if (built && previous === stamp && !args.has("--rebuild")) {
    log("Build is up to date.");
    return;
  }
  log("Building TestPulse (a few minutes the first time, and again after each update)...");
  await npm(["run", "build"], { cwd: root, env: buildEnv });
  writeFileSync(stampFile, `${stamp}\n`);
}

async function getJson(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return { status: response.status, body: await response.json().catch(() => undefined) };
  } catch {
    return { status: 0, body: undefined };
  }
}

async function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  log("Stopping TestPulse...");
  const running = children.filter((child) => child.exitCode === null && child.signalCode === null && child.pid);
  const exited = running.map((child) => new Promise((resolve) => child.once("exit", resolve)));
  for (const child of running) {
    if (isWindows) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  }
  const settled = await Promise.race([
    Promise.all(exited).then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 15_000)),
  ]);
  if (!settled) for (const child of running) if (child.exitCode === null) child.kill("SIGKILL");
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup();
    } catch (error) {
      console.error("[local] cleanup failed", error);
    }
  }
  process.exit(code);
}

async function main() {
  const [major] = process.versions.node.split(".").map(Number);
  if (major < 24) return fail(`TestPulse needs Node.js 24 or newer; this is Node.js ${process.versions.node}.`);
  if (!existsSync(path.join(root, "node_modules"))) return fail("Run `npm install` once first, then `npm run local`.");
  mkdirSync(stateDir, { recursive: true });
  installSignalHandlers();

  const dotEnv = readDotEnv();
  await startPostgres();
  const redisUrl = await resolveRedis(dotEnv);
  if (!redisUrl) return fail(redisHelp);
  await waitFor(() => pingRedis(Number(new URL(redisUrl).port)), 30_000, "Redis");

  const databaseUrl = `postgresql://postgres:postgres@localhost:${ports.pg}/testpulse`;
  const shared = {
    ...dotEnv,
    ...process.env,
    ...localSecrets(),
    // Local mode always uses this computer's database, Redis and console email, whatever .env says.
    DATABASE_URL: databaseUrl,
    DIRECT_URL: databaseUrl,
    REDIS_URL: redisUrl,
    MAIL_TRANSPORT: "console",
    RUN_WORKERS_IN_PROCESS: "true",
    DEPLOYMENT_PROFILE: "free",
    TRUST_PROXY: "false",
    PORT: String(ports.api),
    HOST: "127.0.0.1", // reachable from this computer only
    WEB_ORIGIN: `http://localhost:${ports.web}`,
    APP_URL: `http://localhost:${ports.web}`,
    OAUTH_REDIRECT_BASE_URL: `http://localhost:${ports.web}`,
    API_INTERNAL_URL: `http://127.0.0.1:${ports.api}`,
    API_PUBLIC_URL: `http://localhost:${ports.api}`,
    NEXT_PUBLIC_SOCKET_URL: `http://localhost:${ports.api}`,
    NEXT_PUBLIC_APP_URL: `http://localhost:${ports.web}`,
    NEXT_TELEMETRY_DISABLED: "1",
    TURBO_TELEMETRY_DISABLED: "1",
  };
  delete shared.RESEND_API_KEY;
  delete shared.VERCEL;
  const webEnv = { ...shared };
  delete webEnv.NODE_ENV; // `next start` sets production itself.
  const apiEnv = { ...shared, NODE_ENV: "development" };

  log("Applying database migrations to the local database...");
  await run(
    "migrations",
    process.execPath,
    [path.join(root, "node_modules/prisma/build/index.js"), "migrate", "deploy"],
    {
      cwd: path.join(root, "packages/db"),
      env: apiEnv,
    },
  );
  await buildIfNeeded({ ...webEnv, NODE_ENV: "production" });

  for (const port of [ports.api, ports.web]) {
    if (await portOpen(port)) return fail(`Port ${port} is already in use. Stop whatever is using it and try again.`);
  }
  start("api", process.execPath, [path.join(root, "apps/api/dist/server.js")], {
    cwd: path.join(root, "apps/api"),
    env: apiEnv,
  });
  start(
    "web",
    process.execPath,
    [
      path.join(root, "node_modules/next/dist/bin/next"),
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(ports.web),
    ],
    {
      cwd: path.join(root, "apps/web"),
      env: webEnv,
    },
  );

  let health;
  await waitFor(
    async () => {
      health = await getJson(`http://127.0.0.1:${ports.api}/health`);
      return health.status === 200;
    },
    120_000,
    "The API",
  );
  await waitFor(
    async () => (await getJson(`http://127.0.0.1:${ports.web}/healthz`)).status === 200,
    120_000,
    "The web app",
  );

  const dependencies = health?.body?.data?.dependencies ?? {};
  console.info(`
[local] TestPulse is running at http://localhost:${ports.web}
[local]   Database: ${dependencies.database ?? "unknown"} · Redis: ${dependencies.redis ?? "unknown"}
[local]   Sign up there. No real email is sent: the verification link is printed here as [Mailer:Verification].
[local]   Point the Playwright reporter at http://localhost:${ports.api} with a project key from the app.
[local]   Press Ctrl+C to stop. Your data stays in .pg-dev/ for next time.
`);

  if (smoke) {
    // Sign up a throwaway account the way the web app does, and expect the verification email in the API log.
    const register = await fetch(`http://127.0.0.1:${ports.api}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: `http://localhost:${ports.web}` },
      body: JSON.stringify({
        email: `smoke-${Date.now()}@example.test`,
        password: "local-mode-smoke-1",
        name: "Smoke",
      }),
    }).catch(() => undefined);
    await waitFor(async () => sawVerificationEmail, 15_000, "The verification email").catch(() => undefined);
    const page = await fetch(`http://127.0.0.1:${ports.web}/login`).catch(() => undefined);
    const checks = {
      database: dependencies.database === "up",
      redis: dependencies.redis === "up",
      loginPage: page?.status === 200,
      signup: register?.status === 202,
      verificationEmail: sawVerificationEmail,
    };
    const ok = Object.values(checks).every(Boolean);
    log(`Smoke check ${ok ? "passed" : "FAILED"}: ${JSON.stringify(checks)}`);
    return shutdown(ok ? 0 : 1);
  }
}

main().catch((error) => fail(error instanceof Error ? error.message : `Unexpected error: ${String(error)}`));
