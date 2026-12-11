# S-099: Daily notification cleanup

Milestone: P07-S01 task 8 · FR-NOT-02 (architecture overview, scheduled jobs). Builds on S-094 storage.

- New `system.notification-cleanup` job on the `system` queue, scheduled every 24 hours by the worker.
- Deletes notifications whose `readAt` is more than 90 days ago, in bounded batches of 1,000 (at most 50 per run). Unread notifications are never deleted.
- Cross-tenant maintenance through a `@testpulse/db` helper, like the existing sweeps; it reads and returns no tenant data.

Acceptance: SC-NOT-014.
