# S-018 · Inspect a run and its test results

Milestone M1 First live run · Risk medium because error details and result paging must stay inside the selected project and run.

Covers run detail and results from [P04-S04](../sprints/P04-S04-history-timeline-query-apis.md) and FR-QRY-02.

## Outcome

A signed-in project member can read a running or completed run, browse its results with failures first, and fetch an individual failure's recorded error and stack trace.

## Acceptance criteria

- **AC1** When a Viewer or higher requests a run in their active project, the API shall return its summary, including status, counters, times, and shard progress. The summary can be addressed by ID or by the dashboard run number.
- **AC2** When a caller lists the run's results, the API shall return failures first. It shall support exact status filtering and cursor pagination. The list shall omit error messages and stack traces.
- **AC3** When a caller opens a result within the run, the API shall return its recorded error message and stack trace with the test identity and status.
- **AC4** If the requested run or result belongs to another run or project, the API shall return 404. A missing session shall return 401. Invalid list filters and cursors shall return 400 for an accessible run.

## Non-goals

Run comparison, test case history, the dashboard UI, and live subscriptions.

## Contracts

[Master plan §5 and §7](../master/TestPulse_Master_Plan.md), [REST API project routes](../../docs/api/rest-api.md#projects), and [ADR-006](../../docs/architecture/adr-006-tenant-isolation.md).

## Tests written first

The run detail acceptance tests use migrated PostgreSQL to exercise SC-QRY-003, project isolation, and cursor continuation across failure and success groups.

## Done means

Acceptance tests fail before implementation and pass afterward. Full verification, independent review, and required CI checks pass before merge.
