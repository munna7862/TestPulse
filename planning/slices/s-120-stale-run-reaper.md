# S-120: Stale-run reaper

Milestone: P04-S06 · FR-ING-08.

- The minute run-completion sweep also finds `RUNNING` runs whose `lastActivityAt` is more than 30 minutes old (50 per
  tick, oldest first, by the existing `[status, lastActivityAt]` index), so a worker that slept catches up.
- Each run is timed out under the same org, project and run locks as ingestion: a late result batch either lands first
  (the run is fresh again) or gets `409 RUN_COMPLETED` afterwards. Status `TIMED_OUT`, counts from its saved results,
  `finishedAt` at the last activity, and no domain event or flaky analysis.
- Only the reaper that changed the run publishes `run:completed`, so it goes out once.

Acceptance: SC-ING-014.
Not yet: a webhook or notification for timed-out runs (not in the event catalog).
