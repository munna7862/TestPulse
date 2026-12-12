# S-131: Leaderboard endpoint

Milestone: P08-S03 (API half) · FR-ANL-03. Builds on S-127 and S-130.

- `GET /api/v1/projects/:projectId/analytics/leaderboards?from=&to=&limit=` (Viewer and up) returns three boards from
  `TestCaseDailyMetric`: failing (by failure count), slowest (by average duration weighted by result count) and flakiest
  (by flaky result count, then the case's flaky score). Ties break by title, then id, so repeated reads agree.
- `readLeaderboard` in `packages/db` does the grouping in SQL, one tenant transaction for the three boards; cases with
  nothing to rank on a board are left off it, and rows outside the window or project never count.
- Window rules match the daily series (inclusive UTC days, at most 366); `limit` is 1 to 50 per board, default 10.

Acceptance: SC-ANL-004.
Not yet: the leaderboard tables and dashboard cards in the web app, per-test p95, and refresh on run completion.
