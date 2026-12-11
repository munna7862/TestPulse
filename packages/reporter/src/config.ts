import { dirname, resolve } from "node:path";
import { StartRunBodySchema, type StartRunBody } from "@testpulse/shared";
import manifest from "../package.json" with { type: "json" };

export interface PlaywrightReporterOptions {
  apiKey?: string;
  apiUrl?: string;
  runId?: string;
  repositoryRoot?: string;
  disabled?: boolean;
  finalFlushTimeoutMs?: number;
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
  const github = env.GITHUB_ACTIONS === "true";
  const githubRunId =
    github && env.GITHUB_RUN_ID ? `github:${env.GITHUB_RUN_ID}:${env.GITHUB_RUN_ATTEMPT || "1"}` : undefined;
  const commitSha = env.GITHUB_SHA && /^[0-9a-f]{7,64}$/i.test(env.GITHUB_SHA) ? env.GITHUB_SHA : "0000000";
  const jobUrl =
    githubRunId && env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY
      ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
      : undefined;
  return StartRunBodySchema.parse({
    externalRunId: options.runId?.trim() || env.TESTPULSE_RUN_ID?.trim() || githubRunId || crypto.randomUUID(),
    branch: (env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || "local").slice(0, 255).toWellFormed(),
    commitSha,
    ciProvider: github ? "github" : env.CI ? "other" : "local",
    ...(jobUrl ? { ciJobUrl: jobUrl } : {}),
    shardIndex: shard?.current ?? 1,
    shardTotal: shard?.total ?? 1,
    expectedTestCount,
    runner: { name: "playwright", version },
    reporterVersion: manifest.version,
    startedAt: new Date().toISOString(),
  });
}
