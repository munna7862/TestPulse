# S-133: MTTR trend and branch comparison endpoints

Milestone: P08-S04 tasks 1 and 3 (API half) · FR-ANL-04.

- `GET /api/v1/projects/:projectId/analytics/mttr?from=&to=` (Viewer and up): quarantine records closed in the window,
  as totals and one entry per ISO week (Monday, UTC). Mean and median count RESOLVED records only (time from
  quarantine to close, the same measure as the quarantine metrics endpoint); DISMISSED records are counted apart.
  Weeks without closings are zeros. The median is there because one long quarantine can skew the mean.
- `GET /api/v1/projects/:projectId/analytics/branches?from=&to=&base=&compare=`: two different named branches over the
  same window from `ProjectDailyMetric`, with run and result counts so different test counts are visible, run and test
  pass rates, run-weighted average duration, and compare-minus-base differences.
- `readMttrWeeks` in `packages/db` groups in SQL with the project join on `orgId`; branch totals use the tenant client.

Acceptance: SC-ANL-005.
Not yet: MTTR trend chart and branch comparison view in the web app, CSV/JSON export (P08-S04 tasks 4 to 6), digest
summary (task 7).
