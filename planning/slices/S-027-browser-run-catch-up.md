# S-027: Catch up the Runs dashboard after reconnect

Milestone: M1 First live run · Appetite: one session · Risk: medium (reconnection and stale cache)

## Outcome

A signed-in viewer sees project run history update without reloading. When the connection drops, the browser
obtains a fresh ticket, rejoins and fetches the authoritative REST snapshot.

## Acceptance criteria

- After every join, the Runs view refreshes the current projection without cancelling in-flight pagination.
- Run messages trigger a scoped refresh only if the envelope and project match. Replayed event IDs are ignored.
- On an explicit revocation or denied join, the dashboard discards cached pages for that project and asks REST to
  reauthorize. Changing projects or leaving the page cancels pending work and closes the old connection.

## Non-goals

Live run details, the Running now panel, offline polling and degraded-mode UI, hosted deployment changes.

## Contracts and evidence

[ADR-002](../../docs/architecture/adr-002-realtime-engine.md),
[ADR-010](../../docs/architecture/adr-010-realtime-access-version.md) and
[Realtime event dictionary](../../docs/api/realtime-events.md).
SC-RT-007: focused browser reconnect test with a protocol peer and REST fixture.
SC-RT-008: bounded duplicate suppression and cleanup unit tests.
