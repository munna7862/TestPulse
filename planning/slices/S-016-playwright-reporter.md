# S-016 · Stream a Playwright run from CI

Milestone M1 First live run · Risk high because transport failures must preserve the test runner's result.

Covers the first Playwright path from [P04-S05](../sprints/P04-S05-ci-reporter-npm-package.md) and advances FR-REP-01, FR-REP-03, FR-REP-04, FR-REP-06, and FR-REP-09.

## Outcome

A Playwright project can add the TestPulse reporter, send results while tests are running, and record its final outcome using the existing ingestion API.

## Acceptance criteria

- **AC1** When a Playwright suite runs with a configured reporter, it shall start one run per shard, send bounded batches before the suite finishes, and complete the shard after the final batch. GitHub Actions shards shall share the same external run ID. A local run shall have its own ID.
- **AC2** When a test fails and then passes on retry, the reporter shall send its final result as `flaky` with the retry count. It shall preserve the runner project and normalize test files relative to Playwright's configuration root.
- **AC3** If an ingest request fails transiently, the reporter shall retry within a bounded time using the same batch ID for each retry. If it cannot deliver, it shall preserve the runner exit status and emit one warning without credentials or test content. If disabled or missing configuration, it shall make no requests.
- **AC4** The local package shall build ESM, CommonJS, and types for the Playwright entry point. It shall have no runtime dependency on the unpublished shared workspace package.

## Non-goals

Vitest support, non-GitHub CI provider detection, secret pattern redaction, quarantine overrides, publication, and the live dashboard are subsequent slices. The first runner contract test uses a loopback endpoint. Proof through the full TestPulse stack follows with the live-run milestone.

## Contracts

[Master plan §4.2 and §10](../master/TestPulse_Master_Plan.md), [Ingestion API](../../docs/api/ingestion.md), and [ADR-007](../../docs/architecture/adr-007-ingestion-protocol.md).

## Tests written first

`packages/reporter/test/playwright.acceptance.test.ts` invokes a real Playwright runner with a loopback ingestion server. It verifies that a result arrives before the suite can finish, a flaky retry is reported, and an unavailable API leaves the runner successful. It covers SC-REP-001, SC-REP-003, and SC-REP-006 with transport-level evidence. Full fixture coverage for SC-REP-001 and SC-REP-004 follows through the TestPulse API.

## Done means

The initial acceptance tests fail before implementation and pass afterward. The package build, independent reviews, and required CI checks pass, and the PR merges.
