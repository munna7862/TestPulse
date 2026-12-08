# S-021: Issue single-use realtime tickets

Milestone: M1 First live run · Appetite: 1 session · Risk: high (authentication)
Covers: P05-S01 task 3; FR-RT-01 (ticket portion)

## Outcome

A browser with an active session can obtain a short-lived ticket for the upcoming realtime gateway.

## Acceptance criteria

- AC1 When an active cookie session makes a same-origin POST, issue an opaque 60-second ticket in a non-cacheable response.
- AC2 If the cookie session or origin is invalid, deny the request without issuing a ticket.
- AC3 When a ticket is redeemed, return its user ID once; reject missing, malformed, expired, and already redeemed tickets.
- AC4 If storage fails or is unconfigured, issuance returns a generic 503 without exposing credentials.

## Boundaries

The gateway, room authorization, and browser reconnect behavior are separate slices. This endpoint issues tickets only;
it does not grant access to tenant data. Redis 7 stores only a hash of each token and uses atomic GETDEL.

## Tests written first

SC-RT-011: HTTP cookie, origin, response, and outage tests. SC-RT-012: real Redis TTL and concurrent redemption.
