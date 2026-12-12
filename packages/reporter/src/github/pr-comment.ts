import { readFileSync } from "node:fs";
import type { RunSummary } from "@testpulse/shared";
import { z } from "zod";
import { renderJobSummary } from "./job-summary";

export const commentMarker = "<!-- testpulse:run-summary -->";
const commentLimit = 60_000;
const maxPages = 10;
const commentWarning = "[TestPulse] Could not update the pull request comment.";

export interface PullRequestTarget {
  apiUrl: string;
  repository: string;
  number: number;
  token: string;
}

const EventSchema = z.object({ pull_request: z.object({ number: z.int().positive() }) });
const CommentsSchema = z.array(z.object({ id: z.int().positive(), body: z.string().nullish() }));

/** The pull request a GitHub Actions job runs for, when the workflow passes a token. */
export function pullRequestTarget(env: NodeJS.ProcessEnv): PullRequestTarget | undefined {
  const token = env.GITHUB_TOKEN?.trim();
  const repository = env.GITHUB_REPOSITORY ?? "";
  if (env.GITHUB_ACTIONS !== "true" || !token || !env.GITHUB_EVENT_PATH) return undefined;
  if (!["pull_request", "pull_request_target"].includes(env.GITHUB_EVENT_NAME ?? "")) return undefined;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) return undefined;
  const apiUrl = new URL(env.GITHUB_API_URL || "https://api.github.com");
  if (apiUrl.protocol !== "https:" || apiUrl.username || apiUrl.password) return undefined;
  const event = EventSchema.safeParse(JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")));
  if (!event.success) return undefined;
  return { apiUrl: apiUrl.href.replace(/\/$/, ""), repository, number: event.data.pull_request.number, token };
}

export function renderComment(summary: RunSummary): string {
  const body = `${commentMarker}\n${renderJobSummary(summary)}`;
  if (body.length <= commentLimit) return body;
  const cut = body.lastIndexOf("\n", commentLimit - 500);
  const link = new URL(summary.dashboardUrl).href.replaceAll("(", "%28").replaceAll(")", "%29");
  return `${body.slice(0, cut)}\n\n_The list was cut to fit a comment. [Open the run in TestPulse](${link}) to see every test._\n`;
}

async function call(target: PullRequestTarget, path: string, init: { method?: string; body?: string } = {}) {
  const response = await fetch(`${target.apiUrl}/repos/${target.repository}${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${target.token}`,
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28",
    },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("GitHub request failed");
  }
  return response;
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
