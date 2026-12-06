# S-017 · Browse a project's test runs

Milestone M1 First live run · Risk medium because reads span a project and pagination must remain stable as CI writes.

Covers the run list from [P04-S04](../sprints/P04-S04-history-timeline-query-apis.md) and FR-QRY-01.

## Outcome

A signed-in project member can retrieve current and past runs for that project, including runs that are still accepting results. The list provides the counters and timestamps used by the dashboard.

## Acceptance criteria

- **AC1** When a Viewer or higher requests the run list, the API shall return only runs from the selected active project. Each item shall include run identity, branch, status, timestamps, shard counts, and counters. When there are no matching runs, the API shall return an empty list.
- **AC2** When the caller supplies status, branch, and date filters, the API shall apply them together. Invalid filters or pagination parameters shall return 400.
- **AC3** When the caller requests the next page with the returned cursor, the API shall continue in descending creation time and ID order. Inserting newer runs shall preserve the remaining items and their order.
- **AC4** If the project is missing, deleted, malformed, or outside the caller's organization, the API shall return 404. Requests without a valid session shall return 401.

## Non-goals

Run detail, paginated test results, test history, live subscriptions, and the dashboard UI.

## Contracts

[Master plan §5 and §7](../master/TestPulse_Master_Plan.md), [REST API pagination and project routes](../../docs/api/rest-api.md), and [ADR-006 tenant isolation](../../docs/architecture/adr-006-tenant-isolation.md).

## Tests written first

The run list acceptance tests cover SC-QRY-001, SC-QRY-002, and SC-SEC-001 against migrated PostgreSQL.

## Done means

The acceptance tests fail before implementation and pass afterward. Full verification, independent review, and required CI checks pass before merge.
