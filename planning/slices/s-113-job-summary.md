# S-113: GitHub job summary from the reporter

Milestone: P07-S04 task 2 · FR-GH-01.

- When GitHub Actions runs the reporter with the job summary turned on (`github: { jobSummary: true }` or `TESTPULSE_GITHUB_SUMMARY=1`), the reporter reads `GET /api/v1/ingest/runs/:runId/summary` after the shard completes and appends Markdown to `$GITHUB_STEP_SUMMARY`: status, counters, duration, new failures, quarantined failures, flaky tests and the dashboard link.
- Test titles and paths render as escaped plain text, so suite text can't inject links or HTML into the summary.
- A failed summary request or file write prints one warning and never changes Playwright's exit status. Nothing is read when delivery was incomplete.
- Opt-in for now: the approved reporter acceptance test (SC-REP-001) inherits `GITHUB_STEP_SUMMARY` in CI and expects completion to be the last request, so turning it on by default needs that spec updated first.

Acceptance: SC-GH-001. Not yet: PR comment, check run, fork degradation and the GitHub setup guide (tasks 3 to 6).
