# GitHub integration

The Playwright reporter can show TestPulse results inside GitHub from the CI side. It uses the workflow's own `GITHUB_TOKEN`, so no GitHub App is installed on the server (master plan D-07). Each feature is off until you turn it on.

| Feature | Reporter option | Environment switch | Job permissions |
| :--- | :--- | :--- | :--- |
| Job summary | `github: { jobSummary: true }` | `TESTPULSE_GITHUB_SUMMARY=1` | none |
| Pull request comment | `github: { prComment: true }` | `TESTPULSE_GITHUB_COMMENT=1` | `pull-requests: write` |
| Check run with failure annotations | `github: { checkRun: true }` | `TESTPULSE_GITHUB_CHECK_RUN=1` | `checks: write` |

All three read the run summary (`GET /api/v1/ingest/runs/:runId/summary`, see [ingestion](../api/ingestion.md)) once, after every result of the shard was delivered. Nothing is read when delivery was incomplete.

## Workflow example

```yaml
name: e2e
on: [pull_request]
permissions:
  contents: read
  pull-requests: write
  checks: write
jobs:
  playwright:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: 24
      - run: npm ci
      - run: npx playwright test
        env:
          TESTPULSE_API_KEY: ${{ secrets.TESTPULSE_API_KEY }}
          TESTPULSE_API_URL: https://api.testpulse.example
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

```ts
reporter: [
  ["list"],
  ["@testpulse/reporter/playwright", { github: { jobSummary: true, prComment: true, checkRun: true } }],
],
```

## What each feature shows

- **Job summary:** status, counts (total, passed, failed, skipped, flaky, quarantined failures), duration, new failures, quarantined failures, flaky tests and a link to the run. Each shard writes its own job summary.
- **Pull request comment:** the same Markdown in one comment. The reporter finds its comment by the hidden marker `<!-- testpulse:run-summary -->` at the start of the body and updates it on re-runs. A summary longer than 60,000 characters is cut at a line break with a link to the full run. Only `pull_request` and `pull_request_target` runs comment.
- **Check run:** one completed check named `TestPulse`, or `TestPulse (shard 2/3)` for shards, on the pull request's head commit (on other events, `GITHUB_SHA`). Its conclusion follows the run status; while other shards still run it follows this shard's outcome. Every failed test becomes an annotation on its test's line, up to 1,000, sent 50 per request. Annotation paths are relative to the Playwright config directory, so set the `repositoryRoot` reporter option when the config is not at the repository root.

## Failures never fail CI

When GitHub refuses a request (a fork pull request's read-only token, a missing permission, a rate limit) or the summary can't be read, the reporter prints one warning for that feature and keeps Playwright's exit status. It doesn't retry GitHub requests. Test titles and paths are escaped, so suite text can't add links or HTML to the summary or the comment.
