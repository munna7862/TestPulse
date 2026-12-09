# ADR-010: Version realtime project entitlement with tenant access changes

**Status:** Accepted for the persistence slice; transport integration follows before project subscriptions are enabled.  
**Related:** [ADR-002](adr-002-realtime-engine.md) and [ADR-006](adr-006-tenant-isolation.md).

## Decision

Version realtime project-room entitlement at the organization level. Store the version on the organization row
and increment it in the same PostgreSQL transaction as membership removal, a privilege downgrade, an ownership
transfer, or organization soft deletion. Do not change client-facing payloads.

Before enabling project-room traffic, the gateway and publisher must use the current version to agree on the
internal room: the gateway reads it with the authenticated membership and the publisher reads it with the active
project after commit. A publisher lookup after revocation cannot address the stale room. A publisher already past
its lookup may finish delivering the earlier authorized event. A deleted project has no active routing target.
Tell connected clients to reauthorize when entitlement changes; correctness must not depend on an eviction signal
being delivered first. Redis adapter remains the delivery mechanism.

## Tradeoff

A change retires room credentials for the whole organization, so unaffected viewers must reauthorize and catch
up. That is a smaller cost than authorizing every event separately for every socket, and is safer than treating
best-effort queue or Redis notification delivery as the authorization decision.
