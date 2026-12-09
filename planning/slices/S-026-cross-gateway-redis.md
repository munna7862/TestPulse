# S-026: Prove live updates across gateways

Milestone: M1 First live run · Appetite: one session · Risk: medium (cross-instance delivery and isolation)
Covers FR-RT-03 and FR-RT-04.

## Outcome

A publisher can route one event through Redis to authorized viewers on different API instances. A removed
member stops receiving that project's events without losing access to an unrelated organization.

## Acceptance criteria

- When two clients on independent gateways join the same authorized project, both receive each published event exactly once.
- When a committed membership removal advances the room version, the removed socket is evicted, cannot rejoin,
  and receives no later run event from that project. An authorized viewer can rejoin and resume updates.
- The removed viewer still receives a subsequent event from a different organization where they remain a member.

## Non-goals

Browser reconnection and catch-up UI, Redis failover changes, deployment changes.

## Contracts and evidence

Master plan §4.3 and §7; [ADR-002](../../docs/architecture/adr-002-realtime-engine.md) and
[ADR-010](../../docs/architecture/adr-010-realtime-access-version.md).
`apps/api/test/realtime/cross-gateway.contract.test.ts` (SC-RT-005, SC-RT-006) uses real Redis, PostgreSQL,
single-use tickets, two independently listening gateways and real Socket.IO clients. An unrelated-room event
on the same Redis and WebSocket streams provides a delivery barrier without a fixed sleep.
