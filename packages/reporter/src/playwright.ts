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
import { ingestConfig, jobSummaryPath, playwrightRoot, playwrightRun, type PlaywrightReporterOptions } from "./config";
import { writeJobSummary } from "./github/job-summary";
import { QuarantineGate, quarantineMode } from "./quarantine";
import { pullRequestTarget, upsertComment, type PullRequestTarget } from "./github/pr-comment";
import { ReporterSession, warnDelivery } from "./session";

export type { PlaywrightReporterOptions } from "./config";

function clean(value: string, limit: number): string {
  const text = stripVTControlCharacters(value).replaceAll("\0", "").slice(0, limit).toWellFormed();
  const bytes = Buffer.from(text);
  if (bytes.length <= limit) return text;
  let end = limit;
  while (((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString("utf8");
}

export default class TestPulseReporter implements Reporter {
  private session: ReporterSession | undefined;
  private rootDir = "";
  private summaryPath: string | undefined;
  private gate: QuarantineGate | undefined;
  private pullRequest: PullRequestTarget | undefined;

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
      if (this.options.github?.prComment) {
        try {
          this.pullRequest = pullRequestTarget(process.env);
        } catch {
          console.warn("[TestPulse] Could not read the pull request for the comment.");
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
        ...(firstError?.message ? { errorMessage: clean(firstError.message, 4096) } : {}),
        ...(firstError?.stack ? { stackTrace: clean(firstError.stack, 32768) } : {}),
      });
      if (parsed.success) session.add(parsed.data);
      else session.drop();
      if (status === "failed") this.gate?.failed(parsed.success ? parsed.data : undefined);
    } catch {
      session.drop();
      if (result.status !== test.expectedStatus) this.gate?.failed(undefined);
    }
  }

  onError(_error: TestError): void {
    this.gate?.runError();
  }

  async onEnd(result: FullResult): Promise<{ status: FullResult["status"] } | undefined> {
    const outcome = result.status === "passed" ? "passed" : result.status === "interrupted" ? "interrupted" : "failed";
    const session = this.session;
    const unblocked = result.status === "failed" ? this.gate?.unblocks().catch(() => false) : undefined;
    const runId = await session?.finish(outcome);
    if (session && runId) {
      let summary: ReturnType<ReporterSession["summary"]> | undefined;
      const read = () => (summary ??= session.summary(runId));
      if (this.summaryPath) await writeJobSummary(this.summaryPath, read);
      if (this.pullRequest) await upsertComment(this.pullRequest, read);
    }
    if (!(await unblocked)) return undefined;
    console.info(
      "[TestPulse] Every failure in this run is quarantined, so quarantineMode non-blocking passes the run.",
    );
    return { status: "passed" };
  }
}
