#!/usr/bin/env node
// Dependency audit gate (AGENTS.md quality gates, security skill §2).
//
// Fails when `npm audit` reports any HIGH or CRITICAL advisory, unless that exact advisory (GHSA ID)
// is listed in security/audit-exceptions.json with a reason, the affected package, and an expiry
// date. Expired exceptions also fail, so accepted risk cannot rot silently.
//
// Usage: node scripts/audit-gate.mjs            (exit 0 = pass, 1 = fail, 2 = could not run audit)
// Tests (SC-SEC-011) can pass a saved report instead of running npm audit:
//   node scripts/audit-gate.mjs --report <audit.json> [--exceptions <exceptions.json>] [--today YYYY-MM-DD]
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BLOCKING = new Set(["high", "critical"]);

function option(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

// Settings inherited from the shell or an .npmrc can make npm skip packages, or (offline) skip the check and still
// report zero findings. Flags beat both sources. `--workspaces=null` restores npm's default; plain `--workspaces`
// would skip lockfile entries that no workspace depends on.
const SCOPE_FLAGS = "--offline=false --include=dev --include=optional --include=peer --workspaces=null";

function runAudit() {
  // An inherited `workspace` filter has no "off" flag, so drop the variable. npm accepts it in any case.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_workspace$/i.test(key)));
  try {
    // `npm config` refuses to run while a workspace filter is active, which here can only come from an .npmrc.
    execSync("npm config get workspace --workspaces=null", { cwd: root, env, stdio: "pipe" });
  } catch (error) {
    console.error(
      `audit-gate: could not run npm audit: npm config check failed; remove any "workspace" line from .npmrc\n${error?.stderr ?? error}`,
    );
    process.exit(2);
  }
  try {
    return execSync(`npm audit --json ${SCOPE_FLAGS}`, {
      cwd: root,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch (error) {
    // npm audit exits non-zero when vulnerabilities exist; the JSON report is still on stdout.
    if (error && typeof error === "object" && "stdout" in error && error.stdout) return String(error.stdout);
    console.error("audit-gate: could not run npm audit", error);
    process.exit(2);
  }
}

const reportPath = option("--report");
const exceptionsPath = option("--exceptions") ?? path.join(root, "security", "audit-exceptions.json");
const report = JSON.parse(reportPath ? readFileSync(reportPath, "utf8") : runAudit());
// When the registry is unreachable, npm still prints JSON ({ message, error }) but no vulnerabilities.
// That is not a clean audit, so stop here instead of reporting zero findings.
const vulnerabilities = report?.vulnerabilities;
if (report?.error || !vulnerabilities || typeof vulnerabilities !== "object" || Array.isArray(vulnerabilities)) {
  const reason =
    report?.message || report?.error?.summary || report?.error?.code || "the report has no vulnerabilities object";
  console.error(`audit-gate: could not run npm audit: ${reason}`);
  process.exit(2);
}
const exceptions = JSON.parse(readFileSync(exceptionsPath, "utf8")).exceptions;
const today = option("--today") ?? new Date().toISOString().slice(0, 10);

const findings = [];
for (const [pkg, vuln] of Object.entries(vulnerabilities)) {
  for (const via of vuln.via) {
    if (typeof via !== "object" || !BLOCKING.has(via.severity)) continue;
    const id = String(via.url ?? "")
      .split("/")
      .pop();
    findings.push({ pkg, id, severity: via.severity, title: via.title });
  }
}

let failed = false;
for (const finding of findings) {
  const exception = exceptions.find((e) => e.advisory === finding.id && e.package === finding.pkg);
  if (!exception) {
    failed = true;
    console.error(`✖ ${finding.severity.toUpperCase()} ${finding.pkg} ${finding.id}: ${finding.title} (no exception)`);
  } else if (exception.expires < today) {
    failed = true;
    console.error(
      `✖ ${finding.severity.toUpperCase()} ${finding.pkg} ${finding.id}: exception EXPIRED on ${exception.expires}`,
    );
  } else {
    console.info(
      `⚠ ${finding.severity} ${finding.pkg} ${finding.id}: accepted until ${exception.expires} — ${exception.reason}`,
    );
  }
}

const stale = exceptions.filter((e) => !findings.some((f) => f.id === e.advisory && f.pkg === e.package));
for (const e of stale) {
  console.info(
    `ℹ exception for ${e.package} ${e.advisory} no longer needed — remove it from security/audit-exceptions.json`,
  );
}

if (failed) {
  console.error("audit-gate: FAILED (fix the dependency or add a time-boxed exception with justification)");
  process.exit(1);
}
console.info(`audit-gate: passed (${findings.length} high/critical finding(s), all covered by unexpired exceptions)`);
