# Real-Time Event Dictionary (Socket.IO)

> **Sprint:** P01-S03 (design) → P04-S02 (publisher), P05-S01 (gateway), P05-S02 (client). Architecture: [ADR-002](../architecture/adr-002-realtime-engine.md). Canonical summary: master plan §6.

## 1. Connection

1. The client calls `POST /api/v1/realtime/ticket` (same origin, cookie session) → `{ ticket, expiresAt }`. The ticket is single-use and valid for 60 s. The endpoint requires the configured web Origin and sends `Cache-Control: no-store`.
2. `io(NEXT_PUBLIC_SOCKET_URL, { transports: ["websocket"], auth: { ticket } })`.
3. The gateway permits only WebSocket upgrades from the configured web Origin. It redeems the ticket (`GETDEL tp:ticket:<sha256(t)>` → `userId`) and joins `user:{userId}`. Failure → `connect_error` with `data.code` = `TICKET_INVALID`.
4. Every reconnect obtains a **new** ticket before opening the socket, including after a server-initiated disconnect.

If Redis is unavailable, REST remains available. The gateway accepts no upgrades until its Redis subscriptions are confirmed, and closes existing connections when it loses Redis. If there is no acknowledged room join for 15 seconds,
the Runs and run-detail views show a status notice and refresh via REST every five seconds. An acknowledged
join ends polling and triggers a catch-up fetch. A denied room or REST access failure stops the affected poller.

## 2. Client → server

| Event | Payload | Ack |
| :--- | :--- | :--- |
| `join:project` | `{ projectId }` | `{ ok: true }` or `{ ok: false, code: "NOT_FOUND" }` (non-member or unknown project, deliberately indistinguishable) |
| `leave:project` | `{ projectId }` | `{ ok: true }` |

The client re-sends `join:project` for every active project after each (re)connect. Room names are internal and versioned
(`project:{id}:v{version}`, see [ADR-010](../architecture/adr-010-realtime-access-version.md)).
Joins can also return `BUSY` for the same pending join, `LIMIT_REACHED` at 16 rooms per socket, or `UNAVAILABLE`
if the server cannot verify access. Leave cancels a pending join and is idempotent for a well-formed project ID.

## 3. Server → client

**Envelope (all events):**

```ts
RealtimeEnvelope<T> = {
  eventId: string       // ULID; clients dedupe with a bounded LRU
  type: string          // equals the Socket.IO event name
  version: 1
  occurredAt: string    // ISO-8601 UTC (time of the DB commit)
  orgId: string
  projectId?: string
  payload: T
}
```

| Event | Room | Payload | Producer | Client action |
| :--- | :--- | :--- | :--- | :--- |
| `run:started` | `project:{id}` | `{ runId, runNumber, branch, commitSha, startedAt, shardTotal?, expectedTestCount? }` | Ingest start (create only) | Prepend to the run list; show in "Running now" |
| `run:progress` | `project:{id}` | `{ runId, counters: RunCounters, expectedTestCount?, results: Array<{ testCaseId, title, status, durationMs, quarantined?: boolean }> (≤ 1,000) }` | Each committed batch | Refresh the open run snapshot and loaded result pages; counters come from REST |
| `run:completed` | `project:{id}` | `{ runId, status, counters, durationMs, quarantineUnblocked?: boolean }` | All shards done / reaper | Finalize the views; invalidate analytics queries |
| `testcase:flaky-changed` | `project:{id}` | `{ testCaseId, flakyState, flakyScore }` | Flaky analysis (state change only) | Refetch the scoped ranking and matching case summary from REST |
| `quarantine:changed` | `project:{id}` | `{ quarantineId, testCaseId, status, assigneeId?, markers?: { warnedAt?, escalatedAt?, overdueFlaggedAt? } }` | Quarantine API, SLA job | Refetch the matching case summary and visible quarantine detail from REST |
| `annotation:created` | `project:{id}` | `{ annotationId, testCaseId, authorId }` | Annotation API | Refetch the feed if that test is open |
| `notification:new` | `user:{id}` | `{ notificationId, type, title, linkPath }` | Notification router | Increment the badge; prepend to the popover |

Flaky state changes are recovered from the database outbox by the completion sweep. Realtime
publication and internal domain receipt are acknowledged separately. After a transport or
worker failure, a publication may be retried with the same ID; consumers deduplicate and
use REST to resolve the current state. A Redis publish receipt is not a client receipt.

Rules:

- Run event schemas are exported by `@testpulse/shared`. They require a project ID, use uppercase run and result statuses, and reject unknown fields.
- Never include stack traces, comment bodies, emails, or secrets in events.
- Events are emitted **after** the DB commit. Treat them as hints: if anything seems inconsistent, refetch.
- Additive payload changes keep `version: 1`. Breaking changes bump `version`, and clients ignore unknown versions.
- Throughput guard: one `run:progress` per ingested batch per run. Clients coalesce cache writes per animation frame.

## 4. Membership changes

New publication lookups after revocation no longer address retired rooms. During periodic rechecks, the gateway leaves
retired rooms and emits `access:revoked { projectId }` when access was removed, the role was downgraded, or the project
was deleted. An unchanged member affected by a version change reconnects and refetches to catch up.
`access:revoked` is the only control event outside the registry above.
