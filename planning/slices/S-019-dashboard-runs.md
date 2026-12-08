# S-019 · Browse real runs in the dashboard

Milestone M1 First live run · Risk medium because project changes must immediately hide the previous project's data.

Covers the initial run-list view from [P05-S04](../sprints/P05-S04-run-summary-cards-list.md) and advances FR-DASH-02.

## Outcome

A signed-in user can see the selected project's test runs on the Runs page, narrow the list, and load older runs.

## Acceptance criteria

- **AC1** When the user selects a project, the Runs page shall fetch and display its runs with the run number, branch, status, start time, and result counters. Changing the project shall hide the previous project's runs while the new request is pending.
- **AC2** When the user applies status, branch, or date filters, the page shall put those filters in the URL and request the filtered list. A reload or shared URL shall restore the same filter values.
- **AC3** When the API returns a next cursor, the user shall be able to load the next page. The previous runs shall stay visible. The UI shall show distinguishable loading, empty, and error states with a retry action.
- **AC4** The existing new-user onboarding remains available. The run list and filters shall be keyboard accessible and pass axe in light and dark themes.

## Non-goals

Run detail screens, realtime subscriptions, and full reporter-to-dashboard acceptance. The first dashboard list uses the existing authenticated REST endpoint.

## Contracts

[REST API project routes](../../docs/api/rest-api.md#projects), [project run-list slice](S-017-project-run-list.md), and the existing workspace selection and design system.

## Tests written first

Playwright covers SC-DASH-003, an authenticated run list with scoped paging, the failure and retry states, and axe in both themes. The query URL helpers and meta-aware API response parsing receive focused unit tests.

## Done means

The Playwright acceptance tests fail before implementation and pass afterward. Local verification, browser checks, independent review, and required GitHub checks pass before merge.
