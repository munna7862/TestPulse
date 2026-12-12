import { relative, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { normalizeTestFilePath, ReportedResultSchema, StartRunBodySchema, type StartRunBody } from "@testpulse/shared";
import type { Reporter, TestCase, TestModule, TestRunEndReason, Vitest } from "vitest/node";
import manifest from "../package.json" with { type: "json" };
import { detectCi } from "./ci";
import { ingestConfig, jobSummaryPath, redactionEnabled, type PlaywrightReporterOptions } from "./config";
import { writeJobSummary } from "./github/job-summary";
import { pullRequestTarget, upsertComment, type PullRequestTarget } from "./github/pr-comment";
import { clean, redactSecrets } from "./sanitize";
import { ReporterSession, warnDelivery } from "./session";

/** Same options as the Playwright reporter; `repositoryRoot` is relative to the Vitest root. */
export type VitestReporterOptions = PlaywrightReporterOptions;

function vitestRun(
  options: VitestReporterOptions,
  env: NodeJS.ProcessEnv,
  shard: { index: number; count: number } | undefined,
  version: string,
): StartRunBody {
  const ci = detectCi(env);
  return StartRunBodySchema.parse({
    externalRunId: options.runId?.trim() || env.TESTPULSE_RUN_ID?.trim() || ci.runId || crypto.randomUUID(),
    branch: ci.branch,
    commitSha: ci.commitSha,
    ciProvider: ci.provider,
    ...(ci.jobUrl ? { ciJobUrl: ci.jobUrl } : {}),
    shardIndex: shard?.index ?? 1,
    shardTotal: shard?.count ?? 1,
    runner: { name: "vitest", version: version.slice(0, 50) },
    reporterVersion: manifest.version,
    startedAt: new Date().toISOString(),
  });
}

function titlePath(test: TestCase): string[] {
  const titles = [test.name];
  for (let parent = test.parent; parent.type === "suite"; parent = parent.parent) titles.unshift(parent.name);
  return titles.slice(-20).map((title) => clean(title, 1024));
}

/**
 * Streams Vitest results to TestPulse in run mode. Like the Playwright reporter it never changes
 * the exit status: delivery problems end in one warning. Watch mode is not reported.
 */
export default class TestPulseVitestReporter implements Reporter {
  private vitest: Vitest | undefined;
  private session: ReporterSession | undefined;
  private rootDir = "";
  private summaryPath: string | undefined;
  private redact = false;
  private pullRequest: PullRequestTarget | undefined;

  constructor(private readonly options: VitestReporterOptions = {}) {}

  onInit(vitest: Vitest): void {
    this.vitest = vitest;
  }

  onTestRunStart(): void {
    const vitest = this.vitest;
    if (!vitest || this.session) return;
    try {
      if (vitest.config.watch) {
        console.info("[TestPulse] Reporter is off in watch mode.");
        return;
      }
      const settings = ingestConfig(this.options, process.env);
      if (!settings) {
        console.info("[TestPulse] Reporter disabled or missing ingestion configuration.");
        return;
      }
      this.rootDir = resolve(vitest.config.root, this.options.repositoryRoot ?? ".");
      this.summaryPath = jobSummaryPath(this.options, process.env);
      this.redact = redactionEnabled(this.options, process.env);
      if (this.options.github?.prComment) {
        try {
          this.pullRequest = pullRequestTarget(process.env);
        } catch {
          console.warn("[TestPulse] Could not read the pull request for the comment.");
        }
      }
      this.session = new ReporterSession(
        settings,
        vitestRun(this.options, process.env, vitest.config.shard, vitest.version),
      );
    } catch {
      warnDelivery();
    }
  }

  onTestCaseResult(test: TestCase): void {
    const session = this.session;
    if (!session) return;
    try {
      const result = test.result();
      if (result.state === "pending") return;
      const diagnostic = test.diagnostic();
      const status =
        result.state === "skipped"
          ? "skipped"
          : result.state === "failed"
            ? "failed"
            : diagnostic?.flaky
              ? "flaky"
              : "passed";
      const firstError = result.state === "failed" ? result.errors[0] : undefined;
      const project = test.project.name;
      const parsed = ReportedResultSchema.safeParse({
        filePath: normalizeTestFilePath(relative(this.rootDir, test.module.moduleId)),
        titlePath: titlePath(test),
        ...(project ? { runnerProject: clean(project, 100) } : {}),
        status,
        retryCount: Math.min(diagnostic?.retryCount ?? 0, 20),
        durationMs: Math.min(Math.max(0, Math.round(diagnostic?.duration ?? 0)), 2_147_483_647),
        ...(firstError?.message ? { errorMessage: this.errorText(firstError.message, 4096) } : {}),
        ...(firstError?.stack ? { stackTrace: this.errorText(firstError.stack, 32768) } : {}),
      });
      if (parsed.success) session.add(parsed.data);
      else session.drop();
    } catch {
      session.drop();
    }
  }

  private errorText(value: string, limit: number): string {
    return clean(this.redact ? redactSecrets(stripVTControlCharacters(value)) : value, limit);
  }

  async onTestRunEnd(
    _modules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<unknown>,
    reason: TestRunEndReason,
  ): Promise<void> {
    const session = this.session;
    this.session = undefined;
    if (!session) return;
    const outcome =
      reason === "interrupted"
        ? "interrupted"
        : reason === "passed" && unhandledErrors.length === 0
          ? "passed"
          : "failed";
    const runId = await session.finish(outcome);
    if (!runId) return;
    let summary: ReturnType<ReporterSession["summary"]> | undefined;
    const read = () => (summary ??= session.summary(runId));
    if (this.summaryPath) await writeJobSummary(this.summaryPath, read);
    if (this.pullRequest) await upsertComment(this.pullRequest, read);
  }
}
