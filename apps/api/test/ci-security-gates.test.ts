import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import YAML from "yaml";

const rootDir = resolve(__dirname, "../../..");
const auditGatePath = resolve(rootDir, "scripts/audit-gate.mjs");
const workDir = mkdtempSync(join(tmpdir(), "audit-gate-"));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

type Advisory = { pkg: string; id: string; severity: "low" | "moderate" | "high" | "critical" };
type Exception = { advisory: string; package: string; expires: string };

function runGate(advisories: Advisory[], exceptions: Exception[], today = "2026-12-12") {
  const vulnerabilities: Record<string, { via: unknown[] }> = {};
  for (const advisory of advisories) {
    const entry = (vulnerabilities[advisory.pkg] ??= { via: [] });
    entry.via.push({
      severity: advisory.severity,
      title: `${advisory.pkg} advisory`,
      url: `https://github.com/advisories/${advisory.id}`,
    });
  }
  return runGateOnReport({ vulnerabilities }, exceptions, today);
}

function runGateOnReport(report: unknown, exceptions: Exception[], today = "2026-12-12") {
  const reportPath = join(workDir, `report-${Math.random().toString(36).slice(2)}.json`);
  const exceptionsPath = join(workDir, `exceptions-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(reportPath, JSON.stringify(report));
  writeFileSync(
    exceptionsPath,
    JSON.stringify({ exceptions: exceptions.map((e) => ({ ...e, reason: "test fixture" })) }),
  );
  const result = spawnSync(
    "node",
    [auditGatePath, "--report", reportPath, "--exceptions", exceptionsPath, "--today", today],
    { cwd: rootDir, encoding: "utf-8" },
  );
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe("CI security gates [FR-SEC-06]", () => {
  it("[SC-SEC-011] the audit gate fails on a high or critical advisory with no exception", () => {
    const high = runGate([{ pkg: "left-pad", id: "GHSA-aaaa-bbbb-cccc", severity: "high" }], []);
    expect(high.status).toBe(1);
    expect(high.output).toContain("HIGH left-pad GHSA-aaaa-bbbb-cccc");

    const critical = runGate([{ pkg: "left-pad", id: "GHSA-aaaa-bbbb-dddd", severity: "critical" }], []);
    expect(critical.status).toBe(1);
    expect(critical.output).toContain("CRITICAL left-pad");
  });

  it("[SC-SEC-011] the audit gate ignores low and moderate advisories", () => {
    const result = runGate(
      [
        { pkg: "left-pad", id: "GHSA-aaaa-bbbb-eeee", severity: "moderate" },
        { pkg: "is-odd", id: "GHSA-aaaa-bbbb-ffff", severity: "low" },
      ],
      [],
    );
    expect(result.status).toBe(0);
    expect(result.output).toContain("audit-gate: passed (0 high/critical finding(s)");
  });

  it("[SC-SEC-011] an unexpired exception lets a known advisory pass, an expired one fails", () => {
    const advisory: Advisory = { pkg: "effect", id: "GHSA-aaaa-bbbb-gggg", severity: "high" };
    const exception: Exception = { advisory: advisory.id, package: advisory.pkg, expires: "2027-01-24" };

    expect(runGate([advisory], [exception]).status).toBe(0);

    const expired = runGate([advisory], [exception], "2027-01-25");
    expect(expired.status).toBe(1);
    expect(expired.output).toContain("exception EXPIRED on 2027-01-24");
  });

  it("[SC-SEC-011] an exception for another package does not cover the advisory", () => {
    const result = runGate(
      [{ pkg: "left-pad", id: "GHSA-aaaa-bbbb-hhhh", severity: "high" }],
      [{ advisory: "GHSA-aaaa-bbbb-hhhh", package: "other-package", expires: "2027-01-24" }],
    );
    expect(result.status).toBe(1);
  });

  it.each([
    {
      // What `npm audit --json` prints when the registry is unreachable (npm 11.6.2).
      name: "an npm error reply",
      report: {
        message: "request to http://127.0.0.1:9/-/npm/v1/security/advisories/bulk failed, reason: connect ECONNREFUSED",
        error: { summary: "", detail: "" },
      },
      reason: "connect ECONNREFUSED",
    },
    {
      name: "an error next to an empty vulnerabilities object",
      report: {
        error: { code: "ENOLOCK", summary: "This command requires an existing lockfile." },
        vulnerabilities: {},
      },
      reason: "This command requires an existing lockfile.",
    },
    { name: "a report without vulnerabilities", report: { auditReportVersion: 2 }, reason: "vulnerabilities" },
    { name: "a vulnerabilities list", report: { vulnerabilities: [] }, reason: "vulnerabilities" },
    { name: "null vulnerabilities", report: { vulnerabilities: null }, reason: "vulnerabilities" },
    { name: "a non-object vulnerabilities value", report: { vulnerabilities: true }, reason: "vulnerabilities" },
    { name: "a null report", report: null, reason: "vulnerabilities" },
  ])("[SC-SEC-011] the audit gate exits 2 instead of passing on $name", ({ report, reason }) => {
    const result = runGateOnReport(report, []);
    expect(result.status).toBe(2);
    expect(result.output).toContain("audit-gate: could not run npm audit");
    expect(result.output).toContain(reason);
    expect(result.output).not.toContain("audit-gate: passed");
  });

  it("[SC-SEC-011] the audit gate passes on a clean report with no advisories", () => {
    const result = runGateOnReport({ vulnerabilities: {} }, []);
    expect(result.status).toBe(0);
    expect(result.output).toContain("audit-gate: passed (0 high/critical finding(s)");
  });

  it("[SC-SEC-011] CI runs the audit gate and a blocking gitleaks scan in the required verify job", () => {
    const workflow = YAML.parse(readFileSync(resolve(rootDir, ".github/workflows/ci.yml"), "utf-8")) as {
      jobs: Record<string, { name?: string; steps: { run?: string; uses?: string; "continue-on-error"?: unknown }[] }>;
    };
    const verify = Object.values(workflow.jobs).find((job) => job.name === "Verify Quality Gates");
    if (!verify) throw new Error("Verify Quality Gates job not found in ci.yml");

    const audit = verify.steps.find((step) => step.run === "npm run audit");
    expect(audit).toBeDefined();
    expect(audit?.["continue-on-error"] ?? false).toBe(false);

    const gitleaks = verify.steps.find((step) => step.uses?.startsWith("gitleaks/gitleaks-action@"));
    expect(gitleaks).toBeDefined();
    expect(gitleaks?.["continue-on-error"] ?? false).toBe(false);

    const packageJson = JSON.parse(readFileSync(resolve(rootDir, "package.json"), "utf-8")) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts.audit).toBe("node scripts/audit-gate.mjs");
  });
});

/** Runs the gate without --report, so it calls the real `npm audit`, with extra npm settings inherited. */
async function runLiveGate(registry: string, inherited: { env?: Record<string, string>; npmrc?: string }) {
  const id = Math.random().toString(36).slice(2);
  const userConfig = join(workDir, `npmrc-${id}`);
  const exceptionsPath = join(workDir, `exceptions-${id}.json`);
  const globalConfig = join(workDir, `global-npmrc-${id}`);
  writeFileSync(userConfig, inherited.npmrc ?? "");
  writeFileSync(globalConfig, "");
  writeFileSync(exceptionsPath, JSON.stringify({ exceptions: [] }));

  // Start without the settings of whoever runs the tests. Names match in any case because Vitest upper-cases
  // them on Windows, where NPM_CONFIG_USERCONFIG would then win over the lowercase name set below.
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key)));

  const child = spawn("node", [auditGatePath, "--exceptions", exceptionsPath], {
    cwd: rootDir,
    timeout: 100_000,
    env: {
      ...cleanEnv,
      npm_config_registry: registry,
      npm_config_userconfig: userConfig,
      npm_config_globalconfig: globalConfig,
      npm_config_cache: join(workDir, `cache-${id}`),
      npm_config_noproxy: "127.0.0.1",
      npm_config_fetch_retries: "0",
      ...inherited.env,
    },
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));
  const status = await new Promise<number | null>((done, fail) => {
    child.on("error", fail);
    child.on("close", done);
  });
  return { status, output };
}

/** Every registry package in the lockfile as name@version: what a complete audit has to submit. */
function lockfilePackages() {
  const lockfile = JSON.parse(readFileSync(resolve(rootDir, "package-lock.json"), "utf-8")) as {
    packages: Record<string, { name?: string; version?: string; link?: boolean }>;
  };
  const installed = Object.entries(lockfile.packages).filter(
    ([path, entry]) => path.includes("node_modules/") && !entry.link,
  );
  return [
    ...new Set(installed.map(([path, entry]) => `${entry.name ?? path.split("node_modules/").pop()}@${entry.version}`)),
  ].sort();
}

describe("audit gate against a local stub registry [FR-SEC-06]", () => {
  // husky is a dev-only dependency; fastify is a peer dependency and belongs to a workspace, not to the root.
  const vulnerable = ["husky", "fastify"];
  // Each case uses its own registry path (/<case>/), so concurrent cases do not mix.
  const submitted = new Map<string, string[]>();
  const registry = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const [, caseId = "", ...rest] = (request.url ?? "").split("/");
      const url = rest.join("/");
      response.setHeader("content-type", "application/json");
      if (url === "-/npm/v1/security/advisories/bulk") {
        const raw = Buffer.concat(chunks);
        const body = request.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw;
        const versions = JSON.parse(body.toString("utf-8")) as Record<string, string[]>;
        submitted.set(
          caseId,
          Object.entries(versions)
            // npm also submits our own private workspaces, which are not registry packages.
            .filter(([name]) => !name.startsWith("@testpulse/"))
            .flatMap(([name, list]) => list.map((version) => `${name}@${version}`))
            .sort(),
        );
        const advisories = vulnerable.map((name, index) => [
          name,
          [
            {
              id: index + 1,
              url: `https://github.com/advisories/GHSA-stub-${name}`,
              title: "stub advisory",
              severity: "high",
              vulnerable_versions: ">=0",
            },
          ],
        ]);
        response.end(JSON.stringify(Object.fromEntries(advisories)));
        return;
      }
      response.end(JSON.stringify({ name: decodeURIComponent(url), "dist-tags": {}, versions: {} }));
    });
  });
  let registryUrl = "";

  beforeAll(async () => {
    await new Promise<void>((done) => registry.listen(0, "127.0.0.1", done));
    registryUrl = `http://127.0.0.1:${(registry.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    registry.closeAllConnections();
    await new Promise((done) => registry.close(done));
  });

  it.concurrent.each<{ name: string; env?: Record<string, string>; npmrc?: string }>([
    { name: "no extra settings" },
    { name: "npm_config_offline=true", env: { npm_config_offline: "true" } },
    { name: "npm_config_omit=dev", env: { npm_config_omit: "dev" } },
    { name: "npm_config_omit=peer", env: { npm_config_omit: "peer" } },
    { name: "npm_config_omit=optional", env: { npm_config_omit: "optional" } },
    { name: "NODE_ENV=production", env: { NODE_ENV: "production" } },
    { name: "npm_config_workspace", env: { npm_config_workspace: "@testpulse/shared" } },
    { name: "NPM_CONFIG_WORKSPACE in upper case", env: { NPM_CONFIG_WORKSPACE: "@testpulse/shared" } },
    { name: "npm_config_workspaces=false", env: { npm_config_workspaces: "false" } },
    { name: "offline and omit in .npmrc", npmrc: "offline=true\nomit[]=dev\nomit[]=peer\n" },
    { name: "workspaces=false in .npmrc", npmrc: "workspaces=false\n" },
  ])(
    "[SC-SEC-011] the audit gate still checks every lockfile package with $name",
    async (inherited) => {
      const caseId = inherited.name.replace(/\W+/g, "-");
      const result = await runLiveGate(`${registryUrl}/${caseId}/`, inherited);
      expect(result.output).toContain("HIGH husky GHSA-stub-husky");
      expect(result.output).toContain("HIGH fastify GHSA-stub-fastify");
      expect(result.status).toBe(1);
      expect(submitted.get(caseId)).toEqual(lockfilePackages());
    },
    120_000,
  );

  it("[SC-SEC-011] a workspace filter in .npmrc exits 2 instead of passing", async () => {
    const result = await runLiveGate(`${registryUrl}/npmrc-workspace/`, { npmrc: "workspace=@testpulse/shared\n" });
    expect(result.output).toContain('remove any "workspace" line from .npmrc');
    expect(result.output).not.toContain("audit-gate: passed");
    expect(result.status).toBe(2);
  }, 120_000);

  it("[SC-SEC-011] inherited offline mode with an unreachable registry exits 2 instead of passing", async () => {
    const result = await runLiveGate("http://127.0.0.1:9", { env: { npm_config_offline: "true" } });
    expect(result.output).toContain("audit-gate: could not run npm audit");
    expect(result.output).not.toContain("audit-gate: passed");
    expect(result.status).toBe(2);
  }, 120_000);
});
