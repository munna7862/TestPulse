# S-038: Recover scoring after a queue job disappears

Milestone: flaky detection · Sprint: P06-S01 · risk: medium (retries and migration)

## Outcome

A finalized run's need for flaky analysis survives Redis losing an accepted job.

## Acceptance criteria

- The final passed or failed shard records pending analysis in the same database transaction.
  Partial/cancelled runs and existing old rows do not get a new pending marker.
- The completion sweep reconstructs at most 50 pending analysis jobs from eligible projects per
  pass. It uses the normal stable job ID and does not replay a completed domain event.
- A job clears the marker only after its final batch commits, including empty runs.
  A failed batch or an accepted but lost job leaves the work recoverable.

## Evidence and non-goals

ADR-007 and master plan §4.4. SC-FLK-013: real PostgreSQL and Redis contract plus database
batch-acknowledgment and ingestion receipt tests. Additive migration only. No historical backfill,
live state-change events, new queue, notification, deployment, or retention policy change.
