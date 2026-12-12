# S-137: Retention sweep

Milestone: P04-S06 (retention) · FR-PLAN-03.

- New `system.retention-sweep` job on the `system` queue, at 00:45 UTC daily (BullMQ cron with `tz: "UTC"`, registered
  at worker start, after the 00:15 metric reconciliation).
- For every live project in a live org it keeps `min(project.retentionDays, plan maximum)` days of raw run history
  (`effectiveRetentionDays` in `@testpulse/shared`; Free 7, Pro 90, Enterprise 365) and deletes finished runs created
  before that. Results go first, 2,000 at a time, then up to 100 runs per statement; the cascade removes shards and
  result batches. Runs still RUNNING are left to the reaper.
- Daily metrics, test cases, quarantines and annotations are kept. Rebuilding a day whose runs were deleted (backfill or
  reconcile) leaves its existing rows in place instead of writing zeros.
- Projects are found by a discovery helper in `packages/db`; every delete goes through the tenant client after
  confirming the project is a live one of that org. Selected by time, so the job is catch-up safe.

Acceptance: SC-PLAN-004.
Not yet: artifact or attachment storage (none exists yet), and a per-run size report for monitoring the result table.
