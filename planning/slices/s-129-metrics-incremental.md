# S-129: Incremental daily metrics

Milestone: P08-S01 · FR-ANL-01 (third part). Builds on S-127 and S-128.

- The minute run-completion sweep also rebuilds project days (today and yesterday, UTC) where a finished run's
  `updatedAt` is not older than that day's `*` row, or the row is missing. Up to 20 project days per tick, oldest change
  first, each in its own tenant transaction.
- It compares timestamps instead of reacting to events, so a skipped sweep is caught up on the next one, and a run
  that finishes while its day is being rebuilt is picked up again. The nightly reconciliation still recomputes the
  previous day in full.

Acceptance: SC-ANL-007.
Not yet: 7/30/90-day stability scores, the analytics endpoints and a cron monitor.
