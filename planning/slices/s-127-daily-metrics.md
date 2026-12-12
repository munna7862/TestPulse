# S-127: Daily metric tables and the day rebuild

Milestone: P08-S01 · FR-ANL-01 (first part).

- `ProjectDailyMetric` (`projectId`, UTC `date`, `branch`; `branch = '*'` is the all-branches total) and
  `TestCaseDailyMetric` (`testCaseId`, UTC `date`, indexed by `projectId, date`) through an additive migration. Rows
  cascade with their project or test case and are not touched by raw-result retention.
- `recomputeDailyMetrics(tx, scope, day)` in `packages/db` rebuilds one project day in SQL: a run belongs to the UTC
  day it finished, running runs are left out, the `'*'` row is written even for an empty day, and the run duration
  average and p95 (nearest rank) are computed in Postgres. It deletes and re-inserts the day under a transaction-scoped
  advisory lock, so it is idempotent and replaces drift. The project join repeats the tenant boundary.
- Stored counts, not rates: run pass rate is `passedRunCount / runCount` (failed counts `FAILED` and `TIMED_OUT`,
  cancelled runs count only towards `runCount`); test pass rate is read from the result counts.

Acceptance: SC-ANL-001.
Not yet: running the rebuild on run completion and in the 00:15 UTC reconciliation job, the backfill command
(SC-ANL-002), stability windows and the analytics endpoints.
