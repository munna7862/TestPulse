# S-090: Mark quarantine SLA warnings, escalations and overdue records

Milestone: P06-S05 · FR-QUA-05 · SC-QUA-009/010/011.

## Outcome
Open quarantines that age past 80%, 100% and 200% of their SLA get `warnedAt`, `escalatedAt` and
`overdueFlaggedAt` set once each, and the matching `quarantine.sla_warning`, `quarantine.sla_escalated` and
`quarantine.overdue` domain events are queued for the P07 notification router.

## Acceptance criteria (EARS)
AC1 When the SLA sweep runs at or after 80% / 100% / 200% of the span from `createdAt` to `slaDueAt` of an open
(ACTIVE or INVESTIGATING) record, the worker shall set the matching marker to the sweep time.
AC2 While a marker is already set, the worker shall not change it, even when sweeps are retried or overlap.
AC3 When a sweep finds a record past several thresholds (the free-tier process slept), the worker shall set each
missing marker in order (warning before escalation before overdue) in that sweep.
AC4 If the record is closed, its project or organization is soft-deleted, or its `slaDueAt` changed since discovery,
then the worker shall not set a marker for it in that sweep.
AC5 When a marker is set, the next delivery sweep shall enqueue its domain event with a stable job ID and lean,
strict data (quarantine ID and tenant scope only); a failed enqueue stays pending for the next sweep.
AC6 When the worker receives an SLA event, it shall record first receipt only if the kind, record and live tenant
scope match; repeated or mismatched receipts change nothing.

## Non-goals
No notification routing, email, UI, metrics, or recomputation of `slaDueAt` when `slaDays` changes (follow-up
slices). Markers already set stay set if the SLA later grows.

## Contracts touched
Master plan §5 (`QuarantineRecord` markers), §6.2 (domain events), §7.2 rule 6 (jobs carry scope). Reuses the
S-057/S-058 durable-source-plus-receipt pattern. New job schema: `QuarantineSlaJobSchema` in
`packages/shared/src/events/quarantine.ts`.

## Risks to test explicitly
- Races: two overlapping sweeps set each marker and queue each event once.
- Free-tier catch-up: one sweep after a long sleep sets all due markers in order.
- Isolation: receipts with a sibling project, other org, or wrong kind are ignored; deleted tenants are skipped.

## Tests written first
`apps/api/test/quarantine/quarantine-sla.acceptance.test.ts` (SC-QUA-009, SC-QUA-010, SC-QUA-011) and
`packages/shared/src/quarantine/sla.acceptance.test.ts` (threshold maths).

## Done means
Required checks green · the PR merged.
