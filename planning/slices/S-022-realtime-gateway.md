# S-022: Authenticate WebSocket connections

Milestone: M1 First live run · Appetite: 1 session · Risk: high (authentication)
Covers: P05-S01 transport, Redis adapter and handshake; FR-RT-01

## Outcome

The API can accept a WebSocket connection from the configured web origin after consuming a single-use ticket.
The socket joins only its own user room at this stage.

## Acceptance criteria

- AC1 When the configured browser origin presents a fresh ticket, accept a WebSocket connection and join its user room.
- AC2 If an origin is absent or incorrect, deny the transport before consuming any ticket.
- AC3 If the ticket is absent, malformed, expired, already consumed, or cannot be checked, deny the connection without returning internal error details.
- AC4 When Fastify closes, disconnect its WebSocket clients and close adapter resources.

## Non-goals

Project room commands, membership eviction, cross-instance delivery verification, and client reconnect wiring follow in separate slices.
No project messages can be delivered to clients through this slice alone.

## Tests written first

SC-RT-001/002: origin, authentication, private user room, single use, storage outage, and graceful shutdown through a real Socket.IO client.
Contracts: master plan §6.1, ADR-002, and the realtime event dictionary.
