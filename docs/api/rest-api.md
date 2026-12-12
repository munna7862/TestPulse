# REST API Conventions & Route Map (v1)

> **Sprint:** P01-S03 (design); every API sprint keeps it current. The minimum role for each route is defined here and in [`docs/security/rbac-matrix.md`](../security/rbac-matrix.md). Ingestion routes are in [`ingestion.md`](ingestion.md). Generated OpenAPI (P11-S03) is the source for the public reference.

## 1. Conventions

| Topic | Rule |
| :--- | :--- |
| Base path | `/api/v1`. The browser reaches it on the web origin (free-profile rewrite) or on `api.<domain>` (paid profile) |
| Auth | Session cookies (`tp_access`, `tp_refresh`), `HttpOnly; Secure; SameSite=Lax`. Cookie-authenticated mutations require a matching `Origin` (CSRF) |
| Tenancy | Resource routes are nested under `/orgs/:orgId` or `/projects/:projectId`. One preHandler resolves `tenantContext`. Cross-tenant → **404**; insufficient role → **403** |
| IDs | Opaque string IDs (cuid2/uuidv7, chosen in P02-S03). Slugs are only used by the web app to resolve IDs |
| Validation | Zod schemas from `@testpulse/shared` via `fastify-type-provider-zod` for params, query, body, **and** responses |
| Envelope | `{ success: true, data, meta? }` / `{ success: false, error: { code, message, details? } }` |
| Pagination | Cursor-based: `?limit=1..100&cursor=<opaque>`; response `meta: { cursor: string \| null, limit }`; stable ordering with an `id` tiebreaker |
| Filtering | Query params named after fields (`status`, `branch`, `from`, `to`, `q`). Use comma-separated values for filters documented to accept multiple values |
| Timestamps | ISO-8601 UTC strings |
| Errors | `VALIDATION_ERROR` 400 · `INVALID_TOKEN` 400 · `INVITATION_EXPIRED` 400 · `INVITATION_REVOKED` 400 · `UNAUTHENTICATED` 401 · `FORBIDDEN` 403 · `EMAIL_NOT_VERIFIED` 403 · `PLAN_LIMIT_REACHED` 403 · `NOT_FOUND` 404 · `CONFLICT` 409 · `RATE_LIMITED` 429 · `QUOTA_EXCEEDED` 429 · `INTERNAL` 500 |
| Request ID | Every response carries `x-request-id`; errors include it so users can quote it |
| Request limits | Authenticated REST uses a 600/min per-user budget, with logout and logout-all available for session revocation. An exhausted budget returns `429 RATE_LIMITED` with `Retry-After`. OAuth shares a 30/min per-IP budget across start and callback and returns `503 SERVICE_UNAVAILABLE` if Redis cannot check it |
| Versioning | Breaking changes → `/api/v2`. Additive changes are allowed in v1 |

## 2. Route map

Roles: **A** = any authenticated user · **V** Viewer+ · **M** Member+ · **Ad** Admin+ · **O** Owner · **K** API key (ingest only). "Sprint" is where each route is implemented.

### Auth & account (no tenant)

| Method & path | Role | Purpose | Sprint |
| :--- | :--- | :--- | :--- |
| `POST /auth/register` | public | Register (generic response) | P03-S01 |
| `POST /auth/verify-email` | public | Verify an email token | P03-S01 |
| `POST /auth/resend-verification` | public | Resend verification (generic) | P03-S01 |
| `POST /auth/login` | public | Log in → cookies | P03-S01 |
| `POST /auth/refresh` | refresh cookie | Rotate tokens | P03-S01 |
| `POST /auth/logout` · `POST /auth/logout-all` | A | End the session(s) | P03-S01 |
| `POST /auth/password/forgot` · `POST /auth/password/reset` | public | Password reset | P03-S01 |
| `GET /auth/oauth/:provider/start?returnTo=` · `GET /auth/oauth/:provider/callback` | public (30/min/IP) | OAuth (google, github). Browser redirects, not JSON: `/start` sets a signed `tp_oauth` cookie (state + PKCE verifier, 10 min) and 302s to the provider; `/callback` validates it, issues the session cookies and 302s to `WEB_ORIGIN` + an allow-listed path, or to `WEB_ORIGIN/oauth/error?code=&provider=` (`ACCESS_DENIED`, `INVALID_STATE`, `PROVIDER_ERROR`, `PROVIDER_NOT_CONFIGURED`, `EMAIL_UNVERIFIED`, `EMAIL_CONFLICT`, `ACCOUNT_ALREADY_LINKED`, `ACCOUNT_DISABLED`). Unknown `:provider` → 404. See [oauth-setup](../ops/oauth-setup.md) | P03-S02 |
| `GET /auth/me` | A | Current user, memberships, preferences | P03-S01 |
| `PATCH /me` | A | Profile, theme preference | P03-S01, P09-S02 |
| `GET /me/sessions` · `DELETE /me/sessions/:sessionId` | A | Manage sessions | P03-S01 |
| `GET /me/oauth-accounts` · `POST /me/oauth-accounts/:provider/link` · `DELETE /me/oauth-accounts/:id` | A | Linked accounts. List → `{ accounts: [{ id, provider, createdAt }], hasPassword }` (no provider account ids). Link requires a verified email (`403 EMAIL_NOT_VERIFIED`) and returns `{ authorizationUrl }` for the browser to navigate to; unconfigured provider → `503`. Unlink: another user's id → `404`; removing the last sign-in method → `409 CONFLICT` | P03-S02 |
| `POST /realtime/ticket` | A | Single-use socket ticket (60 s); unwrapped success body `{ ticket, expiresAt }` | P05-S01 |
| `GET /notifications` · `POST /notifications/read` · `POST /notifications/read-all` | A (own only) | Notification center. List: newest first, `?orgId=&unread=true&limit=1..100&cursor=`, `meta.unreadCount` counts unread in the same org filter. Only the caller's rows in live orgs they still belong to. `read` takes `{ ids }` (1–100) and `read-all` an optional `{ orgId }`; both return `{ updated }` and silently skip ids that are not the caller's | P07-S01 |
| `GET /unsubscribe?token=` · `POST /unsubscribe?token=` | public (signed token, per-IP limit) | One-click email unsubscribe for a notification category (`quarantine`, `mentions`). GET only checks the link and returns `{ category, unsubscribed: false }`; POST records it (JSON or the RFC 8058 `List-Unsubscribe=One-Click` form body) and returns `unsubscribed: true`, also when repeated. A forged, altered or malformed token → `400` naming nothing; a valid token for a deleted account answers the same as any other. Security email cannot be unsubscribed | P07-S02 |

### Organizations

| Method & path | Role | Purpose | Sprint |
| :--- | :--- | :--- | :--- |
| `POST /orgs` | A (verified) | Create org (caller = Owner) | P03-S03 |
| `GET /orgs` | A | My orgs (`?slug=` resolves a slug) | P03-S03 |
| `GET /orgs/:orgId` | V | Org details | P03-S03 |
| `PATCH /orgs/:orgId` | Ad | Update org | P03-S03 |
| `DELETE /orgs/:orgId` | O | Soft-delete (S-001); async purge job (S-003) | P03-S03 |
| `POST /orgs/:orgId/transfer-ownership` | O | Transfer to an existing Admin | P03-S03 |
| `GET /orgs/:orgId/members` | V | List members | P03-S03 |
| `PATCH /orgs/:orgId/members/:userId` | Ad | Change role (not Owner) | P03-S04 |
| `DELETE /orgs/:orgId/members/:userId` | Ad (or self) | Remove member / leave | P03-S04 |
| `GET /orgs/:orgId/invitations` · `POST /orgs/:orgId/invitations` | Ad | List / invite | P03-S04 |
| `POST /orgs/:orgId/invitations/:id/resend` · `DELETE /orgs/:orgId/invitations/:id` | Ad | Resend / revoke | P03-S04 |
| `POST /invitations/accept` | A (verified, email must match) | Accept an invitation | P03-S04 |
| `GET /orgs/:orgId/usage` | V | Plan tier, retention, and used/limit for runs this UTC month, members (with active invitations) and live projects (S-135) | P04-S06 |
| `GET /orgs/:orgId/audit-events` | Ad | Audit log query endpoint (deferred post-Phase 03; `AuditEvent` recording lands in P03-S06) | Post-MVP |
| `GET /orgs/:orgId/projects` · `POST /orgs/:orgId/projects` | V / Ad | List / create project (`?slug=`) | P03-S03 |

Project behavior (S-002; schemas in `packages/shared/src/api/projects.ts`):

- `POST /orgs/:orgId/projects` takes `{ name, slug?, description? }` and creates the project with `defaultBranch "main"`, `slaDays 14`, `retentionDays 30`, `flakyWindow 10`, `flakyThreshold 3`, `trackedBranches ["main"]`. A slug used by another project in the org, including a soft-deleted one not yet purged, returns `409 CONFLICT`. Beyond the plan's project limit it returns `403 PLAN_LIMIT_REACHED` with `details: { limit, current }`; the check holds a lock on the org row, so concurrent creates cannot exceed it. Soft-deleted projects do not count.
- Project responses carry every setting plus `role`, the caller's org role.
- `PATCH /projects/:projectId` accepts any of `name`, `description` (string or null), `defaultBranch`, `slaDays` (7, 14, 30, 60) and `retentionDays` (1–365), plus the flaky detection fields below. Other keys, including `slug`, return 400. Effective retention is `min(retentionDays, plan maximum)`.
- Admins can use the same PATCH to set `flakyWindow` (integer 5–100), `flakyThreshold` (integer 2–5 and strictly less than the resulting window), and `trackedBranches` (up to 20 unique, case-sensitive literal branch names). An empty branch list uses the project’s current default branch. The next analysis reads the new settings; saving does not rescore existing cases by itself.
- Routes under `/projects/:projectId` resolve project → org → membership through the same guard as org routes (`PROJECT_ROUTE_POLICY`): outsiders, missing, malformed, soft-deleted projects and projects of soft-deleted orgs get the same `404` ("Project not found."). Writes re-check the caller's role and that the project and its org are still live (403 / 404).
- Names, slugs and `?slug=` reject control characters and descriptions reject NUL with `400 VALIDATION_ERROR`. A name with no usable slug characters gets the slug `project` (orgs: `org`).
- Org-scope routes must not carry `:projectId` (startup fails); project resources live under `/projects/:projectId` so the project is resolved against the caller's org. The project resolver's system-client read is ADR-006 amendment 1.

Organization behavior (S-001; schemas in `packages/shared/src/api/orgs.ts`):

- `POST /orgs` takes `{ name, slug? }`. Without `slug`, it is derived from `name` (lowercase letters, digits, single hyphens, at most 48 characters). A taken slug returns `409 CONFLICT`, including slugs of soft-deleted orgs.
- Org responses are `{ id, name, slug, planTier, role, createdAt }`, where `role` is the caller's role. `GET /orgs?slug=` returns at most one org, and only from the caller's memberships.
- `GET /orgs/:orgId/members` returns `{ userId, name, email, role, joinedAt }` per member and nothing else about users.
- `DELETE /orgs/:orgId` returns 204, soft-deletes, and enqueues `tenant.purge-org` (backed by a 15-minute `system.purge-sweep` catch-up job); every route under the org returns 404 from then on, and the slug is freed once purged.
- `POST /orgs/:orgId/transfer-ownership` takes `{ userId }` and returns the org with the caller's new role (`ADMIN`). The target must be an Admin of the org: a Member, Viewer or the caller returns 400, a non-member 404.
- `PATCH /orgs/:orgId/members/:userId` takes `{ role }` in `["ADMIN", "MEMBER", "VIEWER"]` (Admin+ only, non-Owner targets, never self) and returns `OrgMember`; downgrading a member enqueues `member.access_changed` (`reason: "role_changed"`) on `"domain-events"` after commit.
- `DELETE /orgs/:orgId/members/:userId` lets Admin+ remove any non-Owner member (`reason: "removed"`) or lets any non-Owner member leave (`reason: "left"`), returning `204`, failing Owner removal/self-leave with `403`, and enqueuing `member.access_changed` after commit.
- `POST /orgs/:orgId/invitations` (Admin+) stores a single-use 7-day invitation (`tokenHash` only; normalized lowercase `email`; `role` in `ADMIN | MEMBER | VIEWER`) under an `Organization` row lock against `membersPerOrg` (live members + active pending invites), sends mail, and enqueues `member.invited` after commit. `GET /orgs/:orgId/invitations` lists active pending invites without `tokenHash`; `POST …/resend` rotates the token; `DELETE …/:id` revokes (`204`).
- `POST /invitations/accept` (verified user, CSRF, rate-limited) validates the email match and atomically joins the org, returning `400 INVALID_TOKEN` / `INVITATION_EXPIRED` / `INVITATION_REVOKED`, `403 FORBIDDEN` / `EMAIL_NOT_VERIFIED`, or `409 CONFLICT` on reuse.
- Every route under `/orgs/:orgId` must be listed in `ORG_ROUTE_POLICY` (`apps/api/src/plugins/tenant-context.ts`) with its permission action (`@testpulse/shared` `PERMISSIONS`); an unlisted route, or an org route whose parameter is not named exactly `:orgId`, fails at startup. A route serving several methods enforces each method's own minimum role. The tenant check runs before body validation, so non-members get 404 whatever they send; a malformed org id also gets 404 without a query (ids longer than the router's 100-character parameter limit get 414 from Fastify before any check). Writes to the org row re-check the caller's role, so a role lost mid-request returns 403.

### Projects

| Method & path | Role | Purpose | Sprint |
| :--- | :--- | :--- | :--- |
| `GET /projects/:projectId` | V | Project + settings | P03-S03 |
| `PATCH /projects/:projectId` | Ad | Update name and settings (SLA, retention, flaky, branches) | P03-S03, P06 |
| `DELETE /projects/:projectId` | Ad | Soft-delete (S-002); async purge job (S-003); slug freed after purge | P03-S03 |
| `GET/POST /projects/:projectId/api-keys` · `DELETE …/api-keys/:keyId` | Ad | API keys | P03-S05 |
| `GET /projects/:projectId/runs` | V | Run list (filters) | P04-S04 |
| `GET /projects/:projectId/runs/:runId` | V | Run summary by ID or project-local run number | P04-S04 |
| `GET /projects/:projectId/runs/:runId/results` | V | Paginated results (no error text or stack traces) | P04-S04 |
| `GET /projects/:projectId/runs/:runId/results/:resultId` | V | Result detail with stack trace | P04-S04 |
| `GET /projects/:projectId/runs/:runId/compare` | V | Diff vs. previous run on the same branch | P05-S04 |
| `GET /projects/:projectId/test-cases` | V | List/search (`q`, `status`, `flakyState`, `quarantined`, `label`, `suite`) | P04-S03 |
| `GET /projects/:projectId/test-cases/:testCaseId` | V | Case metadata, applied flaky reasons, and latest failed result reference (no failure text) | P04-S04, P06-S01 |
| `GET /projects/:projectId/test-cases/:testCaseId/history` | V | Last N results (`limit` defaults to 20, max 100; optional exact `branch`; recording time then result ID, newest first) | P04-S04 |
| `PUT /projects/:projectId/test-cases/:testCaseId/labels` | M | Replace labels: `{ labels }`, up to 20, each trimmed to 1–50 characters with no control characters; repeats dropped | P06-S03 |
| `GET /projects/:projectId/labels` | V | Label autocomplete: labels in use (from the 500 most recently changed labeled cases), optional case-insensitive `q`, alphabetical, max 50 | P06-S03 |
| `GET /projects/:projectId/flaky-tests` | V | Paginated confirmed/suspected cases, highest score first | P06-S01 |
| `POST /projects/:projectId/test-cases/:testCaseId/quarantine` | M | Quarantine a test | P06-S02 |
| `GET /projects/:projectId/quarantines` | V | List (filters) | P06-S04 |
| `GET /projects/:projectId/quarantines/:quarantineId` | V | Detail + transitions | P06-S02 |
| `PATCH /projects/:projectId/quarantines/:quarantineId` | M | Transition / assign | P06-S02 |
| `POST /projects/:projectId/quarantines/bulk` | M | Bulk transition/assign (≤ 100; per-item results) | P06-S04 |
| `GET /projects/:projectId/quarantines/export.csv` | V | CSV export | P06-S04 |
| `GET /projects/:projectId/quarantines/metrics` | V | Open/escalated/overdue counts, MTTR (resolved only), dismissal mean, resolution and within-SLA rates; null when no data | P06-S05 |
| `GET/POST /projects/:projectId/test-cases/:testCaseId/annotations` | V / M | Comments | P06-S03 |
| `PATCH/DELETE …/annotations/:annotationId` | author (M) / Ad | Edit/delete | P06-S03 |
| `GET/PUT /projects/:projectId/notification-preferences` | V | The caller's own channels (`IN_APP`, `EMAIL`) for each notification type in the project. GET lists every type in a fixed order with `isDefault`; PUT sets only the listed types (each once, channels each once, `[]` = off) and returns the full set. Replaces the planned `/me/notification-preferences`: preferences are per project, so they sit under the project-scoped tenant routes | P07-S03 |
| `GET/PUT /projects/:projectId/notification-defaults` | V / Ad | The project's default channels per notification type, same shape as `notification-preferences` (`isDefault` = built-in). Members without their own choice follow them; PUT sets only the listed types | P07-S03 |
| `GET/POST /projects/:projectId/webhooks` · `PATCH/DELETE …/webhooks/:id` | Ad | Webhooks: `url` (HTTPS, a public domain name, no credentials, no IP literal or local name such as `.internal`), `events` (distinct `run.failed`, `run.recovered`, `test.flaky_detected`, `quarantine.created`, `quarantine.closed`, `quarantine.sla_warning`, `quarantine.sla_escalated`, `quarantine.overdue`) and `active`. POST returns the signing secret (`whsec_…`) once with `cache-control: no-store`; reads never include it. At most 10 per project (409). 503 when the server has no `WEBHOOK_SECRET_ENCRYPTION_KEY` | P07-S05 |
| `POST …/webhooks/:id/rotate-secret` · `POST …/webhooks/:id/test` | Ad | Secret rotation (returns the new secret once; the old one stops at once) / test event: 202 `{ deliveryId, eventId }`, queues a signed `webhook.test` delivery; 409 when the webhook is turned off, 503 without the encryption key. Signing and headers: [webhooks](../integrations/webhooks.md) | P07-S05 |
| `GET …/webhooks/:id/deliveries` · `POST …/deliveries/:deliveryId/redeliver` | Ad | Delivery log, newest first (`limit` 1 to 100, default 50; `cursor`), 30 days kept / redeliver a finished delivery with the same event ID and body: 202, 409 while it is still pending or when the webhook is off | P07-S05 |
| `GET /projects/:projectId/analytics/daily?from=&to=&branch=` | V | One point per UTC day from `from` to `to` (inclusive, at most 366 days; `branch` defaults to `*`, all branches): run counts and run pass rate, result counts and test pass rate (skipped left out, flaky not a clean pass), average and p95 run duration. Read from pre-computed daily rows; days without a row report zeros and null rates | P08-S01 |
| `GET /projects/:projectId/analytics/leaderboards?from=&to=&limit=` | V | Top failing (failure count), slowest (result-weighted average duration) and flakiest (flaky count, then flaky score) test cases over an inclusive UTC day window (at most 366 days), `limit` 1 to 50 per board (default 10). Ties break by title, then id. Each entry has its rank, counts, failure rate, average duration and the last day with a failure and with a flaky result. Read from pre-computed test case daily rows | P08-S03 |
| `GET /projects/:projectId/analytics/mttr?from=&to=` | V | Quarantine time to resolution for records closed in an inclusive UTC day window (at most 366 days): totals and one entry per ISO week (Monday, UTC) with resolved count, mean and median resolution time in ms (RESOLVED only) and dismissed count; weeks without closings report zeros and nulls | P08-S04 |
| `GET /projects/:projectId/analytics/branches?from=&to=&base=&compare=` | V | Two named branches (not `*`, different) over the same window: days with runs, run and result counts, run and test pass rates, run-weighted average duration, and `difference` (compare minus base; null when either side has nothing to measure). Read from pre-computed daily rows | P08-S04 |
| `GET /projects/:projectId/analytics/export?format=csv\|json&view=daily\|test-cases&from=&to=&branch=` | V | Streamed download (`Content-Disposition: attachment`, `no-store`) of the pre-computed daily rows (`daily`, for `branch`, default `*`) or one row per test case per day (`test-cases`) over an inclusive UTC window (at most 366 days). CSV cells that could start a spreadsheet formula are prefixed with `'`. JSON is `{ success, data: { view, from, to, rows } }`. Over 100,000 rows → 413 `PAYLOAD_TOO_LARGE` asking for a shorter range | P08-S04 |

**Bulk quarantine changes.** The endpoint accepts `{ quarantineIds, action }` with 1–100 distinct quarantine UUIDs (case-insensitive);
`action` is the same assignment or transition body used by the single-record PATCH. A valid request returns HTTP 200
with `{ success: true, data }`; results follow request order, with canonical lower-case IDs. Success items are
`{ id, ok: true, status, assigneeId, changed }`, including successful no-ops. Other items are
`{ id, ok: false, error: { code, message } }`. The same project, permission and state rules apply to each
independent transaction. Missing and out-of-project records both return item code `NOT_FOUND`; known rejections
return `FORBIDDEN`, `VALIDATION_ERROR` or `CONFLICT`. If an item returns `OUTCOME_UNKNOWN`, read its current state
before retrying. A malformed batch or inaccessible project is rejected before processing any items. Clients
must inspect the item results, not infer that all changes succeeded from HTTP 200.

**Test case search.** `q` is a case-insensitive literal title substring. `status` matches the latest result status;
`label` is an exact label and `suite` is the exact suite UUID. `quarantined` accepts `true` or `false`. Filters combine
with AND. `q` and `label` are trimmed and bounded to 200 characters. Pages are ordered by ascending immutable
case ID; pass the returned `meta.cursor` with the same filters to continue. `limit` defaults to 25 and caps at 100.

**Quarantine list.** Viewers and higher roles can list records in the selected project, newest first by creation time
then record ID. Use exact `status` and `assigneeId` (a UUID or `unassigned`), and optional `escalated` and `overdue`
(`true` or `false`) for the presence of the corresponding SLA markers, not elapsed wall-clock time. Filters combine
with AND. The default `limit` is 25 and the maximum is 100. Pass `meta.cursor` unchanged with the same filters;
a cursor that no longer matches or is outside the project returns 404. List rows have case identity/title, status,
assignee ID and SLA timestamps, but no reasons, close notes, user profiles or transition history.

**Quarantine CSV export.** Viewers and higher roles can download `quarantines.csv` from the selected project.
With no filters it includes both open and closed records. The list's `status`, `assigneeId`, `escalated` and
`overdue` filters apply, but `cursor` and `limit` are not accepted. Records are ordered by creation time then
record ID (newest first). The CSV includes the test title and IDs, status, reason, assignee and creator IDs,
SLA and lifecycle timestamps, and closing note, not member profiles or audit transitions. Dates use UTC.
Responses are private, non-cached UTF-8 attachments; all cells are quoted and cells that could be parsed as
formulas are prefixed with an apostrophe. Zero matches return the header. If more than 2,000 rows match,
the request returns `413 PAYLOAD_TOO_LARGE`; narrow the filters instead of relying on a partial export.

**Open a quarantine.** The Member+ POST accepts `{ reason, assigneeId? }`. The reason is trimmed and 1–1,000 characters;
an assignee must be an active Member or higher in the workspace. Success returns `201` with the ACTIVE record and SLA due
date. A duplicate open quarantine returns `409`; a case outside the selected project returns `404`. The case flag and
opening audit are committed with the record. A realtime outage does not change the success response.

**List test-case annotations.** Viewers and higher roles can read non-deleted comments on a case in the selected
project. Rows are ordered by creation time then ID, newest first. `limit` defaults to 20 (maximum 100); pass
`meta.cursor` unchanged for the next page. A nonexistent, deleted, or unrelated cursor returns 404. Each row
contains the case/project IDs, annotation ID, unrendered comment text, created/edited timestamps, an active
workspace member’s display name (otherwise null), and whether the requester authored it. No author IDs, emails,
or mention target IDs are returned.

**Create a test-case annotation.** Members and higher roles may POST `{ body }` to the same path.
The text is trimmed, must be nonblank, and is limited to 5,000 characters without NUL. No author or scope
can be supplied in the body. The response is `201` with the new feed item, and it is not cached.
The comment is saved before the project’s `annotation:created` event is sent; delivery failure does not undo the comment.

**Edit or remove an annotation.** On the same path with `/:annotationId`, authors with a Member or higher
role can PATCH `{ body }` (same text rules as create) or DELETE. Admins and Owners can remove another
author’s comment, but cannot edit it. PATCH returns the revised feed item (`200`); DELETE marks the
row deleted and returns `204`. Removed comments no longer appear in the feed. A missing, unrelated,
or removed note returns `404`; a concurrent write can return `409` (refresh before retrying).

**Select mention recipients.** POST and PATCH accept an optional `mentionUserIds` list of up to 20 distinct
user IDs selected from the workspace. The server ignores unknown, removed, and out-of-workspace candidates, and the person writing the comment,
without identifying them in the response. Literal text alone does not address a recipient. On PATCH, omit
the list to keep the existing selection or pass an empty list to clear it. The annotation and its pending
mention events commit together; queue delivery is separate.

**Flaky test ranking.** Only `FLAKY` and `SUSPECTED` cases in the selected project are listed,
ordered by score descending and case ID ascending. `limit` defaults to 25 and caps at 100.
Pass the returned `meta.cursor` unchanged to continue. Scores can change between pages;
restart at the first page for the current ranking.

The project run list requires a Viewer session. `status` and `branch` are exact filters. `from` and `to` are inclusive ISO 8601 timestamps for run creation with up to three fractional second digits. Combine filters in the same request. Pagination defaults to 25 items and accepts up to 100. Pass `meta.cursor` unchanged with the same filters to continue in descending creation time and ID order. `meta.cursor` is `null` when no more items match. Items include run identity, status, timestamps, shard counts, and counters.

Case detail includes `flakyReasons` from the last completed assessment. `null` means no evidence was recorded yet; an empty array means the analyzer recorded no reasons. Evidence contains bounded counts and tracked branch names only. Changing project settings does not overwrite the previous assessment, and reasons-only changes do not create a state-change event.

The run summary and result routes accept an opaque run ID or a positive project-local run number in `:runId`. ID lookup takes precedence if both match. When following a dashboard run number, use `GET /projects/:projectId/runs/:runId?runNumber=N` to select by number explicitly, then use the returned ID for result routes. The result list returns failed results first, with descending creation time and ID within each group. It accepts an exact `status` filter and the same pagination envelope as the run list. Refresh from the first page to see changed results in their new positions during ingestion. The result endpoints return the case’s current `flakyState` separately from the specific execution’s `status`. Fetch a single result for its error message and stack trace. Runs and results must belong to the selected project and run, respectively, to be visible to the caller.

API key behavior (S-008a; schemas in `packages/shared/src/api/api-keys.ts`):

- `POST /projects/:projectId/api-keys` (Admin+) takes `{ name, expiresAt? }` (optional future ISO datetime), verifies live org/project state and write-time `apiKey.manage` role, generates `tp_live_` + 32 random bytes in base62, stores only the 8-char `prefix` and `keyHash = sha256(plaintextKey)`, and returns `201` with `plaintextKey` shown once (`CreatedApiKeySchema`).
- `GET /projects/:projectId/api-keys` (Admin+) lists key metadata and computed `status` (`ACTIVE`, `EXPIRED`, `REVOKED`) newest first without ever returning `keyHash` or `plaintextKey`.
- `DELETE /projects/:projectId/api-keys/:keyId` (Admin+) immediately sets `revokedAt` (`204`; missing/cross-project/already-revoked/malformed → `404`).
- Ingestion routes (`/ingest/*`) ignore session cookies and authenticate exclusively via `Authorization: Bearer tp_live_<...>` (`createApiKeyAuthHook`), resolving `{ orgId, projectId, apiKeyId }`, returning `401 INVALID_API_KEY` on missing/unknown/revoked/expired/soft-deleted tenant keys, throttling `lastUsedAt` writes to at most once per minute per key, and applying fail-open per-key and per-project rate limits (`429 RATE_LIMITED` + `Retry-After`). All non-ingest routes return `401 UNAUTHENTICATED` when given an API key.

The test-case detail includes a `quarantine` reference containing only `id` and `status`. It points to the open
quarantine, or the latest closed record ordered by creation time then ID; it is null if the case has no records.
This does not change the project-wide test list.

#### Read quarantine detail

`GET /projects/:projectId/quarantines/:quarantineId` is available to project Viewers and above, including for closed
records. The response includes the record, nullable SLA markers, and `data.transitions` with actor ID, from/to states,
timestamp, and note. It does not include actor email or profile details.

The transition page defaults to 20 rows (maximum 100) and sorts by timestamp, then ID, newest first. Pass
`meta.cursor` as `cursor` for the next page; null means no more rows. A missing record or a cursor that does not belong
to the requested record returns 404. Malformed queries return 400.

#### Update a quarantine

`PATCH /projects/:projectId/quarantines/:quarantineId` requires a Member or higher in the owning organization.

- Assign with `{ "assigneeId": "<user UUID>" }` or clear the assignment with `{ "assigneeId": null }`.
  An eligible assignee is an active Member, Admin, or Owner in the same organization. Assigning while ACTIVE starts investigation.
- Change state with `{ "status": "INVESTIGATING" }` or use `RESOLVED` / `DISMISSED` with a nonblank `note` (up to 1000
  characters after trimming). A state change can also supply `assigneeId`. Unknown fields are rejected.
- Returns 200 with the record, including nullable `assigneeId`, `closedAt`, and `closingNote`. Invalid input is 400;
  inaccessible projects or records are 404; Viewers receive 403; illegal transitions such as reopening are 409.
- A committed change triggers a lean project event. A repeated assignment that changes nothing does not publish.
  Event delivery failure does not undo a committed change.

### Ingestion (API key)

See [`ingestion.md`](ingestion.md): `POST /ingest/runs`, `POST /ingest/runs/:runId/results`, `POST /ingest/runs/:runId/complete`, `GET /ingest/quarantined-tests`, `GET /ingest/runs/:runId/summary`. Role **K** only; session cookies are ignored on these routes.

### Operational

| Method & path | Role | Purpose |
| :--- | :--- | :--- |
| `GET /health` | public | Liveness + DB/Redis status (no secrets, no version details beyond the commit short SHA) |
| `GET /docs` (OpenAPI UI) | public in staging; restricted in production | API reference (P11-S03 hosts the public version) |
