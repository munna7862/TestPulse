# S-030: Show the runs currently in progress

Milestone: M1 First live run · Appetite: one session · Risk: medium (scope and stale state)

## Outcome

The Runs dashboard gives the active project's latest three in-progress runs their own area, independent
of history filters, with progress where the reporter supplied a total and a link to each run.

## Acceptance criteria

- Request at most three running rows using the existing project-scoped API. Link to the full running filter
  if the response has a next page. Empty, loading, unavailable and unknown-total states remain understandable.
- Catch up after reconnect or a run event through the same authorized project subscription and REST path as
  recent history. Do not use socket payloads as displayed run state.
- A completed run leaves the panel after the next fresh snapshot. An access failure hides protected
  rows from both queries, and changing projects never displays another project's run.

## Non-goals

Overview metrics, historical charts, virtualization, and reporter or deployment changes.

## Contracts and evidence

[Project overview wireframe](../../docs/ux/wireframes/02-project-overview.md),
[Realtime event dictionary](../../docs/api/realtime-events.md), FR-DASH-02 / SC-DASH-004.
