# S-025: Authorize and retire realtime project rooms

Milestone: M1 First live run · Risk: high (tenant isolation)
Covers: FR-RT-02, FR-RT-04; the ADR-010 gateway and publisher wiring.

- Join accepts an authenticated user's live project membership and assigns only the corresponding versioned room.
- Missing, malformed, deleted and foreign projects return the same denial. Leave cancels any pending join.
- The publisher resolves the active project and current entitlement version after commit; it never publishes to a
  stale version from the event. Revocation is effective for later publications even before socket cleanup.
- A bounded reconciliation loop evicts removed/downgraded memberships and asks unaffected stale clients to reconnect
  and refetch. Redis loss continues to close local sockets. Browser reconnect wiring and two-instance proof follow.

[ADR-010](../../docs/architecture/adr-010-realtime-access-version.md)
