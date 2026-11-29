# S-012 — Define and publish run lifecycle events

Milestone: M1 First live run · Appetite: 1 session · Risk: medium (project room routing and Redis failures)
Covers the publisher portion of [P04-S02](../sprints/P04-S02-test-run-ingestion-api.md), supporting FR-ING-01, FR-ING-03, FR-ING-04, and FR-RT-03.

## Outcome

Ingestion producers can publish a validated run lifecycle event to its project room through the Socket.IO Redis emitter after their database transaction commits.

## Acceptance criteria (EARS)

- **AC1** When the publisher receives a valid start, progress, or completion event, it shall stamp a ULID and version 1, retain the producer's commit timestamp, and publish one packet to that event's project room.
- **AC2** If the event has an invalid payload, missing project, or extra data outside the event contract, the publisher shall reject it before contacting Redis.
- **AC3** If Redis rejects the publication, the publisher shall return the failure to the caller so the caller can report it while preserving the committed run mutation.

## Non-goals

The ingestion routes own commit timing and post-commit failure handling. Gateway membership checks, client delivery, and reconnect behavior follow in later slices.

## Contracts touched

[Master plan §6.1](../master/TestPulse_Master_Plan.md#61-socketio-events-server--client), [ADR-002](../../docs/architecture/adr-002-realtime-engine.md), and the [event dictionary](../../docs/api/realtime-events.md).

## Risks to test explicitly

Other projects use different room channels. Reject unsupported payload fields and oversized progress batches. Preserve asynchronous transport errors.

## Tests written first

`apps/api/test/realtime/run-publisher.acceptance.test.ts` covers AC1–AC3. `apps/api/test/realtime/run-publisher.contract.test.ts` exercises Redis Pub/Sub. Both use SC-RT-010.

## Done means

Acceptance tests fail before implementation and pass afterward. Local verification and the required CI jobs pass, independent review findings are addressed, and the PR merges.
