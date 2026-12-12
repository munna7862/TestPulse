# S-141: Project overview

Milestone: P08-S02 task 6 (with P06-S05 and P08-S03) · FR-DASH-05.

- New page `/o/:orgSlug/p/:projectSlug`, linked as "Project overview" from Test Runs, with three cards:
  - Pass rate, last 7 days: test pass rate, run pass rate and finished runs over the last 7 UTC days on all branches,
    and the change in percentage points from the 7 days before. Rates are weighted like the API's daily rates (skipped
    results excluded), from one 14-day call to the daily analytics endpoint.
  - Flakiest tests, last 30 days: the top five from the leaderboard endpoint, each linked to its test case.
  - Quarantine health: the existing card from the quarantine dashboard (open, escalated, overdue, time to resolve).
- Links to Test runs, Analytics, Quarantines and Flaky tests. Each card loads and fails on its own with a retry; a lost
  project or access shows the access message.

Acceptance: SC-DASH-007.
