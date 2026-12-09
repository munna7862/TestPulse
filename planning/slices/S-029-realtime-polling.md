# S-029: Keep run pages useful when realtime is unavailable

Milestone: M1 First live run · Appetite: one session · Risk: medium (availability and cached permissions)

## Outcome

The Runs dashboard and an open run stay current during a socket outage without needing a manual reload.

## Acceptance criteria

- After 15 seconds without an acknowledged room join, show a status banner and fetch the current REST snapshot.
- While disconnected, request a refresh every 5 seconds through the existing scoped query path. A successful
  rejoin removes the banner, stops the timer and catches up once through REST.
- Switching projects or leaving the page clears the timers. A denied join or REST access failure stops the
  affected poller and leaves no previously visible protected rows.

## Non-goals

Running now, reporter changes, staging deployment, and changing the gateway's retry or transport policy.

## Contracts and evidence

[ADR-002](../../docs/architecture/adr-002-realtime-engine.md),
[Realtime event dictionary](../../docs/api/realtime-events.md), SC-RT-009 and FR-RT-06.
Fake timers prove the outage window, cadence, stop and cleanup. A targeted Playwright test covers the banner,
updated rows during the outage and normal behavior after rejoining.
