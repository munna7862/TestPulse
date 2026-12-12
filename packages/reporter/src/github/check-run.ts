import type { RunSummary } from "@testpulse/shared";
import { z } from "zod";
import { githubRequest, githubTarget, pullRequestEvent, type GitHubTarget } from "./client";
import { renderJobSummary } from "./job-summary";

const annotationBatch = 50;
const maxAnnotations = 1000;
const summaryLimit = 65_000;
const checkRunWarning = "[TestPulse] Could not update the GitHub check run.";

export interface CheckRunTarget extends GitHubTarget {
  headSha: string;
  name: string;
}

export interface FailureAnnotation {
  path: string;
  line: number;
  title: string;
  message: string;
}

const CreatedSchema = z.object({ id: z.int().positive() });

/** The commit a job tests: the pull request head on pull request runs, otherwise GITHUB_SHA. */
export function checkRunTarget(
  env: NodeJS.ProcessEnv,
  shard: { current: number; total: number } | null,
): CheckRunTarget | undefined {
  const target = githubTarget(env);
  if (!target) return undefined;
  const pullRequest = pullRequestEvent(env);
  const headSha = pullRequest?.headSha ?? env.GITHUB_SHA ?? "";
  if (!/^[0-9a-f]{40}$/i.test(headSha)) return undefined;
  const name = shard && shard.total > 1 ? `TestPulse (shard ${shard.current}/${shard.total})` : "TestPulse";
  return { ...target, headSha, name };
}

/** Collects failure annotations as tests finish, up to a fixed cap. */
export class FailureAnnotations {
  readonly items: FailureAnnotation[] = [];

  add(annotation: FailureAnnotation): void {
    if (this.items.length < maxAnnotations) this.items.push(annotation);
  }
}

const conclusions: Record<RunSummary["status"], string | undefined> = {
  RUNNING: undefined,
  PASSED: "success",
  FAILED: "failure",
  CANCELLED: "cancelled",
  TIMED_OUT: "timed_out",
};

function output(summary: RunSummary, annotations: FailureAnnotation[]) {
  const failed = summary.counters.failed;
  const markdown = renderJobSummary(summary);
  return {
    title: failed ? `${failed} failed of ${summary.counters.total}` : `${summary.counters.total} tests passed`,
    summary:
      markdown.length <= summaryLimit ? markdown : `${markdown.slice(0, markdown.lastIndexOf("\n", summaryLimit))}\n`,
    annotations: annotations.map((annotation) => ({
      path: annotation.path,
      start_line: annotation.line,
      end_line: annotation.line,
      annotation_level: "failure",
      title: annotation.title.slice(0, 255),
      message: annotation.message.slice(0, 4000) || "Test failed",
    })),
  };
}

/** Publishes one completed check run, sending annotations 50 at a time. Never throws. */
export async function publishCheckRun(
  target: CheckRunTarget,
  read: () => Promise<RunSummary>,
  annotations: FailureAnnotation[],
  passed: boolean,
): Promise<void> {
  try {
    const summary = await read();
    const batches: FailureAnnotation[][] = [];
    for (let i = 0; i < annotations.length; i += annotationBatch)
      batches.push(annotations.slice(i, i + annotationBatch));
    const created = await githubRequest(target, "/check-runs", {
      method: "POST",
      body: JSON.stringify({
        name: target.name,
        head_sha: target.headSha,
        status: "completed",
        conclusion: conclusions[summary.status] ?? (passed ? "success" : "failure"),
        details_url: summary.dashboardUrl,
        output: output(summary, batches[0] ?? []),
      }),
    });
    const { id } = CreatedSchema.parse(await created.json());
    for (const batch of batches.slice(1)) {
      await githubRequest(target, `/check-runs/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ output: output(summary, batch) }),
      });
    }
  } catch {
    console.warn(checkRunWarning);
  }
}
