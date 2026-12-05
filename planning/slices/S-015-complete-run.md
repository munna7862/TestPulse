# S-015 · Finalize test runs when all shards finish

Milestone M1 First live run · Risk high because completion races with result ingestion and publishes work to Redis.

Covers the completion endpoint in [P04-S02](../sprints/P04-S02-test-run-ingestion-api.md), FR-ING-02 and FR-ING-04.

## Outcome

A CI reporter can finish each shard independently. TestPulse finalizes the run once and sends its final status and counters to live listeners and downstream jobs.

## Acceptance criteria

- **AC1** When a project key submits a valid completion for a shard, the API shall record that shard's outcome and finish time once. While another shard is outstanding, it shall return `RUNNING` and the updated completed-shard count. When a shard resends its completion, the API shall return that shard's original successful response and preserve the recorded outcome.
- **AC2** When the last shard completes, the API shall finalize the run from the stored results and shard outcomes. An interrupted shard takes precedence and yields `CANCELLED`. Otherwise, a stored failure yields `FAILED`, including quarantined failures. Otherwise, the run ends `PASSED`. The run finish time shall reflect the latest shard finish time.
- **AC3** When finalization commits, the API shall publish one lean `run:completed` event and enqueue `flaky-analysis`. It shall also enqueue `run.failed` for a failed run or `run.recovered` for a passing run whose preceding completed run on the same branch was failed. Duplicate requests shall create no duplicate jobs. Pending job dispatch shall survive a temporary queue outage.
- **AC4** If the run is unknown or belongs to another project, the API shall return 404. It shall reject invalid credentials with 401 and invalid payloads or out-of-range shard indices with 400. After finalization, result requests shall return 409. A result write racing completion shall either commit before finalization and count toward the final outcome or receive 409.

## Non-goals

Reporter and web changes, stale-run reaping, flaky-analysis processing, and notification delivery. Completion submits the real jobs and events for later consumers.

## Contracts touched

[Master plan §4.2, §5, §6 and §7](../master/TestPulse_Master_Plan.md), [Ingestion API §3](../../docs/api/ingestion.md#3-complete-shard), [ADR-007](../../docs/architecture/adr-007-ingestion-protocol.md), shared ingestion Zod schemas, and the existing `run:completed` event schema.

## Risks and tests

- Use a shared run lock across completion and results. Exercise overlapping completions and a concurrent result submission on migrated PostgreSQL.
- Verify a sibling project and a foreign organization receive the same 404. Verify duplicate completions preserve the first outcome and produce no extra event or queue job.
- Verify the committed state is visible when publication happens. Exercise queue retry and job deduplication with real Redis, including recovery after service restart in the free deployment profile.

## Tests written first

Add `apps/api/test/ingest/run-complete.acceptance.test.ts` for SC-ING-007 and SC-ING-008. Register new scenarios for concurrent finalization, duplicate shard completion, tenant isolation, and queue recovery as needed.

## Done means

Acceptance tests fail before implementation and pass afterward. Local verification and required GitHub checks pass, the independent reviewers report any proven findings, and the PR merges.
