# S-112: Run summary for CI reporting

Milestone: P07-S04 task 1 · FR-ING-10, FR-QUA-08.

- `GET /api/v1/ingest/runs/:runId/summary`, authenticated with the project API key like the other ingest routes, returns the stored counters, duration and three capped lists (new failures, quarantined failures, flaky tests) with dashboard links.
- A new failure is a failed result from a case that is not quarantined and whose latest result in an earlier run was not a failure, so long-standing failures don't hide new ones. Quarantined failures are listed apart (PRD §6).
- Read-only: no schema change, no locks; one repeatable-read transaction checks the key and reads the run.

Acceptance: SC-ING-025. Not yet: the reporter's job summary, PR comment and check run (tasks 2 to 6), which will call this endpoint.
