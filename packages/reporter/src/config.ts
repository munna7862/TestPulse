import { dirname, resolve } from "node:path";
import { StartRunBodySchema, type StartRunBody } from "@testpulse/shared";
import manifest from "../package.json" with { type: "json" };
import { detectCi } from "./ci";

export interface PlaywrightReporterOptions {
  apiKey?: string;
  apiUrl?: string;
  runId?: string;
  repositoryRoot?: string;
  disabled?: boolean;
  finalFlushTimeoutMs?: number;
  /** `non-blocking` lets a run pass in the runner when every failure is quarantined. Default `advisory`. */
  quarantineMode?: "advisory" | "non-blocking";
  /** Replace common secret patterns in error messages and stack traces before they leave CI. */
  redactSecrets?: boolean;
  github?: { jobSummary?: boolean; prComment?: boolean; checkRun?: boolean };
}

export interface IngestConfig {
  runsUrl: string;
  apiKey: string;
  finalFlushTimeoutMs: number;
}

export function ingestConfig(options: PlaywrightReporterOptions, env: NodeJS.ProcessEnv): IngestConfig | undefined {
  const apiKey = (options.apiKey ?? env.TESTPULSE_API_KEY)?.trim();
  const url = (options.apiUrl ?? env.TESTPULSE_API_URL)?.trim();
  if (options.disabled || env.TESTPULSE_DISABLED === "1" || !apiKey || !url) return undefined;
  const endpoint = new URL(url);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  const validProtocol = endpoint.protocol === "https:" || (endpoint.protocol === "http:" && loopback);
  if (!validProtocol || endpoint.username || endpoint.password) {
    throw new Error("Invalid ingestion URL");
  }
  const finalFlushTimeoutMs = options.finalFlushTimeoutMs ?? 30_000;
  if (!Number.isInteger(finalFlushTimeoutMs) || finalFlushTimeoutMs <= 0 || finalFlushTimeoutMs > 120_000) {
    throw new Error("Invalid final flush timeout");
  }
  return { apiKey, runsUrl: new URL("/api/v1/ingest/runs", endpoint).href, finalFlushTimeoutMs };
}

const githubSwitches = {
  jobSummary: "TESTPULSE_GITHUB_SUMMARY",
  prComment: "TESTPULSE_GITHUB_COMMENT",
  checkRun: "TESTPULSE_GITHUB_CHECK_RUN",
} as const;

/** A GitHub feature is on when its reporter option says so, or its environment switch is 1. */
export function githubFeature(
  options: PlaywrightReporterOptions,
  env: NodeJS.ProcessEnv,
  feature: keyof typeof githubSwitches,
): boolean {
  return options.github?.[feature] ?? env[githubSwitches[feature]] === "1";
}

export function redactionEnabled(options: PlaywrightReporterOptions, env: NodeJS.ProcessEnv): boolean {
  return options.redactSecrets ?? env.TESTPULSE_REDACT_SECRETS === "1";
}

export function jobSummaryPath(options: PlaywrightReporterOptions, env: NodeJS.ProcessEnv): string | undefined {
  const enabled = githubFeature(options, env, "jobSummary");
  const path = env.GITHUB_STEP_SUMMARY?.trim();
  return enabled && env.GITHUB_ACTIONS === "true" && path ? path : undefined;
}

export function playwrightRoot(config: { configFile?: string; rootDir: string }, override?: string): string {
  const configDir = config.configFile ? dirname(config.configFile) : config.rootDir;
  return resolve(configDir, override ?? ".");
}

export function playwrightRun(
  options: PlaywrightReporterOptions,
  env: NodeJS.ProcessEnv,
  shard: { current: number; total: number } | null,
  expectedTestCount: number,
  version: string,
): StartRunBody {
  const ci = detectCi(env);
  return StartRunBodySchema.parse({
    externalRunId: options.runId?.trim() || env.TESTPULSE_RUN_ID?.trim() || ci.runId || crypto.randomUUID(),
    branch: ci.branch,
    commitSha: ci.commitSha,
    ciProvider: ci.provider,
    ...(ci.jobUrl ? { ciJobUrl: ci.jobUrl } : {}),
    shardIndex: shard?.current ?? 1,
    shardTotal: shard?.total ?? 1,
    expectedTestCount,
    runner: { name: "playwright", version },
    reporterVersion: manifest.version,
    startedAt: new Date().toISOString(),
  });
}
