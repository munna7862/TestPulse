# S-128: Nightly metric reconciliation and backfill

Milestone: P08-S01 · FR-ANL-01 (second part). Builds on S-127.

- `system.daily-metrics-reconcile` runs at 00:15 UTC (BullMQ cron scheduler with `tz: "UTC"`, registered at
  startup) and rebuilds the previous UTC day for every live project in a live organization, 100 projects per page,
  one tenant transaction per project day. Rebuilding replaces drift, so a missed run is fixed by the next one.
- `npm run backfill:daily-metrics -w @testpulse/api -- --from YYYY-MM-DD --to YYYY-MM-DD [--org <id> --project <id>]`
  (a `backfill-daily-metrics` mode of the built worker entry, so it uses the documented system client)
  rebuilds an inclusive range of up to 400 days, for one project or all of them. It is idempotent and can be stopped
  and run again.

Acceptance: SC-ANL-002.
Not yet: incremental updates on run completion, stability windows, the analytics endpoints and a cron monitor.
