# S-134: Analytics export

Milestone: P08-S04 tasks 4 to 6 (API half) · FR-ANL-05. Builds on S-133.

- `GET /api/v1/projects/:projectId/analytics/export?format=csv|json&view=daily|test-cases&from=&to=&branch=` (Viewer
  and up, session-authenticated like the views) streams a download with `Content-Disposition: attachment` and
  `Cache-Control: private, no-store`.
- `daily` exports the project's daily rows for one branch (default `*`); `test-cases` exports one row per test case per
  day with its title, read 2,000 rows at a time by keyset on (date, test case id), titles looked up per page.
- CSV goes through the shared formula-safe encoder (`'` before `=`, `+`, `-`, `@` and look-alikes). JSON is one
  envelope with a `rows` array, written as it streams.
- The row count is checked first; above 100,000 rows the request fails with 413 `PAYLOAD_TOO_LARGE` and a hint to pick
  a shorter range, so a huge export never starts.

Acceptance: SC-ANL-006.
Not yet: export of the leaderboard, MTTR and branch comparison views, download buttons in the web app.
