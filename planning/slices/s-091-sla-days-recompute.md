# S-091: Keep open quarantine due dates in step with the project SLA

Milestone: P06-S05 · FR-QUA-05, FR-ORG-05 · SC-QUA-070/071.

## Outcome
When an Admin changes a project's SLA (7/14/30/60 days), every open quarantine in that project gets
`slaDueAt = createdAt + slaDays`, so warnings and escalations follow the new SLA.

## Acceptance criteria (EARS)
AC1 When `slaDays` changes, the project service shall move `slaDueAt` of every ACTIVE or INVESTIGATING record in
that project, in the same transaction as the setting.
AC2 The service shall leave closed records, other projects and markers already set unchanged.
AC3 While an opening has read the SLA and not yet committed, an SLA change shall wait for it and then include the new
record; an opening that starts after the change shall use the new SLA.

## Non-goals
No change to the API contract or UI (the SLA setting already exists). Markers already set are not cleared when the SLA
grows.

## Contracts touched
Master plan §5 (`Project.slaDays`, `QuarantineRecord.slaDueAt`), P06-S05 task 5.

## Tests written first
`apps/api/test/quarantine/quarantine-sla-days.acceptance.test.ts`, `packages/db/test/project-sla.int.test.ts`.

## Done means
Required checks green · the PR merged.
