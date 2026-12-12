import { readFileSync } from "node:fs";
import { z } from "zod";

export interface GitHubTarget {
  apiUrl: string;
  repository: string;
  token: string;
}

const EventSchema = z.object({
  pull_request: z.object({ number: z.int().positive(), head: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/i) }) }),
});

/** The repository a GitHub Actions job runs in, when the workflow passes a token. */
export function githubTarget(env: NodeJS.ProcessEnv): GitHubTarget | undefined {
  const token = env.GITHUB_TOKEN?.trim();
  const repository = env.GITHUB_REPOSITORY ?? "";
  if (env.GITHUB_ACTIONS !== "true" || !token || !/^[\w.-]+\/[\w.-]+$/.test(repository)) return undefined;
  const apiUrl = new URL(env.GITHUB_API_URL || "https://api.github.com");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(apiUrl.hostname);
  const validProtocol = apiUrl.protocol === "https:" || (apiUrl.protocol === "http:" && loopback);
  if (!validProtocol || apiUrl.username || apiUrl.password) return undefined;
  return { apiUrl: apiUrl.href.replace(/\/$/, ""), repository, token };
}

/** The pull request a job runs for, read from the workflow event. */
export function pullRequestEvent(env: NodeJS.ProcessEnv): { number: number; headSha: string } | undefined {
  if (!["pull_request", "pull_request_target"].includes(env.GITHUB_EVENT_NAME ?? "") || !env.GITHUB_EVENT_PATH) {
    return undefined;
  }
  const event = EventSchema.safeParse(JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")));
  return event.success
    ? { number: event.data.pull_request.number, headSha: event.data.pull_request.head.sha }
    : undefined;
}

export async function githubRequest(
  target: GitHubTarget,
  path: string,
  init: { method?: string; body?: string } = {},
): Promise<Response> {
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
