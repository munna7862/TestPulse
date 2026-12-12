# S-132: Analytics page

Milestone: P08-S02 and P08-S03 (web half) · FR-ANL-02, FR-ANL-03. Builds on S-130 and S-131.

- New page `/o/:orgSlug/p/:projectSlug/analytics`, linked from Test Runs as "View analytics".
- Range buttons (last 7, 30 or 90 UTC days, default 30) and a branch filter for the trends; leaderboards always cover
  all branches for the same range.
- Two daily bar charts (test pass rate, average run duration) drawn as plain SVG in the theme's primary colour, each
  with a text summary as its accessible name; days without runs stay blank. A "Show the numbers as a table" disclosure
  holds the full daily table (runs, run and test pass rates, flaky results, average and p95 duration).
- Top failing, slowest and flakiest lists link each test to its test case page.
- Access loss (401/403/404) shows the usual "unavailable" message; other errors offer Retry.

Acceptance: SC-ANL-003 (Playwright, light and dark axe checks).
Not yet: a charting library (needs approval to add a dependency), hover tooltips, dashboard cards on the overview, MTTR
and branch comparison (P08-S04).
