# TestPulse reporters for Playwright and Vitest

The reporter streams Playwright results to TestPulse while a suite runs. Build the workspace with `npm run build -w @testpulse/reporter`. The package currently runs from the workspace or a locally packed tarball.

Use Node.js 24 and Playwright 1.63 or a compatible release. Add the reporter alongside your existing reporters.

```ts
import { defineConfig } from "@playwright/test";

export default defineConfig({
  reporter: [["list"], ["@testpulse/reporter/playwright"]],
});
```

Set `TESTPULSE_API_KEY` to a project ingestion key through your CI secret store. Set `TESTPULSE_API_URL` to an HTTPS API origin. For local development, a loopback address such as `http://localhost:4000` also works. The reporter disables itself when either setting is missing or `TESTPULSE_DISABLED=1`.

The reporter reads the branch, commit SHA, CI link and a run ID that every shard shares from the CI it runs in:

| CI | Detected by | Run ID | Link |
| --- | --- | --- | --- |
| GitHub Actions | `GITHUB_ACTIONS=true` | `github:<run id>:<attempt>` | The workflow run |
| GitLab CI | `GITLAB_CI=true` | `gitlab:<pipeline id>` | The pipeline |
| Jenkins | `JENKINS_URL` and `BUILD_NUMBER` | `jenkins:<job name>:<build number>` | The build |
| CircleCI | `CIRCLECI=true` | `circleci:<workflow id>` | The job |

Any other CI (`CI` set) reports as `other` with branch `local`. To merge shards there, set `TESTPULSE_RUN_ID` to the same unique value on every shard; it also overrides a detected run ID. Independent runs without an ID get a random identifier.

The reporter sends final test outcomes, including flaky tests and retry counts. Test paths are relative to the directory containing the Playwright config file. Set the `repositoryRoot` reporter option to the checkout root if your config lives in a subdirectory.

A batch starts about once per second or at 200 results. The reporter retries transient errors with the same batch ID. The default time budget after Playwright finishes is 30 seconds. Set the `finalFlushTimeoutMs` reporter option to change it. The reporter leaves a partially delivered run open, logs one summary warning, and preserves Playwright's exit status.

## Quarantine mode

By default quarantine is advisory: a failing quarantined test still fails the job, exactly as without TestPulse. To let quarantine unblock CI, set the `quarantineMode: "non-blocking"` reporter option or `TESTPULSE_QUARANTINE_MODE=non-blocking`. The reporter then reads the project's open quarantines once at run start, and if every failure in the run belongs to a quarantined test, it marks the run as passed in Playwright and prints a line saying so. Any other failure, an error outside a test, or an unreadable quarantine list keeps the run failed. TestPulse still stores every failure as failed. Vitest is not supported.

## Error text and secrets

Titles and error output are cut to the API limits (title 1 KB, error message 4 KB, stack trace 32 KB) and ANSI color codes are removed. To replace common secret patterns in error messages and stack traces with `[REDACTED]` before they leave CI, set the `redactSecrets: true` reporter option or `TESTPULSE_REDACT_SECRETS=1`. It covers GitHub, GitLab, npm, Slack, Stripe, AWS and TestPulse keys, JWTs, `Bearer`/`Basic` header values and passwords in URLs. It is a safety net, not a guarantee, so keep secrets out of test output where you can.

## GitHub job summary

On GitHub Actions the reporter can add the run's results to the job summary page: counts, new failures, quarantined failures, flaky tests and a link to the run in TestPulse. Turn it on with the `github` reporter option or `TESTPULSE_GITHUB_SUMMARY=1`.

```ts
reporter: [["list"], ["@testpulse/reporter/playwright", { github: { jobSummary: true } }]],
```

The summary is read after every result was delivered. Each shard writes its own job summary, so a shard that finishes early shows the run while other shards are still running. If the summary can't be read or written, the reporter logs one warning and keeps Playwright's exit status.

## Pull request comment

The reporter can also post the same summary as one comment on the pull request. Later runs update that comment instead of adding another, and a long summary is cut to fit with a link to the full run. Turn it on with `github: { prComment: true }`, give the job `pull-requests: write` and pass the workflow token to the test step.

```yaml
permissions:
  contents: read
  pull-requests: write
steps:
  - run: npx playwright test
    env:
      TESTPULSE_API_KEY: ${{ secrets.TESTPULSE_API_KEY }}
      TESTPULSE_API_URL: https://api.testpulse.example
      GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

The comment runs only for `pull_request` and `pull_request_target` events. Pull requests from forks get a read-only token, so the reporter logs one warning and keeps Playwright's exit status. The reporter finds its comment by a hidden marker at the start of the body.

## Check run

With `github: { checkRun: true }` and `checks: write`, the reporter adds a `TestPulse` check run to the tested commit with an annotation on each failed test's line. See [the GitHub setup guide](../../docs/integrations/github.md) for every option, permission and workflow example.

## Vitest

The same package has a Vitest reporter. It reads the same settings (`TESTPULSE_API_KEY`, `TESTPULSE_API_URL`, the CI run ID, `redactSecrets`, `github`) and, like the Playwright reporter, never changes Vitest's exit status. Use Vitest 5 or a compatible release.

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    reporters: ["default", "@testpulse/reporter/vitest"],
  },
});
```

It reports in run mode only, so `vitest --watch` sends nothing. Test paths are relative to the Vitest root (or `repositoryRoot`), the Vitest project name is the runner project, and a test that passes after a retry is reported as flaky with its retry count. With `--shard=2/4`, each shard joins the same run. Quarantine mode and the check run are not supported for Vitest.
