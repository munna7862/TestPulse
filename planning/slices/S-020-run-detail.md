# S-020 · Open a test run and inspect failed results

Milestone M1 First live run · Appetite one slice · Risk medium because links resolve within a multi-tenant workspace.

Covers the REST-backed view from [P05-S03](../sprints/P05-S03-live-test-run-progress.md) and the run-detail link from [P05-S04](../sprints/P05-S04-run-summary-cards-list.md). Advances FR-DASH-01 and FR-DASH-02.

## Outcome

A workspace member can open the reporter's dashboard URL or select a run from history, see its summary and failure-first results, and expand a failed result to read or copy its error and stack.

## Acceptance criteria

- **AC1** When a member selects a run or opens its shared URL, the page shall resolve the organization and project in the URL, fetch the summary by its explicit project-local run number, and show the run status and reported counts. An unavailable workspace or run shall show an unavailable state.
- **AC2** When the run summary loads, the page shall use the returned run ID for its result requests, keep API order with failures first, and let the member load more results by cursor while retaining the existing rows.
- **AC3** When the member expands a failed result, the page shall fetch its error details on demand, display the message and stack as plain text with ANSI controls removed, and offer a copy action for the displayed error.
- **AC4** The detail page shall handle loading, empty, and error states. Run links and failure controls shall be keyboard operable and the page shall pass axe in light and dark themes.

## Non-goals

Sockets, live progress updates, performance at 10,000 results, test case history, and end-to-end reporter ingestion proof.

## Contracts

[Master plan §4.2 and §7](../master/TestPulse_Master_Plan.md), [REST project run routes](../../docs/api/rest-api.md#projects), and [S-018](S-018-run-details.md). No API contract changes.

## Tests written first

`apps/web/e2e/run-detail.spec.ts` covers SC-DASH-002, the reporter link, run-number lookup, cursor paging, unavailable and empty states, and accessibility.

## Done means

The acceptance browser tests fail before implementation and pass afterward. Local verification, independent review, and required GitHub checks pass before merge.
