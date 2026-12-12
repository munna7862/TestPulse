# S-142: Failed run notifications and the hourly digest

Milestone: P07-S03 task 4 · FR-NOT-06. Builds on S-106 to S-110.

- A received `run.failed` event now also notifies the organization's owners and admins, in the same commit as its
  webhook deliveries, with the run number, branch, project and failed test count and a link to the run. A retried job
  notifies nobody twice, and `run.recovered` notifies nobody. Each recipient's channel choice still applies through the
  usual preference routing (defaults: in app and email).
- `run.failed` email never goes out one by one. On each sweep, a recipient whose oldest pending failure is an hour old
  gets one digest email with every pending failure in that organization: the count, the count per project when there
  is more than one, the latest run, and a link to it. A single failure is sent as it is.
- Digests have their own one-click unsubscribe category, "failed run digests". Read failures, departed or deleted
  recipients and unsubscribed recipients are marked handled without an email.
- Every other notification type, SLA escalations included, is still emailed on its own as soon as the sweep sees it,
  so a digest never delays it. A failed digest send stays pending for the next sweep and does not hold up the others.

Acceptance: SC-NOT-007.
Not yet: `test.new_failure` (no such event is emitted yet), the per-user hourly cap on non-critical email (task 6),
and `run.failed` on the preferences page: the approved SC-NOT-020 test fixes the list of tunable types, so adding it
there needs an approved spec change.
