# S-028: Keep individual run pages current

Milestone: M1 First live run · Appetite: one session · Risk: medium (cached pages and access changes)

## Outcome

The open run's counters and loaded result pages refresh from REST when the live gateway reports progress or
the browser reconnects. Expanded failure details do not reload on unrelated updates.

## Acceptance criteria

- When the browser receives an event for the open run or rejoins the project, refetch the run snapshot and
  loaded result pages without cancelling an in-flight pagination request.
- Other runs' events do not refresh the open run. Do not treat realtime payload counters as authoritative.
- If access is revoked, remove the current run snapshot and cached result and failure data, then reauthorize.

## Non-goals

Running now, degraded-mode polling, deployment changes, showing failure payloads over the socket.

## Contracts and evidence

[ADR-002](../../docs/architecture/adr-002-realtime-engine.md),
[ADR-010](../../docs/architecture/adr-010-realtime-access-version.md),
and [Realtime event dictionary](../../docs/api/realtime-events.md). Covers SC-RT-007, with run-specific
event filtering in the realtime module's unit suite and browser evidence for pagination and revocation.
