# S-014 — Stream CI result batches into a running test run

Milestone: M1 First live run · Appetite: 1 session · Risk: high (tenant isolation and concurrent writes)
Covers result ingestion from [P04-S02](../sprints/P04-S02-test-run-ingestion-api.md) and auto-discovery from [P04-S03](../sprints/P04-S03-test-case-deduplication.md). Advances FR-ING-02, FR-ING-03 and FR-ING-05.

## Outcome

A reporter can stream results during a run. TestPulse assigns stable test identities, persists each accepted batch in one transaction, and publishes the updated counters after commit.

## Acceptance criteria (EARS)

- **AC1** When a valid key posts a batch of up to 1,000 results for its running run, the API shall persist the suite, case, result and updated counters together. It shall return those counters and publish one lean `run:progress` event after the commit.
- **AC2** When two shards report the same test or a batch is retried, PostgreSQL shall preserve one case per project fingerprint and one result per run and case. The latest report shall replace the previous result, and retries shall leave counts exact.
- **AC3** If a run is unknown or belongs to another project, the API shall return 404. If the owning key posts to a final run, the API shall return 409. The monthly run quota shall govern new run creation and allow batches for already-started runs.
- **AC4** If any item fails validation, the API shall report its zero-based index and field path without storing any of the batch. If a request exceeds the item count or byte limit, the API shall reject the entire request.
- **AC5** When Windows and POSIX reports refer to the same repository-relative test, the API shall resolve them to the same case. Distinct runner projects shall retain distinct test identities.

## Non-goals

Shard completion, stale-run reaping, query endpoints, and the client live view follow in separate slices.

## Contracts touched

[Master plan §4.2](../master/TestPulse_Master_Plan.md#42-ingestion-pipeline), [§5](../master/TestPulse_Master_Plan.md#5-domain-model--multi-tenant-data-schema), [§6](../master/TestPulse_Master_Plan.md#6-event-registry), [ADR-007](../../docs/architecture/adr-007-ingestion-protocol.md), and [ingestion API §2](../../docs/api/ingestion.md#2-send-results).

## Risks to test explicitly

Concurrent discovery and same-run writes preserve uniqueness and exact counters. A foreign key cannot read or mutate another project's run, including a sibling project in the same organization. Events never contain stack traces or error messages.

## Tests written first

`apps/api/test/ingest/run-results.acceptance.test.ts` covers SC-ING-003, SC-ING-004, SC-ING-005, SC-ING-006, SC-ING-011, SC-ING-013, and SC-KEY-006. Add a scenario for a result batch rejected after a run is final.

## Done means

Acceptance tests fail before implementation and pass afterward. The required quality and browser checks pass, independent review findings are addressed, and the PR merges.
