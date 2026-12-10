# S-040: Deliver committed flaky state changes

Milestone: P06-S01 · FR-FLK-05 · SC-FLK-009

A completed score transition becomes a lean project realtime event and a durable internal
domain-event receipt. The completion sweep reads at most 50 pending rows per pass and
reuses the outbox ULID for retries. It validates each row's current tenant; Redis failures
leave the affected stream pending and do not acknowledge the other stream prematurely.

## Acceptance and boundaries

- The project room is the current versioned room, never an unversioned or deleted project.
- The internal domain job verifies project ownership and conditionally acknowledges once.
- A publish failure can be retried with the same event ID. Pub/Sub is a hint, not a
  guaranteed exact-once delivery channel; a lost acknowledgment can repeat a packet.
- No user-facing notifications, client subscriptions, or changes to scoring policy.

Master plan §§6–7 and ADR-010. Evidence: PostgreSQL dispatch tests and real Redis packet/job
receipt. UI subscribers and retention of delivered records are separate slices.
