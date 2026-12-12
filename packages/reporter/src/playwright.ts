import { relative } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestError,
  TestResult,
} from "@playwright/test/reporter";
import { normalizeTestFilePath, ReportedResultSchema } from "@testpulse/shared";
import {
  githubFeature,
  ingestConfig,
  jobSummaryPath,
  playwrightRoot,
  playwrightRun,
  redactionEnabled,
  type PlaywrightReporterOptions,
} from "./config";
import { checkRunTarget, FailureAnnotations, publishCheckRun, type CheckRunTarget } from "./github/check-run";
import { writeJobSummary } from "./github/job-summary";
import { QuarantineGate, quarantineMode } from "./quarantine";
import { clean, redactSecrets } from "./sanitize";
import { pullRequestTarget, upsertComment, type PullRequestTarget } from "./github/pr-comment";
import { ReporterSession, warnDelivery } from "./session";

export type { PlaywrightReporterOptions } from "./config";

export default class TestPulseReporter implements Reporter {
  private session: ReporterSession | undefined;
  private rootDir = "";
  private summaryPath: string | undefined;
  private gate: QuarantineGate | undefined;
  private redact = false;
  private pullRequest: PullRequestTarget | undefined;
  private checkRun: CheckRunTarget | undefined;
  private readonly failures = new FailureAnnotations();

  constructor(private readonly options: PlaywrightReporterOptions = {}) {}

  onBegin(config: FullConfig, suite: Suite): void {
    try {
      const settings = ingestConfig(this.options, process.env);
      if (!settings) {
        console.info("[TestPulse] Reporter disabled or missing ingestion configuration.");
        return;
      }
      this.rootDir = playwrightRoot(config, this.options.repositoryRoot);
      this.summaryPath = jobSummaryPath(this.options, process.env);
      if (quarantineMode(this.options, process.env) === "non-blocking") this.gate = new QuarantineGate(settings);
      this.redact = redactionEnabled(this.options, process.env);
      if (githubFeature(this.options, process.env, "prComment")) {
        try {
          this.pullRequest = pullRequestTarget(process.env);
        } catch {
          console.warn("[TestPulse] Could not read the pull request for the comment.");
        }
      }
      if (githubFeature(this.options, process.env, "checkRun")) {
        try {
          this.checkRun = checkRunTarget(process.env, config.shard);
        } catch {
          console.warn("[TestPulse] Could not read the commit for the check run.");
        }
      }
      this.session = new ReporterSession(
        settings,
        playwrightRun(this.options, process.env, config.shard, suite.allTests().length, config.version),
      );
    } catch {
      warnDelivery();
    }
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const session = this.session;
    if (!session) return;
    try {
      const skipped = result.status === "skipped" || result.status === "interrupted";
      const expected = result.status === test.expectedStatus;
      if (!skipped && !expected && result.retry < test.retries) return;
      const status = skipped ? "skipped" : !expected ? "failed" : result.retry > 0 ? "flaky" : "passed";
      const project = test.parent.project()?.name;
      const firstError = status === "failed" ? result.errors[0] : undefined;
      const parsed = ReportedResultSchema.safeParse({
        filePath: normalizeTestFilePath(relative(this.rootDir, test.location.file)),
        titlePath: test
          .titlePath()
          .slice(3)
          .slice(-20)
          .map((title) => clean(title, 1024)),
        ...(project ? { runnerProject: clean(project, 100) } : {}),
        status,
        retryCount: Math.min(result.retry, 20),
        durationMs: Math.min(Math.max(0, Math.round(result.duration)), 2_147_483_647),
        ...(firstError?.message ? { errorMessage: this.errorText(firstError.message, 4096) } : {}),
        ...(firstError?.stack ? { stackTrace: this.errorText(firstError.stack, 32768) } : {}),
      });
      if (parsed.success) {
        session.add(parsed.data);
        if (this.checkRun && status === "failed") {
          this.failures.add({
            path: parsed.data.filePath,
            line: test.location.line,
            title: parsed.data.titlePath.join(" › "),
            message: parsed.data.errorMessage ?? "",
          });
        }
      } else session.drop();
      if (status === "failed") this.gate?.failed(parsed.success ? parsed.data : undefined);
    } catch {
      session.drop();
      if (result.status !== test.expectedStatus) this.gate?.failed(undefined);
    }
  }

  onError(_error: TestError): void {
    this.gate?.runError();
  }

  private errorText(value: string, limit: number): string {
    return clean(this.redact ? redactSecrets(stripVTControlCharacters(value)) : value, limit);
  }

  async onEnd(result: FullResult): Promise<{ status: FullResult["status"] } | undefined> {
    const outcome = result.status === "passed" ? "passed" : result.status === "interrupted" ? "interrupted" : "failed";
    const session = this.session;
    const unblocked = result.status === "failed" ? this.gate?.unblocks().catch(() => false) : undefined;
    const runId = await session?.finish(outcome);
    const passes = Boolean(await unblocked);
    if (session && runId) {
      let summary: ReturnType<ReporterSession["summary"]> | undefined;
      const read = () => (summary ??= session.summary(runId));
      if (this.summaryPath) await writeJobSummary(this.summaryPath, read);
      if (this.pullRequest) await upsertComment(this.pullRequest, read);
      if (this.checkRun) {
        await publishCheckRun(this.checkRun, read, this.failures.items, outcome === "passed" || passes);
      }
    }
    if (!passes) return undefined;
    console.info(
      "[TestPulse] Every failure in this run is quarantined, so quarantineMode non-blocking passes the run.",
    );
    return { status: "passed" };
  }
}
