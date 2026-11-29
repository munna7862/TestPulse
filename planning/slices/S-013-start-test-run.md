# S-013 — Start a project test run from CI

Milestone: M1 First live run · Appetite: 1 session · Risk: high (shard races, quota, and tenant isolation)
Covers the run-start portion of [P04-S02](../sprints/P04-S02-test-run-ingestion-api.md), FR-ING-01, and the start portions of FR-ING-02 and FR-ING-07.

## Outcome

A CI reporter can create or join a run with a project API key and receive its stable run number and dashboard URL.

## Acceptance criteria (EARS)

- **AC1** When a valid project API key starts a new external run, the API shall create a running row, allocate the next project run number, and return 201 with the new ID. After the commit, it shall publish one `run:started` event for the owning project.
- **AC2** When multiple shards start a running external ID, the API shall return the same run, count each distinct shard's expected tests once, and return 200 for joins and retries. If the total shard count differs or the run is already final, the API shall return the documented 409 code.
- **AC3** If a bearer key is invalid or revoked, the API shall return 401. If two projects submit the same external ID, each run and its event shall stay in the project selected by its own key.
- **AC4** If a new run would exceed the organization's UTC monthly quota, the API shall return 429 with the reset time. Concurrent starts across sibling projects shall respect the same quota, an existing running ID shall still be joinable, and deleting a run shall not return its quota.
- **AC5** When the JSON or gzip JSON start payload violates the wire schema, the API shall return 400 without creating a run. If publishing fails after commit, the start response shall still report success and the API shall log the publication failure.

## Non-goals

Result batches, completion, gateway membership, and the run-detail browser route follow in their own slices.

## Contracts touched

[Master plan §4.2](../master/TestPulse_Master_Plan.md#42-ingestion-pipeline), [§6](../master/TestPulse_Master_Plan.md#6-event-registry), [§7.2](../master/TestPulse_Master_Plan.md#72-isolation-rules), [§8](../master/TestPulse_Master_Plan.md#8-plan-limits-and-quotas), [ADR-007](../../docs/architecture/adr-007-ingestion-protocol.md), and [ingestion API §1](../../docs/api/ingestion.md#1-start-run).

## Risks to test explicitly

- Prove that requests overlap before quota and duplicate-run decisions.
- Start from both a valid and a revoked key. Verify that another tenant's external ID is a separate run and does not expose its metadata.
- Read through a separate database connection while the fake publisher runs to prove commit order.

## Tests written first

`apps/api/test/ingest/run-start.acceptance.test.ts` covers SC-ING-001, SC-ING-002, SC-ING-015, SC-KEY-006, and the run-start portion of SC-ING-013. Add a scenario for malformed start requests and delivery failure.

## Done means

The local quality gate and required CI checks pass. The PR records independent reviews and merges to protected main.
