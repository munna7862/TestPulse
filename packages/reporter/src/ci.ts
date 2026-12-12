export type CiProvider = "github" | "gitlab" | "jenkins" | "circleci" | "other" | "local";

/** What the run start needs from the CI environment. `runId` is shared by every shard of one CI run. */
export interface CiMetadata {
  provider: CiProvider;
  branch: string;
  commitSha: string;
  jobUrl?: string;
  runId?: string;
}

const UNKNOWN_SHA = "0000000";

function value(raw: string | undefined): string | undefined {
  const text = raw?.trim();
  return text ? text : undefined;
}

function sha(raw: string | undefined): string {
  const text = value(raw);
  return text && /^[0-9a-f]{7,64}$/i.test(text) ? text : UNKNOWN_SHA;
}

function webUrl(raw: string | undefined): string | undefined {
  const text = value(raw);
  if (!text || text.length > 2048) return undefined;
  try {
    const url = new URL(text);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function branch(...candidates: (string | undefined)[]): string {
  const found = candidates.map(value).find((candidate) => candidate !== undefined) ?? "local";
  return found.slice(0, 255).toWellFormed();
}

function id(provider: string, ...parts: (string | undefined)[]): string | undefined {
  const values = parts.map(value);
  return values.every((part) => part !== undefined) ? `${provider}:${values.join(":")}`.slice(0, 200) : undefined;
}

function github(env: NodeJS.ProcessEnv): CiMetadata {
  const runId = id("github", env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT || "1");
  const server = value(env.GITHUB_SERVER_URL);
  const repository = value(env.GITHUB_REPOSITORY);
  const runNumber = value(env.GITHUB_RUN_ID);
  return {
    provider: "github",
    branch: branch(env.GITHUB_HEAD_REF, env.GITHUB_REF_NAME),
    commitSha: sha(env.GITHUB_SHA),
    jobUrl: server && repository && runNumber ? webUrl(`${server}/${repository}/actions/runs/${runNumber}`) : undefined,
    runId,
  };
}

function gitlab(env: NodeJS.ProcessEnv): CiMetadata {
  return {
    provider: "gitlab",
    branch: branch(env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME, env.CI_COMMIT_BRANCH, env.CI_COMMIT_REF_NAME),
    commitSha: sha(env.CI_COMMIT_SHA),
    jobUrl: webUrl(env.CI_PIPELINE_URL) ?? webUrl(env.CI_JOB_URL),
    runId: id("gitlab", env.CI_PIPELINE_ID),
  };
}

function jenkins(env: NodeJS.ProcessEnv): CiMetadata {
  return {
    provider: "jenkins",
    branch: branch(env.CHANGE_BRANCH, env.BRANCH_NAME, env.GIT_BRANCH?.replace(/^(?:refs\/heads\/|origin\/)/u, "")),
    commitSha: sha(env.GIT_COMMIT),
    jobUrl: webUrl(env.BUILD_URL),
    runId: id("jenkins", env.JOB_NAME, env.BUILD_NUMBER),
  };
}

function circleci(env: NodeJS.ProcessEnv): CiMetadata {
  return {
    provider: "circleci",
    branch: branch(env.CIRCLE_BRANCH),
    commitSha: sha(env.CIRCLE_SHA1),
    jobUrl: webUrl(env.CIRCLE_BUILD_URL),
    runId: id("circleci", env.CIRCLE_WORKFLOW_ID),
  };
}

/** Reads branch, commit, job link and a shard-stable run ID from the CI the reporter runs in. */
export function detectCi(env: NodeJS.ProcessEnv): CiMetadata {
  if (env.GITHUB_ACTIONS === "true") return github(env);
  if (env.GITLAB_CI === "true") return gitlab(env);
  if (value(env.JENKINS_URL) && value(env.BUILD_NUMBER)) return jenkins(env);
  if (env.CIRCLECI === "true") return circleci(env);
  return { provider: value(env.CI) ? "other" : "local", branch: "local", commitSha: UNKNOWN_SHA };
}
