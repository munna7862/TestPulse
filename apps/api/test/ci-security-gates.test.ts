import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
