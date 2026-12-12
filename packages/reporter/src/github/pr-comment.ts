import type { RunSummary } from "@testpulse/shared";
import { z } from "zod";
import { githubRequest as call, githubTarget, pullRequestEvent, type GitHubTarget } from "./client";
import { renderJobSummary } from "./job-summary";

export const commentMarker = "<!-- testpulse:run-summary -->";
const commentLimit = 60_000;
const maxPages = 10;
const commentWarning = "[TestPulse] Could not update the pull request comment.";

export interface PullRequestTarget extends GitHubTarget {
  number: number;
}

const CommentsSchema = z.array(z.object({ id: z.int().positive(), body: z.string().nullish() }));

/** The pull request a GitHub Actions job runs for, when the workflow passes a token. */
export function pullRequestTarget(env: NodeJS.ProcessEnv): PullRequestTarget | undefined {
  const target = githubTarget(env);
  const event = target && pullRequestEvent(env);
  return target && event ? { ...target, number: event.number } : undefined;
}

export function renderComment(summary: RunSummary): string {
  const body = `${commentMarker}\n${renderJobSummary(summary)}`;
  if (body.length <= commentLimit) return body;
  const cut = body.lastIndexOf("\n", commentLimit - 500);
  const link = new URL(summary.dashboardUrl).href.replaceAll("(", "%28").replaceAll(")", "%29");
  return `${body.slice(0, cut)}\n\n_The list was cut to fit a comment. [Open the run in TestPulse](${link}) to see every test._\n`;
}

async function findComment(target: PullRequestTarget): Promise<number | undefined> {
  for (let page = 1; page <= maxPages; page += 1) {
    const response = await call(target, `/issues/${target.number}/comments?per_page=100&page=${page}`);
    const comments = CommentsSchema.parse(await response.json());
    const existing = comments.find((comment) => comment.body?.startsWith(commentMarker));
    if (existing) return existing.id;
    if (comments.length < 100) return undefined;
  }
  return undefined;
}

/** Creates the run comment once and updates it on later runs. Never throws. */
export async function upsertComment(target: PullRequestTarget, read: () => Promise<RunSummary>): Promise<void> {
  try {
    const body = JSON.stringify({ body: renderComment(await read()) });
    const existing = await findComment(target);
    if (existing) await call(target, `/issues/comments/${existing}`, { method: "PATCH", body });
    else await call(target, `/issues/${target.number}/comments`, { method: "POST", body });
  } catch {
    console.warn(commentWarning);
  }
}
