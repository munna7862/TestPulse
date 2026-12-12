# S-147: Vitest reporter

Milestone: P04-S05 · FR-REP-02.

- `@testpulse/reporter/vitest` (`packages/reporter/src/vitest.ts`) streams Vitest results with the same session,
  batching, retries, final flush, redaction and GitHub summary/comment as the Playwright reporter.
- Starts the run on `onTestRunStart`, reports each test on `onTestCaseResult` (passed, failed, skipped, or flaky when it
  passed after a retry, with the retry count), completes on `onTestRunEnd` (unhandled errors count as failed).
- Shards (`--shard=i/n`) share the CI run ID. Watch mode sends nothing. Vitest is referenced for types only, so the
  package gains no dependency.

Acceptance: SC-REP-002 (`packages/reporter/test/vitest.acceptance.test.ts`, running a fixture suite through the Vitest
CLI against a local ingestion listener).
