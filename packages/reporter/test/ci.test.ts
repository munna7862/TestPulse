import { expect, it } from "vitest";
import { detectCi } from "../src/ci";
import { playwrightRun } from "../src/config";

const sha = "0123456789abcdef0123456789abcdef01234567";

const fixtures = {
  github: {
    env: {
      CI: "true",
      GITHUB_ACTIONS: "true",
      GITHUB_RUN_ID: "9876",
      GITHUB_RUN_ATTEMPT: "2",
      GITHUB_HEAD_REF: "feature/login",
      GITHUB_REF_NAME: "42/merge",
      GITHUB_SHA: sha,
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "acme/shop",
    },
    expected: {
      provider: "github",
      branch: "feature/login",
      commitSha: sha,
      jobUrl: "https://github.com/acme/shop/actions/runs/9876",
      runId: "github:9876:2",
    },
  },
  gitlab: {
    env: {
      CI: "true",
      GITLAB_CI: "true",
      CI_PIPELINE_ID: "5150",
      CI_JOB_ID: "700",
      CI_COMMIT_REF_NAME: "main",
      CI_COMMIT_BRANCH: "main",
      CI_COMMIT_SHA: sha,
      CI_PIPELINE_URL: "https://gitlab.example.com/acme/shop/-/pipelines/5150",
      CI_JOB_URL: "https://gitlab.example.com/acme/shop/-/jobs/700",
    },
    expected: {
      provider: "gitlab",
      branch: "main",
      commitSha: sha,
      jobUrl: "https://gitlab.example.com/acme/shop/-/pipelines/5150",
      runId: "gitlab:5150",
    },
  },
  jenkins: {
    env: {
      JENKINS_URL: "https://ci.example.com/",
      BUILD_NUMBER: "31",
      JOB_NAME: "shop/e2e",
      GIT_BRANCH: "origin/release-2",
      GIT_COMMIT: sha,
      BUILD_URL: "https://ci.example.com/job/shop/job/e2e/31/",
    },
    expected: {
      provider: "jenkins",
      branch: "release-2",
      commitSha: sha,
      jobUrl: "https://ci.example.com/job/shop/job/e2e/31/",
      runId: "jenkins:shop/e2e:31",
    },
  },
  circleci: {
    env: {
      CI: "true",
      CIRCLECI: "true",
      CIRCLE_BRANCH: "fix/cart",
      CIRCLE_SHA1: sha,
      CIRCLE_WORKFLOW_ID: "6d1c2a3b-0000-4000-8000-000000000001",
      CIRCLE_NODE_INDEX: "1",
      CIRCLE_BUILD_URL: "https://circleci.com/gh/acme/shop/88",
    },
    expected: {
      provider: "circleci",
      branch: "fix/cart",
      commitSha: sha,
      jobUrl: "https://circleci.com/gh/acme/shop/88",
      runId: "circleci:6d1c2a3b-0000-4000-8000-000000000001",
    },
  },
} as const;

it.each(Object.entries(fixtures))("[SC-REP-005] reads %s metadata", (_name, { env, expected }) => {
  expect(detectCi(env)).toEqual(expected);
  const first = playwrightRun({}, env, { current: 1, total: 2 }, 3, "1.63.0");
  const second = playwrightRun({}, env, { current: 2, total: 2 }, 3, "1.63.0");
  expect(first).toMatchObject({
    externalRunId: expected.runId,
    branch: expected.branch,
    commitSha: sha,
    ciProvider: expected.provider,
    ciJobUrl: expected.jobUrl,
  });
  expect(second.externalRunId).toBe(first.externalRunId);
});

it("[SC-REP-005] falls back for a generic CI and for no CI", () => {
  expect(detectCi({ CI: "1" })).toEqual({ provider: "other", branch: "local", commitSha: "0000000" });
  expect(detectCi({})).toEqual({ provider: "local", branch: "local", commitSha: "0000000" });
  const local = playwrightRun({}, {}, null, 0, "1.63.0");
  expect(local).toMatchObject({ ciProvider: "local", branch: "local", commitSha: "0000000" });
  expect(local).not.toHaveProperty("ciJobUrl");
  expect(local.externalRunId).not.toBe(playwrightRun({}, {}, null, 0, "1.63.0").externalRunId);
});

it("[SC-REP-005] ignores malformed commit SHAs and job links and prefers merge request branches", () => {
  expect(
    detectCi({
      GITLAB_CI: "true",
      CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: "feature/mr",
      CI_COMMIT_REF_NAME: "main",
      CI_COMMIT_SHA: "not-a-sha",
      CI_PIPELINE_URL: "javascript:alert(1)",
      CI_PIPELINE_ID: "1",
    }),
  ).toEqual({ provider: "gitlab", branch: "feature/mr", commitSha: "0000000", jobUrl: undefined, runId: "gitlab:1" });
  expect(
    detectCi({
      JENKINS_URL: "https://ci.example.com",
      BUILD_NUMBER: "2",
      CHANGE_BRANCH: "pr-head",
      GIT_BRANCH: "origin/x",
    }),
  ).toMatchObject({ provider: "jenkins", branch: "pr-head", runId: undefined, jobUrl: undefined });
  expect(detectCi({ CIRCLECI: "true", CIRCLE_BUILD_URL: "https://user:pass@circleci.com/x" }).jobUrl).toBeUndefined();
});
