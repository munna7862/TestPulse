# Playwright reporting in GitLab CI

Start with the [local example](../quickstart.md). For your own suite, install the [workspace reporter](../../packages/reporter/README.md) from a packed tarball available to the runner, commit the lockfile and configure `@testpulse/reporter/playwright` in Playwright. Use a trusted Node.js 24 runner with the browser binaries and system libraries your suite needs.

Store a dedicated project key as a masked, protected `TESTPULSE_API_KEY` variable. Set `TESTPULSE_API_URL` to the HTTPS API origin reachable from the runner. Restrict the credentials to trusted jobs and protected refs. Review changes to the suite, install scripts and pipeline before running with credentials. Avoid debug traces.

## Two shards in one pipeline

Add this job to `.gitlab-ci.yml`. It uses GitLab's one-based node index. Both shards should run against the same TestPulse project.

```yaml
testpulse:
  stage: test
  parallel: 2
  rules:
    - if: '$CI_COMMIT_REF_PROTECTED == "true" && $CI_PIPELINE_SOURCE == "push"'
  variables:
    TESTPULSE_REDACT_SECRETS: "1"
  script:
    - npm ci
    - npx playwright test --shard="$CI_NODE_INDEX/$CI_NODE_TOTAL"
```

## Check the identity

The reporter reads these values from GitLab. This synthetic example produces `gitlab:301` for both shards.

```json
{"GITLAB_CI":"true","CI_PIPELINE_ID":"301","CI_COMMIT_BRANCH":"main","CI_COMMIT_SHA":"abcdef0"}
```

Check **Test Runs** for a single run with both shards complete. If a pipeline runs independent suites against the same project, give each suite a distinct `TESTPULSE_RUN_ID` shared by its shards. Use a new ID for a new attempt. Retrying one job in the same pipeline can reuse a completed run. For a clean retry, rerun the full pipeline.

A missing protected variable can disable reporting while Playwright still succeeds. Check the runner's access to the API and the project key without printing either credential or request headers. See [ingestion limits and errors](../api/ingestion.md).
