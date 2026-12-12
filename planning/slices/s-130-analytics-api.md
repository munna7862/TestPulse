# S-130: Daily analytics endpoint

Milestone: P08-S01 task 5 · FR-ANL-01 (read side). Builds on S-127.

- `GET /api/v1/projects/:projectId/analytics/daily?from=&to=&branch=` (Viewer and up, `project.read`) returns one point
  per UTC day in the inclusive range, at most 366 days, from `ProjectDailyMetric` only. `branch` defaults to `*`.
- Each point has the stored counts plus `runPassRate` (passed runs / runs) and `testPassRate` (passed results / results
  that ran; skipped left out, flaky not a clean pass), rounded to four places, null with nothing to divide by. Days with
  no row report zeros.
- Bad ranges get 400 `VALIDATION_ERROR`; deleted, foreign and unknown projects get the usual 404.

Acceptance: SC-ANL-008.
Not yet: leaderboards, MTTR and branch comparison views, stability scores, and the charts (P08-S02).
