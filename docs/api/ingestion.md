# Ingestion API Contract (v1)

> **Sprint:** P01-S03 (design) → implemented in P04-S02/S03/S06, consumed by `@testpulse/reporter` (P04-S05). The design rationale is in [ADR-007](../architecture/adr-007-ingestion-protocol.md). Canonical summary: master plan §4.2.
> The start-run and result-batch Zod schemas live in `packages/shared/src/api/ingest.ts`. Update the wire contract and its schemas in the same PR. The ingestion API is a **public API** from P04-S05 onward. Breaking changes require `/api/v2`.

## OpenAPI reference

Download the [OpenAPI 3.1 JSON](ingestion.openapi.json) and import it into a compatible client. Set the server to your API origin without a path prefix. Supply a project key at runtime and keep it out of shared collections. The five operations cover ingestion only. Use the run ID returned by the start request for results, completion and summary.

The server also checks constraints that JSON Schema cannot fully express. Keep shard indices between 1 and the shard total, use HTTP(S) CI links, avoid NUL and unpaired surrogates, and send repository-relative paths of at most 2,500 UTF-8 bytes after normalization.

To regenerate from the registered Fastify routes and Zod schemas, run these commands at the repository root with Node 24.2 or newer in the Node 24 series. After dependency setup, generation runs offline without a database server or API key.

```sh
npm ci
npm run build -w @testpulse/db
npm run docs:ingestion -w @testpulse/api
```

The [integration test](../../apps/api/test/ingest/openapi.int.test.ts) compares the committed document with the generator, checks routes against the full application and exercises the examples.

## Common

- **Base:** `https://<api-host>/api/v1/ingest`
- **Auth:** `Authorization: Bearer tp_live_<key>` (project-scoped). The key determines the project.
- **Content type:** `application/json`; gzip request bodies are accepted (`Content-Encoding: gzip`).
- **Envelope:** `{ "success": true, "data": … }` or `{ "success": false, "error": { "code", "message", "details?" } }`.
- **Idempotency:** each project has one run per `externalRunId`. Each run applies a given `batchId` once and stores one result per test case.
- **Timeouts:** a run with no start, result or completion call for 30 minutes is set to `TIMED_OUT` with the counts it has, finished at its last activity, and `run:completed` is sent to viewers. Later calls for it get `409 RUN_COMPLETED`. A timed-out run is not a failure: it sends no `run.failed` event and is not used for flaky analysis.
- **Rate limits:** per key and per project (values set in P04-S06), returned as `429 RATE_LIMITED` with a `Retry-After` header.

## 1. Start run

`POST /api/v1/ingest/runs`

```ts
StartRunBody = {
  externalRunId: string(1..200)        // shared by all shards (ADR-007)
  branch: string(1..255)
  commitSha: string(7..64)             // hex
  ciProvider: "github" | "gitlab" | "jenkins" | "circleci" | "other" | "local"
  ciJobUrl?: url(..2048)
  environment?: string(..100)          // e.g. "staging", "chromium-nightly"
  shardIndex: int >= 1                 // 1-based
  shardTotal: int >= 1, >= shardIndex  // must match the first shard's value
  expectedTestCount?: int >= 0         // this shard's planned tests (progress bar)
  runner: { name: "playwright" | "vitest" | "other", version?: string(..50) }
  reporterVersion: string(..50)
  startedAt: ISO-8601 datetime
}
StartRunResponse = { runId: string, runNumber: int, created: boolean, dashboardUrl: url }
```

Shard indexes, shard totals, and expected test counts use signed 32-bit integers. The summed expected test count must fit that range. `ciJobUrl` accepts HTTP and HTTPS.

The first accepted report for each shard supplies its estimate. `dashboardUrl` uses the organization and project slugs and the run number. See [ADR-009](../architecture/adr-009-atomic-run-start.md) for allocation and quota behavior.

| Case | Status |
| :--- | :--- |
| New `externalRunId` | `201`, `created: true`, emits `run:started` |
| Existing `externalRunId` (another shard or a retry) | `200`, `created: false`; `expectedTestCount` is summed across distinct shards |
| `shardTotal` differs from the existing run's | `409 SHARD_MISMATCH` |
| Monthly run quota exhausted (new run only) | `429 QUOTA_EXCEEDED` (`details.resetsAt`) |
| Run already completed or timed out with this `externalRunId` | `409 RUN_COMPLETED` |

The start route accepts up to 1 MiB of JSON before or after gzip decompression. Invalid payloads return `400 VALIDATION_ERROR`, and bodies above the limit return `413 PAYLOAD_TOO_LARGE`.

## 2. Send results

`POST /api/v1/ingest/runs/:runId/results` — max 1,000 results and 5,000,000 bytes per request before or after gzip decompression.

```ts
ResultsBatchBody = {
  batchId: uuid                         // unique per run; reuse the same ID when retrying
  shardIndex: int >= 1
  results: Array<(1..1000) {
    filePath: string(1..1024)           // POSIX, relative to repo root
    titlePath: string(1..1024)[] (1..20)
    runnerProject?: string(..100)
    status: "passed" | "failed" | "skipped" | "flaky"   // flaky = failed then passed on retry
    retryCount: int >= 0 (..20)
    durationMs: int >= 0
    errorMessage?: string(..4096)
    stackTrace?: string(..32768)
    tags?: string(..100)[] (..20)
    startedAt?: ISO-8601 datetime
  }>
}
ResultsBatchResponse = { accepted: int, counters: RunCounters }
RunCounters = { total, passed, failed, skipped, flaky, quarantinedFailed: int }
```

- Server side: compute the fingerprint (normalizing defensively), upsert suite and case, upsert the result, update counters and `lastActivityAt` in **one transaction**, then (after commit) emit `run:progress`.
- A result from a new batch replaces the previous result for the same test in this run. Counters are recomputed from stored results.
- Retrying an accepted batch on a running run returns its original accepted count and the run's current counters. The retry leaves stored results and run activity unchanged and emits no progress event.
- The API normalizes Windows separators and leading `./`. Result paths must resolve within the repository and fit within 2,500 UTF-8 bytes after normalization. The shard index must be within the run's configured shard total.
- Item errors use the zero-based index and JSON pointer, such as `/results/1/durationMs`.

| Case | Status |
| :--- | :--- |
| Valid batch | `200` |
| Any invalid item | `400 VALIDATION_ERROR`, `details.items: [{ index, path, message }]`; nothing stored |
| More than 1,000 items | `400 VALIDATION_ERROR` |
| Body over 5 MB | `413 PAYLOAD_TOO_LARGE` |
| Unknown run, or a run of another project | `404 RUN_NOT_FOUND` |
| Run completed, timed out, or cancelled | `409 RUN_COMPLETED` |

## 3. Complete shard

`POST /api/v1/ingest/runs/:runId/complete`

```ts
CompleteRunBody = { shardIndex: int >= 1, outcome: "passed" | "failed" | "interrupted", finishedAt: ISO-8601 datetime }
CompleteRunResponse = { runStatus: "RUNNING" | "PASSED" | "FAILED" | "CANCELLED", shardsCompleted: int, shardTotal: int }
```

- Repeating a shard completion returns HTTP `200` with the original completion response, even after later shards finish. The first accepted outcome and finish time are retained.
- The owning key must report a positive shard index within the run's configured shard total. Unknown or foreign runs return `404`. A final run rejects new completions with `409`.
- When all shards are complete:
  - Status is `CANCELLED` if any shard reported `interrupted`.
  - Otherwise `FAILED` if `failed > 0` (quarantined failures included; PRD §6).
  - Otherwise `PASSED`.
  - The run's timestamp is the latest reported shard finish time. After commit, TestPulse emits `run:completed`, enqueues `flaky-analysis`, and enqueues `run.failed` or `run.recovered` when applicable. A passing run recovers if the preceding completed run by run number on the same branch failed. A pending dispatch survives an enqueue error and is retried by the worker. For passed or failed runs, a separate pending analysis marker survives Redis job loss and clears only when scoring finishes.

## 4. Quarantined tests (reporter quarantine mode)

`GET /api/v1/ingest/quarantined-tests` → `{ identifiers: string[], generatedAt }`. The success body is unwrapped for this endpoint; failures use the common error envelope. It returns unique, sorted fingerprints with a currently open (ACTIVE/INVESTIGATING) record in the key's project. An empty project returns an empty list. No query parameters are accepted. The response is private and not stored by HTTP caches; reporter clients can keep their per-run snapshot in memory.

## 5. Run summary (CI-side GitHub reporting)

`GET /api/v1/ingest/runs/:runId/summary`

```ts
RunSummary = {
  runId, runNumber, status, counters: RunCounters, durationMs?,
  newFailures: Array<{ title, filePath, testCaseUrl }> (..50),
  quarantinedFailures: Array<{ title, filePath, testCaseUrl }> (..50),
  flaky: Array<{ title, filePath, testCaseUrl }> (..50),
  dashboardUrl
}
```

- The body uses the common success envelope and is private (`cache-control: private, no-store`). It reads the run as stored, so it works while the run is still `RUNNING`; `durationMs` appears once the run is final.
- `:runId` is the run ID returned by `POST /ingest/runs`. A run outside the key's project returns `404 RUN_NOT_FOUND`.
- `newFailures` lists failed results from cases that are not quarantined and whose latest result in an earlier run was not a failure. A case seen for the first time counts as new.
- `quarantinedFailures` lists failed results from currently quarantined cases. `flaky` lists results that passed on retry.
- Each list is sorted by title and holds at most 50 entries. `counters` carries the full totals, so a client can say how many were left out.

## 6. Error codes

| Code | HTTP | Meaning | Reporter behavior |
| :--- | :--- | :--- | :--- |
| `INVALID_API_KEY` | 401 | Missing, unknown, revoked, or expired key | Warn once and disable for the rest of the run |
| `VALIDATION_ERROR` | 400 | Schema violation | Warn with a hint to upgrade the reporter; drop that batch |
| `PAYLOAD_TOO_LARGE` | 413 | Body over 5 MB | Split the batch and retry |
| `RUN_NOT_FOUND` | 404 | Wrong run or project | Warn; disable for the rest of the run |
| `RUN_COMPLETED` | 409 | Run already final | Warn; stop sending |
| `SHARD_MISMATCH` | 409 | Inconsistent `shardTotal` | Warn; disable |
| `QUOTA_EXCEEDED` | 429 | Monthly run quota exhausted | Warn once ("results not recorded until …"); disable |
| `RATE_LIMITED` | 429 | Too many requests | Back off (`Retry-After`), keep buffering |
| `INTERNAL` / 5xx / network / timeout | 5xx | Server or transport problem | Retry with exponential backoff and jitter; the first request waits up to 60 s (free-tier cold start) |

**Invariant:** none of these change the test runner's exit code (FR-REP-06). The only exception is opt-in quarantine mode, which can turn a failure-only-from-quarantined-tests outcome into a pass (PRD §6).

## 7. Example: minimal flow (curl)

```bash
curl -sS -X POST "$API/api/v1/ingest/runs" -H "Authorization: Bearer $TESTPULSE_API_KEY" -H "Content-Type: application/json" -d '{"externalRunId":"local:demo-1","branch":"main","commitSha":"a1b2c3d","ciProvider":"local","shardIndex":1,"shardTotal":1,"runner":{"name":"other"},"reporterVersion":"curl","startedAt":"2026-10-02T10:00:00Z"}'
```

```bash
curl -sS -X POST "$API/api/v1/ingest/runs/$RUN_ID/results" -H "Authorization: Bearer $TESTPULSE_API_KEY" -H "Content-Type: application/json" -d '{"batchId":"6f1c2d0e-7a51-4e7e-9a0f-0c3b8f6a1d22","shardIndex":1,"results":[{"filePath":"tests/home.spec.ts","titlePath":["home","renders hero"],"status":"passed","retryCount":0,"durationMs":412}]}'
```

```bash
curl -sS -X POST "$API/api/v1/ingest/runs/$RUN_ID/complete" -H "Authorization: Bearer $TESTPULSE_API_KEY" -H "Content-Type: application/json" -d '{"shardIndex":1,"outcome":"passed","finishedAt":"2026-10-02T10:01:00Z"}'
```
