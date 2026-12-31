# Test Scenario Catalog (Master)

> **Status:** Refined in P01-S05 (2026-10) against the PRD, API contracts, and security model. Every sprint extends it.
> **Purpose:** The single list of behaviors TestPulse must keep proving. Each scenario has a permanent `SC-*` ID that links to features (`FR-*`, see [feature catalog](../product/feature-catalog.md)), sprint test catalogs, and automated tests (master plan D-15).

## How to use this file

- **Sprint catalogs** (`docs/testing/test_cases_catalog_PXX_SYY.md`) reference these IDs and add sprint-specific detail such as data, edge values, and fixtures. A new scenario discovered in a sprint is added **here** first, with the next free number in its area.
- **Automated tests** put the ID in the test title: `it("[SC-ING-005] retried batch is idempotent", ...)`. The CI traceability check (P02-S05) fails if a scenario marked automated has no matching test.
- **"Automated by"** is filled in when the test exists, using the test file path (e.g. `apps/api/test/ingest/results.int.test.ts`). `—` means not yet automated.
- **Levels:** `U` unit · `I` integration (real PostgreSQL) · `C` contract (real Redis) · `CT` component (RTL + MSW) · `E` end-to-end (Playwright) · `P` performance (k6/bench) · `M` manual/review.
- IDs are never reused. Obsolete scenarios are struck through with a reason, not deleted.

---

## AUTH — Authentication & sessions

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-AUTH-001 | A new email registers with a valid password | 202 with a generic message; user is created unverified; a verification email is captured by the test mail transport | I | FR-AUTH-01 | apps/api/test/auth/register-verify.int.test.ts |
| SC-AUTH-002 | An already-registered email registers again | Same generic response and status as SC-AUTH-001 (no enumeration); no second account is created | I | FR-AUTH-01 | apps/api/test/auth/register-verify.int.test.ts |
| SC-AUTH-003 | Registration with a password under 10 characters or a malformed email | 400 `VALIDATION_ERROR` with field details; nothing is persisted | I | FR-AUTH-01 | apps/api/test/auth/register-verify.int.test.ts |
| SC-AUTH-004 | A valid verification token is submitted | `emailVerifiedAt` is set; the token is marked used | I | FR-AUTH-02 | apps/api/test/auth/register-verify.int.test.ts |
| SC-AUTH-005 | An expired, used, or tampered verification token is submitted | 400; user state unchanged | I | FR-AUTH-02 | apps/api/test/auth/register-verify.int.test.ts |
| SC-AUTH-006 | Login with correct credentials | Access and refresh cookies are `HttpOnly; Secure; SameSite=Lax`, host-only; `/auth/me` returns the user; no token in the response body | I | FR-AUTH-03 | apps/api/test/auth/login-session.int.test.ts |
| SC-AUTH-007 | Login with a wrong password, or with an unknown email | 401 with an identical message for both cases | I | FR-AUTH-03 | apps/api/test/auth/login-session.int.test.ts |
| SC-AUTH-008 | Refresh with a valid refresh cookie | New access and refresh cookies; the previous refresh token no longer works | I | FR-AUTH-04 | apps/api/test/auth/login-session.int.test.ts |
| SC-AUTH-009 | An already-rotated refresh token is reused | 401; the entire token family is revoked (the newest token also stops working) | I | FR-AUTH-04 | apps/api/test/auth/login-session.int.test.ts |
| SC-AUTH-010 | Logout, then logout-all from another session | The current session is revoked; logout-all revokes every session for the user. Logout remains available at the REST limit | I | FR-AUTH-05 | apps/api/test/auth/login-session.int.test.ts, apps/api/test/security/s009b-resilience.int.test.ts |
| SC-AUTH-011 | Password reset requested for an unknown email | Same generic 202 as for a known email; no email is sent | I | FR-AUTH-06 | apps/api/test/auth/password-reset.int.test.ts |
| SC-AUTH-012 | Reset confirmed with a valid token; then the same token reused; then an expired token | Password changes and all sessions are revoked; reuse and expired tokens are rejected | I | FR-AUTH-06 | apps/api/test/auth/password-reset.int.test.ts |
| SC-AUTH-013 | First-time Google/GitHub sign-in with a provider-verified email (mocked provider) | User created with `emailVerifiedAt`; session cookies set; redirect URL contains no tokens | I | FR-AUTH-07 | apps/api/test/auth/oauth.int.test.ts |
| SC-AUTH-014 | OAuth callback with a mismatched `state` or missing PKCE verifier | Rejected; no session created | I | FR-AUTH-07 | apps/api/test/auth/oauth.int.test.ts, apps/api/test/auth/oauth-state.test.ts |
| SC-AUTH-015 | OAuth email matches an existing local account, and both emails are verified | Accounts are linked; the user is signed in | I | FR-AUTH-08 | apps/api/test/auth/oauth.int.test.ts |
| SC-AUTH-016 | OAuth email matches an existing account, but the local or provider email is unverified | Not linked; the user is told to sign in with the existing method and link from settings | I | FR-AUTH-08 | apps/api/test/auth/oauth.int.test.ts |
| SC-AUTH-017 | Repeated failed logins for one account from rotating IPs, and for one IP across accounts | 429 once either per-account or per-IP limit is exceeded, including behind the verified web proxy | I | FR-AUTH-09 | apps/api/test/auth/auth-hardening-h1b.acceptance.test.ts, apps/api/test/rate-limit.contract.test.ts, apps/api/test/security/web-api-security.acceptance.test.ts, apps/api/test/security/redis-policies.contract.test.ts, apps/web/src/app/api/[[...path]]/route.test.ts |
| SC-AUTH-018 | A cookie-authenticated POST arrives with a foreign `Origin` header | 403; no state change | I | FR-AUTH-10 | apps/api/test/auth/login-session.int.test.ts |
| SC-AUTH-019 | An unverified user tries to create an org, accept an invitation, or link an OAuth account | 403 with `EMAIL_NOT_VERIFIED` guidance; verify/resend/logout still work | I | FR-AUTH-02 | apps/api/test/auth/register-verify.int.test.ts, apps/api/test/auth/oauth.int.test.ts |
| SC-AUTH-020 | Web auth flow (sign up → verify email → login → access /runs → logout) | Authentication succeeds, cookies handled, and 0 axe-core accessibility violations | E | FR-AUTH-01, FR-AUTH-03 | apps/web/e2e/auth.spec.ts |
| SC-AUTH-021 | OAuth `returnTo` is hostile (`//evil`, `https://evil`, `/\evil`, encoded slashes) or outside the allow-list | The post-login redirect always stays on `WEB_ORIGIN` and falls back to `/runs`; allow-listed paths are honored | U, I | FR-AUTH-07 | packages/shared/src/api/oauth.test.ts, apps/api/test/auth/oauth.int.test.ts, apps/web/src/lib/invitation-accept.acceptance.test.ts, apps/web/e2e/invitation-accept.spec.ts |
| SC-AUTH-022 | The user denies consent, the provider's token/profile endpoint fails or hangs, or the provider is not configured | Friendly error page with an opaque code; no session; no provider text in the URL; unknown provider → 404 | I | FR-AUTH-07 | apps/api/test/auth/oauth.int.test.ts |
| SC-AUTH-023 | A signed-in, verified user links a provider from settings (also: provider account owned by another user; session changed mid-flow) | Linked to the initiating user; `ACCOUNT_ALREADY_LINKED` / `INVALID_STATE` refusals change nothing | I | FR-AUTH-08 | apps/api/test/auth/oauth.int.test.ts |
| SC-AUTH-024 | A user lists and unlinks linked accounts (also: last sign-in method; another user's account id) | Own accounts only, no provider ids; unlink works when another method remains; last method → 409; foreign id → 404 | I | FR-AUTH-08 | apps/api/test/auth/oauth.int.test.ts |
| SC-AUTH-025 | One IP exceeds the shared OAuth start/callback limit, or Redis is unavailable | 429 `RATE_LIMITED` with `Retry-After` on exhaustion, or 503 `SERVICE_UNAVAILABLE` during the outage | I | FR-AUTH-07 | apps/api/test/auth/oauth.int.test.ts, apps/api/test/security/web-api-security.acceptance.test.ts, apps/api/test/security/shared-rate-limits.contract.test.ts |
| SC-AUTH-026 | Web: social buttons on /login and /register, OAuth error page, linked accounts in profile settings (loading, empty, populated, error) | Buttons link to `/api/v1/auth/oauth/<provider>/start`; friendly messages for every code; mocked-provider journeys land on /runs or the error page; 0 axe violations in light and dark | E | FR-AUTH-07, FR-AUTH-08 | apps/web/e2e/oauth.spec.ts, apps/web/src/lib/oauth.test.ts |

## ORG — Organizations, projects, membership

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-ORG-001 | A verified user creates an organization | User is OWNER; `planTier = FREE` | I | FR-ORG-01 | apps/api/test/orgs/orgs.acceptance.test.ts |
| SC-ORG-002 | A user who belongs to two orgs lists organizations | Only their memberships are returned; switching changes the active org in the UI | I, E | FR-ORG-02 | apps/api/test/orgs/orgs.acceptance.test.ts, apps/web/src/lib/workspace.acceptance.test.ts, apps/web/e2e/workspace.spec.ts |
| SC-ORG-003 | An Admin updates the org name; a Member attempts the same | Admin succeeds; Member gets 403 | I | FR-ORG-03 | apps/api/test/orgs/orgs.acceptance.test.ts |
| SC-ORG-004 | The Owner deletes the org; an Admin attempts to delete | Owner: org becomes inaccessible immediately (404) and the purge job removes its data; Admin: 403 | I | FR-ORG-03 | apps/api/test/orgs/orgs.acceptance.test.ts, apps/api/test/purge/purge.acceptance.test.ts, apps/api/test/purge/s003-review.acceptance.test.ts, apps/api/test/queues.contract.test.ts |
| SC-ORG-005 | The Owner transfers ownership to an Admin | New Owner set; previous Owner becomes Admin; exactly one Owner exists | I | FR-ORG-04 | apps/api/test/orgs/orgs.acceptance.test.ts |
| SC-ORG-006 | Anyone tries to remove the Owner or change the Owner's role directly | Rejected (403/400); Owner unchanged | I | FR-ORG-04 | apps/api/test/orgs/orgs.acceptance.test.ts, apps/api/test/orgs/members.acceptance.test.ts |
| SC-ORG-007 | An Admin creates a project; a Member attempts the same | Admin: project with default settings (SLA 14, flaky window 10, threshold 3); Member: 403 | I, E | FR-ORG-05 | apps/api/test/projects/projects.acceptance.test.ts, apps/web/src/lib/project-settings.acceptance.test.ts, apps/web/e2e/project-settings.spec.ts |
| SC-ORG-008 | A project slug is reused within one org, and in a different org | Same org: 409; different org: allowed | I | FR-ORG-05 | apps/api/test/projects/projects.acceptance.test.ts |
| SC-ORG-009 | A user verifies their email without an invitation; another arrives via invitation | First user is guided to create an org and project; invited user lands in the inviting org | CT, E | FR-ORG-06 | apps/web/src/lib/workspace.acceptance.test.ts, apps/web/e2e/project-settings.spec.ts |
| SC-ORG-010 | An Admin invites an email address | Invitation stored with a hashed token; email sent; the pending invite counts toward the member limit | I | FR-ORG-07 | apps/api/test/invitations/invitations.acceptance.test.ts, apps/web/src/lib/members.acceptance.test.ts, apps/web/e2e/members-settings.spec.ts |
| SC-ORG-011 | The invitee (same verified email) accepts | Joins with the invited role; the token can't be reused | I | FR-ORG-07 | apps/api/test/invitations/invitations.acceptance.test.ts, apps/web/src/lib/invitation-accept.acceptance.test.ts, apps/web/e2e/invitation-accept.spec.ts |
| SC-ORG-012 | A different or unverified user tries to accept the invitation | 403; the invitation stays valid for the right user | I | FR-ORG-07 | apps/api/test/invitations/invitations.acceptance.test.ts, apps/web/src/lib/invitation-accept.acceptance.test.ts, apps/web/e2e/invitation-accept.spec.ts |
| SC-ORG-013 | An expired or revoked invitation is accepted, or the rate-limit store is unavailable | Rejected with the relevant error code. The unavailable store yields 503 | I | FR-ORG-07 | apps/api/test/invitations/invitations.acceptance.test.ts, apps/web/src/lib/invitation-accept.acceptance.test.ts, apps/web/src/lib/s007b-review.acceptance.test.ts, apps/web/e2e/invitation-accept.spec.ts, apps/api/test/security/s009b-resilience.int.test.ts, apps/api/test/security/redis-policies.contract.test.ts |
| SC-ORG-014 | An Admin changes a Member to Viewer; a Member tries to promote themself | Admin succeeds; self-promotion gets 403 | I | FR-ORG-08 | apps/api/test/orgs/members.acceptance.test.ts, apps/web/src/lib/members.acceptance.test.ts, apps/web/e2e/members-settings.spec.ts |
| SC-ORG-015 | An Admin removes a member | The member immediately gets 404 on org resources and is evicted from sockets (see SC-RT-006) | I | FR-ORG-08 | apps/api/test/orgs/members.acceptance.test.ts, apps/web/src/lib/members.acceptance.test.ts, apps/web/e2e/members-settings.spec.ts |
| SC-ORG-016 | The permission map is evaluated for every (role, action) pair in master plan §7 | Results match the matrix exactly | U | FR-ORG-09 | packages/shared/src/permissions.acceptance.test.ts, apps/web/src/lib/members.acceptance.test.ts |
| SC-ORG-017 | The shared plan limits are read and `checkLimit` is called below, at and above each limit | `PLAN_LIMITS` matches master plan §8 (`null` = unlimited); usage below the limit is allowed, at the limit blocked, unlimited quotas always allowed | U | FR-PLAN-01 | packages/shared/src/plans.acceptance.test.ts |
| SC-ORG-018 | An Admin's project update or delete passes the tenant check, then the project or its org is deleted (or the Admin is demoted) before the write | 404 once deleted, 403 once demoted; the row is unchanged | I | FR-ORG-05 | apps/api/test/projects/s002-review.acceptance.test.ts (deleted); apps/api/test/projects/projects.acceptance.test.ts (demoted, tagged SC-ORG-007) |

## KEY — API keys

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-KEY-001 | An Admin creates an API key | Response contains the `tp_live_…` plaintext once; the database holds only the hash and prefix | I | FR-KEY-01 | packages/shared/src/api/api-keys.test.ts, apps/api/test/api-keys/api-keys.acceptance.test.ts, apps/api/test/api-keys/s008a-review.acceptance.test.ts, apps/web/src/lib/api-keys.acceptance.test.ts, apps/web/src/lib/s008b-review.acceptance.test.ts, apps/web/e2e/api-keys-settings.spec.ts |
| SC-KEY-002 | A Member or Viewer tries to create a key | 403 | I | FR-KEY-01 | apps/api/test/api-keys/api-keys.acceptance.test.ts, apps/web/src/lib/api-keys.acceptance.test.ts, apps/web/e2e/api-keys-settings.spec.ts |
| SC-KEY-003 | Keys are listed | Name, prefix, creator, `lastUsedAt`, and status only; never the hash or plaintext | I | FR-KEY-02 | packages/shared/src/api/api-keys.test.ts, apps/api/test/api-keys/api-keys.acceptance.test.ts, apps/api/test/api-keys/s008a-review.acceptance.test.ts, apps/web/src/lib/api-keys.acceptance.test.ts, apps/web/src/lib/s008b-review.acceptance.test.ts, apps/web/e2e/api-keys-settings.spec.ts |
| SC-KEY-004 | A key is revoked, then used | The next ingest request gets 401 immediately (no cache delay) | I | FR-KEY-02 | apps/api/test/api-keys/api-keys.acceptance.test.ts, apps/api/test/api-keys/s008a-review.acceptance.test.ts, apps/web/src/lib/api-keys.acceptance.test.ts, apps/web/e2e/api-keys-settings.spec.ts |
| SC-KEY-005 | A valid key calls a non-ingest route (e.g. `GET /api/v1/orgs`) | 401 | I | FR-KEY-03 | apps/api/test/api-keys/api-keys.acceptance.test.ts |
| SC-KEY-006 | Project A's key is used against Project B's run ID | 404; runs started with A's key always belong to A | I | FR-KEY-03 | apps/api/test/api-keys/api-keys.acceptance.test.ts, apps/api/test/api-keys/s008a-review.acceptance.test.ts, apps/api/test/ingest/run-start.acceptance.test.ts, apps/api/test/ingest/run-start-review.int.test.ts |
| SC-KEY-007 | An API key or project exceeds its ingest rate limit | 429 `RATE_LIMITED` with `Retry-After`. Ingest requests continue during a rate-limit store outage | I | FR-KEY-04 | apps/api/test/api-keys/api-keys.acceptance.test.ts, apps/api/test/security/redis-policies.contract.test.ts |

## ING — Ingestion

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-ING-001 | A run is started with a new `externalRunId` | 201 with `runId` and `runNumber = previous + 1`; `run:started` published once, after commit | I | FR-ING-01 | apps/api/test/ingest/run-start.acceptance.test.ts |
| SC-ING-002 | Two start calls with the same `externalRunId` race | Exactly one run; both callers get the same `runId`; `runNumber` allocated once | I | FR-ING-01 | apps/api/test/ingest/run-start.acceptance.test.ts |
| SC-ING-003 | Shards 1/2 and 2/2 start with the same `externalRunId` and send results | One run containing both shards' results | I | FR-ING-02 | apps/api/test/ingest/run-results.acceptance.test.ts, apps/api/test/ingest/run-start-review.int.test.ts |
| SC-ING-004 | A valid batch of 1,000 results is sent | 200; counters updated; `run:progress` published with a lean payload (no stack traces) | I | FR-ING-03 | apps/api/test/ingest/run-results.acceptance.test.ts |
| SC-ING-005 | The same batch is retried | No duplicate results; later results and current counters stay intact | I | FR-ING-03 | apps/api/test/ingest/run-results.acceptance.test.ts, apps/api/test/ingest/run-start-review.int.test.ts |
| SC-ING-006 | A batch with one invalid item; a batch of 1,001 items; a body over 5 MB | 400 with per-index errors; 400; 413. Nothing is persisted in any case | I | FR-ING-03 | apps/api/test/ingest/run-results.acceptance.test.ts |
| SC-ING-007 | All shards complete, including concurrent completions | Interruption yields CANCELLED; otherwise failed results yield FAILED. Publish one `run:completed` and queue analysis plus applicable domain events | I | FR-ING-04 | apps/api/test/ingest/run-complete.acceptance.test.ts, apps/api/test/ingest/run-complete.int.test.ts |
| SC-ING-008 | A shard completes or retries, and results arrive concurrently with finalization or after it | Run stays RUNNING after the first shard, replays preserve the initial response, and final runs reject further result writes with 409 | I | FR-ING-02, FR-ING-04 | apps/api/test/ingest/run-complete.acceptance.test.ts |
| SC-ING-009 | The same test is reported as `tests\a.spec.ts` (Windows) and `tests/a.spec.ts` (Linux) | Same fingerprint | U | FR-ING-05 | packages/shared/src/fingerprint.acceptance.test.ts |
| SC-ING-010 | The same title runs in two Playwright projects (chromium, firefox) | Distinct fingerprints | U | FR-ING-05 | packages/shared/src/fingerprint.acceptance.test.ts |
| SC-ING-011 | Two shards insert the same brand-new test case concurrently | One TestCase; no error | I | FR-ING-05 | apps/api/test/ingest/run-results.acceptance.test.ts |
| SC-ING-012 | A project has open, closed, and other-project quarantines | `GET /ingest/quarantined-tests` returns only the open ones for the key's project | I | FR-ING-06 | apps/api/test/ingest/quarantined-tests.int.test.ts |
| SC-ING-013 | A Free org starts its 501st run of the month | 429 `QUOTA_EXCEEDED`; batches for already-started runs are still accepted | I | FR-ING-07 | apps/api/test/ingest/run-start.acceptance.test.ts, apps/api/test/ingest/run-results.acceptance.test.ts |
| SC-ING-014 | A run has had no activity for 30 minutes | The reaper sets TIMED_OUT and publishes `run:completed` exactly once | I | FR-ING-08 | apps/api/test/ingest/run-reaper.acceptance.test.ts |
| SC-ING-015 | A second shard starts with a different `shardTotal`; a start call reuses the `externalRunId` of a completed run | `409 SHARD_MISMATCH`; `409 RUN_COMPLETED` | I | FR-ING-02 | apps/api/test/ingest/run-start.acceptance.test.ts |
| SC-ING-016 | Migrate a database with Phase 03 identity, project, API-key, and audit rows | The run status enum and indexes are created and the existing rows survive | I | FR-ING-01 | packages/db/test/run-storage.acceptance.test.ts; packages/db/test/run-tenant-client.int.test.ts |
| SC-ING-017 | Store duplicate run numbers and external IDs and delete a project | Duplicate values fail within a project, remain valid across projects, and only the deleted project's runs cascade | I | FR-ING-01 | packages/db/test/run-storage.acceptance.test.ts |
| SC-ING-018 | Migrate a database containing existing runs | Existing runs survive and PostgreSQL installs the execution enums and ordered indexes | I | FR-ING-03, FR-ING-05 | packages/db/test/test-result-storage.acceptance.test.ts |
| SC-ING-019 | Persist duplicate or cross-project execution rows, then hard-delete one project | The database enforces identities and same-project references, and sibling data survives | I | FR-ING-03, FR-ING-05 | packages/db/test/test-result-storage.acceptance.test.ts |
| SC-ING-020 | A reporter sends invalid, oversized, or valid gzip start requests while Redis is unavailable | Invalid starts return 400, oversized bodies return 413, and a valid request creates a run and logs the publication failure. | I | FR-ING-01 | apps/api/test/ingest/run-start.acceptance.test.ts, apps/api/test/ingest/run-start-review.int.test.ts |
| SC-ING-021 | Migrate stored runs before enabling start ingestion | Existing runs and issued numbers survive, current-month usage is initialized, and shard references stay in their project. The first shard estimate replaces a legacy aggregate. | I | FR-ING-01, FR-ING-02, FR-ING-07 | packages/db/test/run-start-migration.int.test.ts, apps/api/test/ingest/run-start-review.int.test.ts |
| SC-ING-022 | Post results to an unknown, foreign, or finalized run | Unknown and foreign runs return 404. An owning key receives 409 after finalization. | I | FR-ING-03, FR-KEY-03 | apps/api/test/ingest/run-results.acceptance.test.ts |
| SC-ING-023 | Persist and retry bulk results in adjacent projects | Stored rows and metadata stay within the locked project and run, and identical results preserve case timestamps. | I | FR-ING-03, FR-SEC-02 | packages/db/test/result-run-locks.int.test.ts |
| SC-ING-024 | The completion dispatcher loses its queue connection between analysis and domain-event enqueue | A restarted worker retries the persisted dispatch, preserves one job per ID and receives the domain event | C | FR-ING-04 | apps/api/test/ingest/run-completion.contract.test.ts |
| SC-ING-025 | A CI job reads the summary of its run with the project key | Counters, duration, new failures (excluding failures seen in the previous run and quarantined ones), quarantined failures and flaky tests, each capped at 50 with dashboard links; runs in other projects return 404 and revoked keys 401 | I | FR-ING-10, FR-QUA-08 | apps/api/test/ingest/run-summary.acceptance.test.ts |

## REP — Reporter

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-REP-001 | The example Playwright suite runs with the reporter against a local API | Results are queryable **before** the suite finishes; the run completes at the end | I | FR-REP-01 | packages/reporter/test/playwright.acceptance.test.ts, packages/reporter/test/session.test.ts, packages/reporter/test/config.test.ts |
| SC-REP-002 | The example Vitest suite runs with the reporter | All results ingested; run completed | I | FR-REP-02 | packages/reporter/test/vitest.acceptance.test.ts |
| SC-REP-003 | A test fails once and passes on retry | Stored as FLAKY with `retryCount = 1` | I | FR-REP-03 | packages/reporter/test/playwright.acceptance.test.ts |
| SC-REP-004 | A Playwright suite runs as 2 shards with the same CI environment | One TestPulse run with all results | I | FR-REP-04 | `packages/reporter/test/config.test.ts`, `packages/reporter/test/shards.acceptance.test.ts` |
| SC-REP-005 | Environment fixtures for GitHub Actions, GitLab CI, Jenkins, CircleCI, and none | Correct branch, SHA, job URL, and a stable `externalRunId` for each | U | FR-REP-05 | packages/reporter/test/ci.test.ts |
| SC-REP-006 | The API is unreachable, returns 500, 429, or 401 | The runner's exit code is identical to a run without the reporter; one warning is printed | I | FR-REP-06 | packages/reporter/test/playwright.acceptance.test.ts, packages/reporter/test/session.test.ts |
| SC-REP-007 | The first API request takes 45 s (simulated cold start) | Reporter keeps buffering, then delivers all results; overhead stays within the final-flush timeout | I | FR-REP-06 | packages/reporter/test/cold-start.test.ts |
| SC-REP-008 | `TESTPULSE_DISABLED=1`, or no API key is configured | Reporter no-ops with a single info message | U | FR-REP-06 | packages/reporter/test/config.test.ts, packages/reporter/test/playwright.acceptance.test.ts |
| SC-REP-009 | A 100 KB error message containing ANSI codes and a `ghp_…` token | Truncated to the limits; ANSI stripped; token redacted when redaction is enabled | U | FR-REP-07 | packages/reporter/test/sanitize.test.ts |
| SC-REP-010 | Playwright with `quarantineMode: "non-blocking"`: (a) all failures quarantined; (b) one quarantined + one new failure; (c) quarantine list endpoint unavailable | (a) runner reports passed, results still stored as FAILED; (b) runner fails; (c) fail-open to advisory, runner fails | I | FR-REP-08 | packages/reporter/test/quarantine-mode.acceptance.test.ts |
| SC-REP-012 | Default (advisory) mode: a quarantined test fails | Runner exit code is failed exactly as without TestPulse | I | FR-REP-08 | packages/reporter/test/quarantine-mode.acceptance.test.ts |
| SC-REP-011 | The packed tarball is installed in a clean project (ESM and CJS) | Imports resolve; no runtime dependency on `@testpulse/shared` | I | FR-REP-09 | `packages/reporter/test/package.acceptance.test.ts` |

## QRY — Query APIs

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-QRY-001 | The run list is filtered by status, branch, and date range together | Correct subset, newest first | I | FR-QRY-01 | apps/api/test/runs/project-run-list.acceptance.test.ts, apps/api/test/runs/project-run-list.int.test.ts |
| SC-QRY-002 | Paginating with a cursor while new runs are inserted | No duplicates or skipped items | I | FR-QRY-01 | apps/api/test/runs/project-run-list.acceptance.test.ts, apps/api/test/runs/project-run-list.int.test.ts |
| SC-QRY-003 | Run results are listed, then one result's detail is fetched | List omits stack traces with failures first; detail includes the full stack trace | I | FR-QRY-02 | apps/api/test/runs/run-details.acceptance.test.ts, apps/api/test/runs/run-details.int.test.ts |
| SC-QRY-004 | Test case history is requested with and without a branch filter | Last N (default 20, max 100), correctly filtered | I | FR-QRY-03 | apps/api/test/test-cases/history.acceptance.test.ts |
| SC-QRY-005 | Test cases are searched by partial title with flaky/quarantined/label filters | Correct matches, paginated | I | FR-QRY-04 | apps/api/test/test-cases/list.acceptance.test.ts |
| SC-QRY-006 | A user filters the Test cases page by title, latest result, flaky state, quarantine and label, then pages and clears | Filters come from and go back to the URL, matching cases link to their pages, the next page loads, and an empty match says so | U, E | FR-QRY-04 | apps/web/src/lib/test-cases.test.ts; apps/web/e2e/test-case-search.spec.ts |

## RT — Real-time

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-RT-001 | Connecting with a fresh ticket; then reusing the same ticket | Connected and joined to `user:{id}`; reuse is rejected | I | FR-RT-01 | apps/api/test/realtime/gateway.acceptance.test.ts |
| SC-RT-002 | Connecting with no ticket or an expired ticket | `connect_error` unauthorized | I | FR-RT-01 | apps/api/test/realtime/gateway.acceptance.test.ts |
| SC-RT-003 | A member joins their project's room | Ack `{ ok: true }`; receives `run:*` events for that project | I | FR-RT-02 | apps/api/test/realtime/versioned-rooms.test.ts |
| SC-RT-004 | A user joins a project room in another org | Ack `NOT_FOUND`; receives nothing | I | FR-RT-02 | apps/api/test/realtime/versioned-rooms.test.ts |
| SC-RT-005 | Two gateway instances and the emitter; one client on each | Each client receives exactly one copy of every event | C | FR-RT-03 | apps/api/test/realtime/cross-gateway.contract.test.ts |
| SC-RT-006 | A connected member is removed from the org | Evicted from the org's project rooms; no further events | I | FR-RT-04 | apps/api/test/realtime/versioned-rooms.test.ts, apps/api/test/realtime/cross-gateway.contract.test.ts |
| SC-RT-007 | The network drops mid-run and reconnects | Rooms re-joined; queries refetched; displayed state matches the latest REST snapshot | E | FR-RT-05 | apps/web/e2e/project-runs.spec.ts, apps/web/e2e/run-detail.spec.ts |
| SC-RT-008 | The same `eventId` is delivered twice | Applied once | U | FR-RT-05 | apps/web/src/lib/project-realtime.test.ts |
| SC-RT-009 | The socket is unavailable for 15 s | Polling every 5 s plus degraded-mode banner; polling stops on reconnect | U, E | FR-RT-06 | apps/web/src/lib/project-realtime.test.ts, apps/web/e2e/project-runs.spec.ts, apps/web/src/lib/realtime-status.test.ts |
| SC-RT-010 | A producer publishes a run lifecycle event | A valid envelope reaches its project channel once; invalid events are rejected and Redis errors reach the caller | U, C | FR-RT-03 | apps/api/test/realtime/run-publisher.acceptance.test.ts, apps/api/test/realtime/run-publisher.contract.test.ts |
| SC-RT-011 | An active browser session requests a realtime ticket | Only a permitted origin with an active cookie gets a non-cacheable ticket; an outage fails closed | I | FR-RT-01 | apps/api/test/realtime/ticket.acceptance.test.ts |
| SC-RT-012 | A realtime ticket is redeemed concurrently or after expiry | Exactly one redemption succeeds; expired and unknown tickets resolve to no user | C | FR-RT-01 | apps/api/test/realtime/ticket.contract.test.ts |

## DASH — Dashboard UI

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-DASH-001 | A live run streams 10,000 results | List is virtualized; no main-thread task over 200 ms | P | FR-DASH-01 | apps/web/e2e/dashboard-stream.spec.ts |
| SC-DASH-002 | A failed result is expanded | Details load on demand, render as text (ANSI stripped), and copy to the clipboard | CT | FR-DASH-01 | apps/web/e2e/run-detail.spec.ts, apps/web/e2e/run-detail-navigation.spec.ts |
| SC-DASH-003 | Run list filters are set, then the page is reloaded or the URL shared | Filters are restored from the URL | E | FR-DASH-02 | apps/web/e2e/project-runs.spec.ts |
| SC-DASH-004 | A new run starts while the run list is open | It appears at the top; running cards update counters live | E | FR-DASH-02 | apps/web/e2e/project-runs.spec.ts |
| SC-DASH-005 | A test case detail page is opened | Timeline, latest error, duration trend, and breadcrumbs render | E | FR-DASH-03 | apps/web/e2e/run-detail.spec.ts |
| SC-DASH-006 | The API is cold-starting (slow or 503 on the first call) | "Waking up the server…" state, then data; never an error page | CT | FR-DASH-04 | `apps/web/src/lib/api-client.test.ts`, `apps/web/src/app/api/[[...path]]/route.test.ts`, `apps/web/e2e/server-waking.spec.ts` |
| SC-DASH-007 | The project dashboard is opened with seeded data | Pass rate, quarantine health, and flakiest-test cards show correct values | E | FR-DASH-05 | apps/web/src/lib/project-overview.test.ts, apps/web/e2e/project-overview.spec.ts |

## FLK — Flaky detection (pure algorithm unless noted)

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-FLK-001 | A test has one FLAKY (retry-pass) result | State becomes SUSPECTED | U | FR-FLK-01 | `packages/shared/src/flaky/score.test.ts` |
| SC-FLK-002 | Two retry flakes within the window | State becomes FLAKY | U | FR-FLK-01 | `packages/shared/src/flaky/score.test.ts` |
| SC-FLK-003 | The same `commitSha` produced PASSED in one run and FAILED in another | State becomes FLAKY | U | FR-FLK-02 | `packages/shared/src/flaky/score.test.ts` |
| SC-FLK-004 | Alternating P/F over 10 runs on the default branch | FLAKY (≥ 5 transitions) | U | FR-FLK-03 | `packages/shared/src/flaky/score.test.ts` |
| SC-FLK-005 | Consistent regression: P,P,P,F,F,F,F | Stays STABLE (not flaky) | U | FR-FLK-03 | `packages/shared/src/flaky/score.test.ts` |
| SC-FLK-006 | One-time fix: F,F,F,P,P,P | Stays STABLE | U | FR-FLK-03 | `packages/shared/src/flaky/score.test.ts` |
| SC-FLK-007 | Fewer than 5 samples, or noisy results only on untracked feature branches | No state change | U | FR-FLK-03 | `packages/shared/src/flaky/score.test.ts` |
| SC-FLK-008 | A FLAKY test then has 20 consecutive clean passes on tracked branches | Returns to STABLE | U | FR-FLK-04 | `packages/shared/src/flaky/score.test.ts` |
| SC-FLK-009 | Analysis changes a test's state; a later analysis leaves it unchanged | First: `testcase:flaky-changed` + `test.flaky_detected` once; second: no events | I | FR-FLK-05 | `apps/api/test/realtime/flaky-state-delivery.contract.test.ts` |
| SC-FLK-010 | The flaky-tests endpoint is called for a project | Sorted by score; only that project's tests | I | FR-FLK-05 | `apps/api/test/test-cases/flaky-list.acceptance.test.ts` |
| SC-FLK-011 | An Admin changes thresholds or tracked branches; a Member tries to | Admin: next analysis uses the new settings; Member: 403 | I | FR-FLK-06 | `apps/api/test/projects/flaky-settings.acceptance.test.ts` |
| SC-FLK-012 | A completed-run analysis job arrives or is retried | Only its project cases are rescored from finalized results; stored scores cannot regress to an older snapshot | I | FR-FLK-05 | `apps/api/test/test-cases/flaky-analysis.acceptance.test.ts` |
| SC-FLK-013 | Redis loses an accepted analysis job | Database-backed sweep restores scoring work without replaying domain events | I | FR-FLK-05 | `apps/api/test/ingest/run-completion.contract.test.ts` |
| SC-FLK-014 | A flaky analysis batch changes state, changes only score, retries, or aborts | Only committed state transitions have one durable, project-scoped record | I | FR-FLK-05 | `packages/db/test/flaky-state-change.int.test.ts` |
| SC-FLK-015 | A run result belongs to a stable, suspected or confirmed flaky case | The result retains its execution status while showing the case's current classification | I,E | FR-FLK-05 | `apps/api/test/runs/run-details.acceptance.test.ts`, `apps/web/e2e/run-detail.spec.ts` |
| SC-FLK-016 | An assessment records or changes its evidence without a new classification | Case detail returns the stored evidence; reasons-only changes do not create an event | I | FR-FLK-05 | `apps/api/test/test-cases/flaky-analysis.acceptance.test.ts` |
| SC-FLK-017 | A viewer opens a suspected or confirmed flaky test | Shows saved scoring signs, distinguishes missing and empty assessments, and hides evidence on access loss | E | FR-FLK-05 | `apps/web/e2e/run-detail.spec.ts` |
| SC-FLK-018 | The same test really reports a failure and pass on one commit while two browsers view the case | Production worker detects confirmed flaky, both receive the same scoped event and see score 90 and saved reason before triage | E | FR-FLK-02, FR-FLK-05 | `apps/web/e2e/reporter-journey.spec.ts` |

## QUA — Quarantine

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-QUA-001 | A Member quarantines a test with a reason and assignee | ACTIVE; `slaDueAt = now + slaDays`; `isQuarantined = true`; `quarantine:changed` published | I | FR-QUA-01 | `apps/api/test/quarantine/open-quarantine-route.acceptance.test.ts` |
| SC-QUA-002 | A Viewer quarantines a test in their org; anyone targets another org's test | 403; 404 | I | FR-QUA-01 | `apps/api/test/quarantine/open-quarantine-route.acceptance.test.ts` |
| SC-QUA-003 | Two concurrent quarantine requests for the same test | One 201, one 409; a single open record | I | FR-QUA-01 | `apps/api/test/quarantine/open-quarantine-route.acceptance.test.ts` |
| SC-QUA-004 | Every valid transition in master plan §5 / Phase 06 | Returns the expected from/to status and normalized transition text | U | FR-QUA-02 | `packages/shared/src/quarantine/transition.acceptance.test.ts` |
| SC-QUA-005 | Invalid transitions (closed → INVESTIGATING, resolve without a note, dismiss without a reason) | Rejected with a specific error code; no change | U | FR-QUA-02 | `packages/shared/src/quarantine/transition.acceptance.test.ts` |
| SC-QUA-006 | A test is re-quarantined after a RESOLVED record | A new record is created; the old one is untouched | I | FR-QUA-02 | `apps/api/test/quarantine/change-quarantine.acceptance.test.ts` |
| SC-QUA-007 | The quarantine dashboard is filtered by status, assignee, overdue, and escalated | Correct rows; filters persisted in the URL; timeline shows transitions and case-wide comments | E | FR-QUA-03 | `apps/web/e2e/run-detail.spec.ts`, `apps/web/e2e/quarantine-comments.spec.ts` |
| SC-QUA-008 | A bulk resolve of 10 items, 2 of which are invalid | 8 succeed; API returns 2 item failures with reasons | I | FR-QUA-04 | `apps/api/test/quarantine/quarantine-bulk-route.acceptance.test.ts` |
| SC-QUA-009 | Fake clock passes 80%, 100%, and 200% of the SLA | `warnedAt` / `escalatedAt` / `overdueFlaggedAt` set, and each matching domain event enqueued exactly once | I | FR-QUA-05 | `apps/api/test/quarantine/quarantine-sla.acceptance.test.ts`, `packages/shared/src/quarantine/sla.acceptance.test.ts` |
| SC-QUA-010 | The SLA job is retried or runs concurrently | No duplicate markers or events | I | FR-QUA-05 | `apps/api/test/quarantine/quarantine-sla.acceptance.test.ts` |
| SC-QUA-011 | The process sleeps across both the 80% and 100% thresholds (free-tier catch-up) | On wake, both markers are set in order, once each | I | FR-QUA-05, FR-OPS-03 | `apps/api/test/quarantine/quarantine-sla.acceptance.test.ts`, `packages/shared/src/quarantine/sla.acceptance.test.ts` |
| SC-QUA-012 | MTTR is calculated over resolved, dismissed, and no records | Uses RESOLVED only; dismissed reported separately; no data → null (not 0) | U | FR-QUA-06 |`packages/shared/src/quarantine/metrics.acceptance.test.ts` |
| SC-QUA-013 | A run has 1 new failure and 2 failures of quarantined tests | Run status FAILED; `quarantinedFailedCount = 2`; UI shows "1 new, 2 known (quarantined)"; GitHub summary lists new failures first | I | FR-QUA-08 | `apps/api/test/ingest/run-complete.int.test.ts`, `apps/web/src/lib/runs.test.ts`, `apps/web/e2e/run-detail.spec.ts`, `packages/reporter/test/github-summary.test.ts` |
| SC-QUA-014 | A valid quarantine transition commits or fails while writing its audit row | Status, case flag and audit row with actor and timestamp commit together or not at all | I | FR-QUA-02 | `apps/api/test/quarantine/change-quarantine.acceptance.test.ts` |
| SC-QUA-015 | Two database writes try to open quarantine for the same case; after closure the case is re-quarantined | Exactly one open record; a separate later record preserves the old history | I | FR-QUA-01 | `packages/db/test/quarantine-storage.int.test.ts` |
| SC-QUA-016 | A scoped client references a sibling project case or quarantine row | PostgreSQL rejects the references and scoped reads hide the sibling history | I | FR-QUA-02 | `packages/db/test/quarantine-storage.int.test.ts` |
| SC-QUA-017 | A contributor opens a quarantine; another open competes, or the audit insert fails | Case flag, record, due date and opening audit commit together; duplicate or failed audit does not leave extra writes | I | FR-QUA-01 | `apps/api/test/quarantine/open-quarantine.acceptance.test.ts` |
| SC-QUA-018 | The scoped opening service receives a viewer, foreign case, or ineligible assignee; quarantine ownership is targeted through nested relations | Refuses the operation without writes and requires scoped quarantine delegates | I,U | FR-QUA-01 | `apps/api/test/quarantine/open-quarantine.acceptance.test.ts`, `packages/db/src/tenant-scope.test.ts` |
| SC-QUA-019 | The opening route receives invalid input or the committed change cannot be published | Invalid requests do not write; a realtime outage does not change the committed success response | I | FR-QUA-01 | `apps/api/test/quarantine/open-quarantine-route.acceptance.test.ts` |
| SC-QUA-020 | A quarantine change is attempted by a low role or for another project, or references an ineligible assignee | 403, 404, or 400 respectively; no write | I | FR-QUA-02 | `apps/api/test/quarantine/change-quarantine.acceptance.test.ts` |
| SC-QUA-021 | Two overlapping changes try to close the same quarantine | One succeeds and clears the case flag; the other receives 409; one closing audit | I | FR-QUA-02 | `apps/api/test/quarantine/change-quarantine.acceptance.test.ts` |
| SC-QUA-022 | Quarantine PATCH is called anonymously, by a Viewer, from another org, or with a sibling-project ID | 401, 403 or 404; no write or event | I | FR-QUA-02 | `apps/api/test/quarantine/change-quarantine-route.acceptance.test.ts` |
| SC-QUA-023 | Quarantine PATCH receives an invalid body, an ineligible assignee, or missing resolution text | 400 with a useful error; no write or event | I | FR-QUA-02 | `apps/api/test/quarantine/change-quarantine-route.acceptance.test.ts` |
| SC-QUA-024 | Member assigns or closes a quarantine, repeats a no-op, or realtime delivery fails | 200 for committed changes; lean event after commit only for changes; cannot reopen a closed record | I | FR-QUA-02 | `apps/api/test/quarantine/change-quarantine-route.acceptance.test.ts` |
| SC-QUA-025 | A project Viewer reads closed quarantine detail and its transitions | Returns attributed status, notes and timestamps without user profile data | I | FR-QUA-02 | `apps/api/test/quarantine/quarantine-detail-route.acceptance.test.ts` |
| SC-QUA-026 | Quarantine detail is requested without access, or with an invalid or unrelated cursor | Anonymous 401, missing/out-of-scope 404, malformed query 400 | I | FR-QUA-02 | `apps/api/test/quarantine/quarantine-detail-route.acceptance.test.ts` |
| SC-QUA-027 | A quarantine audit page has multiple transitions with the same timestamp | Uses descending timestamp and ID with no duplicate or skipped items | I | FR-QUA-02 | `apps/api/test/quarantine/quarantine-detail-route.acceptance.test.ts` |
| SC-QUA-028 | A Viewer opens test detail before, during or after quarantine, or after a new record is opened | No history is null; otherwise the open or newest closed reference is returned deterministically | I | FR-QUA-02 | `apps/api/test/quarantine/case-quarantine-reference.acceptance.test.ts` |
| SC-QUA-029 | A test case has no quarantine, while another case or project does | No foreign reference; scoped detail permissions and list contract unchanged | I | FR-QUA-02 | `apps/api/test/quarantine/case-quarantine-reference.acceptance.test.ts` |
| SC-QUA-030 | Committed opening, investigation, closure and re-quarantine are scanned from PostgreSQL | Only opening and closing surface; stable audit UUIDs, lean payload, receipt excludes a previously handled event | I | FR-QUA-02 | `apps/api/test/quarantine/quarantine-domain-event-source.acceptance.test.ts` |
| SC-QUA-031 | Quarantine audit insert rolls back or the event scope is soft-deleted | No pending event for rolled-back or deleted scope | I | FR-QUA-02 | `apps/api/test/quarantine/quarantine-domain-event-source.acceptance.test.ts` |
| SC-QUA-032 | A quarantine job supplies the wrong scope or kind, repeats receipt, or targets a deleted project | Only correct live jobs record the first receipt | I | FR-QUA-02 | `apps/api/test/quarantine/quarantine-domain-delivery.acceptance.test.ts` |
| SC-QUA-033 | A quarantine enqueue fails while sweeping two committed events | Both events remain unreceived; the sweep attempts later events as well | I | FR-QUA-02 | `apps/api/test/quarantine/quarantine-domain-delivery.acceptance.test.ts` |
| SC-QUA-034 | A waiting quarantine job is lost in Redis before receipt; completed jobs are later removed | Worker recovers under the same job ID and the committed receipt prevents replay | I | FR-QUA-02 | `apps/api/test/quarantine/quarantine-domain-delivery.contract.test.ts` |
| SC-QUA-035 | Reporter requests open quarantine fingerprints with project or sibling keys | Scoped stable fingerprints for actual open records only, never private metadata | I | FR-REP-08 | `apps/api/test/ingest/quarantined-tests.acceptance.test.ts` |
| SC-QUA-036 | Reporter uses an empty project, invalid or expired key, or requests a different project in query | Empty list for valid scope, 401 for denied keys, 400 for unsupported query | I | FR-REP-08 | `apps/api/test/ingest/quarantined-tests.acceptance.test.ts` |
| SC-QUA-037 | Viewer opens a case with a quarantine | Scoped record, plain-text notes, status and attributed audit render without write controls; light/dark axe passes | E | FR-QUA-02 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-038 | Case has no quarantine or quarantine detail returns mismatched IDs | Empty state makes no detail request; mismatched detail is not rendered and can be retried | E | FR-QUA-02 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-039 | Quarantine detail is temporarily unavailable then denied | Loading and retryable error differ; denied access removes protected content | E | FR-QUA-02 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-040 | Member opens quarantine with a valid reason and contributor | One scoped request, current status refreshes, keyboard focus and light/dark axe pass | E | FR-QUA-01 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-041 | Viewer or case with an open quarantine | Creation control is hidden and assignees are not fetched | E | FR-QUA-01 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-042 | Concurrent quarantine opens first | Conflict is explained and refreshed status is displayed without a duplicate request | E | FR-QUA-01 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-043 | Create fails temporarily, then access is denied | Reason is preserved for retry; denied access hides the dialog and case | E | FR-QUA-01 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-044 | Member assigns then clears the assignee on an open quarantine | Scoped patch moves Active to Investigating; authoritative assignee and audit refresh; keyboard and light/dark axe pass | E | FR-QUA-02 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-045 | Member starts an unassigned investigation while another actor closes it | Conflict refreshes the case and hides write controls for the closed record | E | FR-QUA-02 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-046 | Viewer reads an active quarantine, or a Member loses access during a patch | Viewer sees read-only detail; revoked case and controls are removed | E | FR-QUA-02 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-047 | Member resolves or dismisses an open quarantine | Required note or reason, no writes on cancel, scoped PATCH, focus and light/dark axe | E | FR-QUA-02 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-048 | Closure races with another close or loses access | Conflict refreshes without a duplicate mutation; denial hides protected content | E | FR-QUA-02 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-049 | Viewer or closed record is displayed | No closure action; successful closed state preserves note and audit | E | FR-QUA-02 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-050 | A case subscription receives quarantine hints before join, from another scope, malformed, or replayed | Only valid unseen hints for this joined case refresh | U | FR-QUA-02 | apps/web/src/lib/project-realtime.test.ts |
| SC-QUA-051 | Quarantine detail changes from another session or while the client reconnects | Refresh authoritative case/visible audit without re-reading execution history, then hide case on revocation | E | FR-QUA-02 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-052 | Viewer lists quarantines in a project with tied timestamps | Bounded stable pages, lean rows, no sibling results | I | FR-QUA-03 | apps/api/test/quarantine/quarantine-list-route.acceptance.test.ts |
| SC-QUA-053 | Viewer combines exact status, assignee and SLA marker filters | AND filtering, unassigned selection, no marker or note leakage beyond the lean list | I | FR-QUA-03 | apps/api/test/quarantine/quarantine-list-route.acceptance.test.ts |
| SC-QUA-054 | Caller is anonymous, outside the project scope, or uses invalid parameters or cursor | 401, 404, or 400 without disclosing hidden records | I | FR-QUA-03 | apps/api/test/quarantine/quarantine-list-route.acceptance.test.ts |
| SC-QUA-055 | Viewer opens the project quarantine dashboard from Runs | Grouped and independently paged records, scoped case links, expected dates and accessible light/dark UI | E | FR-QUA-03 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-056 | The list loads, returns a wrong-project row, or access is denied during paging | Loading and retryable errors differ, wrong rows remain hidden, and denied access removes both groups | E | FR-QUA-03 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-057 | Viewer switches from an open page to closed and applies filters | Closed groups, exact scoped filters survive reload, cursor resets, and both themes pass axe | E | FR-QUA-03 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-058 | Dashboard URL contains repeated, malformed or incompatible filters | Only valid compatible filters are forwarded and no unrelated project is queried | E | FR-QUA-03 | apps/web/e2e/run-detail.spec.ts |
| SC-QUA-059 | Anonymous, Viewer and outsider submit a quarantine bulk action | 401, 403, and 404 respectively; no writes or events | I | FR-QUA-04 | `apps/api/test/quarantine/quarantine-bulk-route.acceptance.test.ts` |
| SC-QUA-060 | Project Member repeats IDs, exceeds 100, or assigns a batch at the limit | Invalid batches make no changes; valid batches report one result per ID and no-op assignments do not publish | I | FR-QUA-04 | `apps/api/test/quarantine/quarantine-bulk-route.acceptance.test.ts` |
| SC-QUA-061 | A Member resolves selected quarantines across two open lists and one is rejected | Confirmed action includes only selected IDs, names the rejected item and resets the list cursor | E | FR-QUA-04 | `apps/web/e2e/run-detail.spec.ts` |
| SC-QUA-062 | A dashboard filter changes, a closed view opens, or a Viewer visits | Old selection clears and closed views and Viewers cannot select items | E | FR-QUA-04 | `apps/web/e2e/run-detail.spec.ts` |
| SC-QUA-063 | A Member assigns selected quarantines and access is revoked before the write | Eligible assignees only; denied write clears the lists and editing controls | E | FR-QUA-04 | `apps/web/e2e/run-detail.spec.ts` |
| SC-QUA-064 | A project Viewer exports quarantines with optional exact filters | Attachment includes only matching project rows in stable order, with quoted safe cells | I | FR-QUA-07 | `apps/api/test/quarantine/quarantine-export-route.acceptance.test.ts` |
| SC-QUA-065 | A quarantine export is anonymous, out of scope, empty, or over 2,000 matches | Denied or oversized requests send no attachment; zero matches exports the header | I | FR-QUA-07 | `apps/api/test/quarantine/quarantine-export-route.acceptance.test.ts` |
| SC-QUA-066 | A Viewer downloads a filtered CSV from a later dashboard page by keyboard | One scoped file, with a fixed name and filters but no page cursor | E | FR-QUA-07 | `apps/web/e2e/run-detail.spec.ts` |
| SC-QUA-067 | The CSV exceeds the cap or project access is lost | Clear filter guidance for the cap; revoked access clears project data and saves no file | E | FR-QUA-07 | `apps/web/e2e/run-detail.spec.ts` |
| SC-QUA-068 | A Viewer opens an archived quarantine from its dashboard row | Exact quarantine and paged transitions load without substituting another record for the same test case | E | FR-QUA-03 | `apps/web/e2e/run-detail.spec.ts` |
| SC-QUA-069 | The quarantine history response identifies the wrong record or the Viewer loses access between pages | Mismatched or unauthorized information stays hidden | E | FR-QUA-03 | `apps/web/e2e/run-detail.spec.ts` |
| SC-QUA-070 | An Admin changes the project SLA while open, investigating and closed records exist in this and a sibling project | Only this project's open records get `createdAt + slaDays`; markers already set are kept | I | FR-QUA-05, FR-ORG-05 | `apps/api/test/quarantine/quarantine-sla-days.acceptance.test.ts`, `packages/db/test/project-sla.int.test.ts` |
| SC-QUA-071 | A quarantine opening has read the SLA when an Admin changes it | The change waits for the opening and then moves its due date; later openings use the new SLA | I | FR-QUA-05 | `apps/api/test/quarantine/quarantine-sla-days.acceptance.test.ts` |
| SC-QUA-072 | A Viewer reads quarantine metrics for a project with open, resolved and dismissed records, or none | Counts match the records; MTTR uses resolved only; an empty project gets null means and rates | I | FR-QUA-06 | `apps/api/test/quarantine/quarantine-metrics.acceptance.test.ts` |
| SC-QUA-073 | Quarantine metrics are requested for a deleted, foreign or unknown project, or anonymously | Out-of-scope projects answer 404 and anonymous calls 401, with no metric values | I | FR-QUA-06 | `apps/api/test/quarantine/quarantine-metrics.acceptance.test.ts` |
| SC-QUA-074 | The dashboard client reads quarantine metrics and formats means and rates | Encoded project path; durations in words and whole percentages; a dash when there is no data | U | FR-QUA-06 | `apps/web/src/lib/quarantines.test.ts` |
| SC-QUA-075 | A Viewer opens the quarantine dashboard for a project with and without resolved quarantines | Health strip shows counts, mean time to resolve and rates; no data shows dashes, never 0; no axe violations in light or dark | E | FR-QUA-06 | `apps/web/e2e/run-detail.spec.ts` |
| SC-QUA-076 | The health read fails, then project access is lost | Lists stay usable with a retry for the strip; lost access hides the project and its numbers | E | FR-QUA-06 | `apps/web/e2e/run-detail.spec.ts` |
| SC-QUA-077 | Case comments are loading, mismatched, or a paged cursor disappears | Mismatched comments are hidden, retry works and stale cursors return to the latest page | E | FR-QUA-03 | `apps/web/e2e/quarantine-comments.spec.ts` |
| SC-QUA-078 | Access to case comments is lost while paging on quarantine history | All record and comment data and case links are hidden | E | FR-QUA-03 | `apps/web/e2e/quarantine-comments.spec.ts` |
| SC-QUA-079 | Two authenticated users open the case from a real reported run; the Owner opens, assigns, comments and resolves a quarantine | Both receive scoped real quarantine events and authoritative status and attributed audit; Viewer sees the comment without navigation or write controls | E | FR-QUA-01, FR-QUA-02 | `apps/web/e2e/reporter-journey.spec.ts` |

## ANN — Annotations

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-ANN-001 | A Member comments; a Viewer tries to | Member: stored and `annotation:created` published; Viewer: 403 | I | FR-ANN-01 | `apps/api/test/annotations/annotation-create-route.acceptance.test.ts` |
| SC-ANN-002 | A user edits/deletes their own comment and tries to delete someone else's; an Admin deletes any | Own: allowed; other's: 403; Admin: allowed | I | FR-ANN-01 | `apps/api/test/annotations/annotation-modify-route.acceptance.test.ts` |
| SC-ANN-003 | A comment @mentions an org member | `annotation.mentioned` domain event enqueued for that user | I | FR-ANN-03 | `apps/api/test/annotations/annotation-mention-events.int.test.ts` |
| SC-ANN-004 | A comment @mentions a username that exists only in another org | Ignored: no event, and no hint that the user exists | I | FR-ANN-03 | `apps/api/test/annotations/annotation-mention-events.int.test.ts` |
| SC-ANN-005 | A label is added, then removed, from a test case | The test case list can filter by the label while it is applied | I, E | FR-ANN-04 | apps/api/test/labels/labels-route.acceptance.test.ts; apps/web/src/lib/test-case-detail.test.ts; apps/web/e2e/test-case-labels.spec.ts |
| SC-ANN-006 | User A comments while User B views the same test; then A's create fails server-side | B sees it without a refresh; A's optimistic item rolls back with an error | E | FR-ANN-05 | `apps/web/e2e/annotations.spec.ts` |
| SC-ANN-007 | A scoped annotation is created, edited or soft-deleted | Body length enforced; mention IDs and lifecycle timestamps persist; active reads exclude deleted rows | I | FR-ANN-01, FR-ANN-03 | `packages/db/test/annotation-storage.int.test.ts` |
| SC-ANN-008 | An annotation refers to a sibling or foreign case, or is queried from another project | Wrong case references fail; scoped reads and writes cannot reach the other project’s annotations | I | FR-ANN-01 | `packages/db/test/annotation-storage.int.test.ts` |
| SC-ANN-009 | An annotation’s author leaves the workspace, is deleted, or the case is purged | Membership removal preserves history; user deletion clears attribution; case purge removes the note | I | FR-ANN-01 | `packages/db/test/annotation-storage.int.test.ts` |
| SC-ANN-010 | A tenant attempts a nested annotation operation or ownership change | Only project-scoped delegate operations can access notes; ownership cannot be reassigned | U | FR-ANN-01 | `packages/db/src/annotation-scope.test.ts` |
| SC-ANN-011 | A Viewer pages live comments with tied timestamps | Stable ordering, scoped display names and literal text; deleted rows and raw identity details stay hidden | I | FR-ANN-01 | `apps/api/test/annotations/annotation-list-route.acceptance.test.ts` |
| SC-ANN-012 | The annotation list is requested without access or with a case in another project | 401 or 404 with no note data; authorized sibling requests return their own rows | I | FR-ANN-01 | `apps/api/test/annotations/annotation-list-route.acceptance.test.ts` |
| SC-ANN-013 | A comment page uses malformed limits or a deleted, foreign or missing cursor | Bad inputs return 400, unrelated cursors 404 and valid pages stay bounded | I | FR-ANN-01 | `apps/api/test/annotations/annotation-list-route.acceptance.test.ts` |
| SC-ANN-014 | A mention event is recorded repeatedly or targets an annotation outside the project | One stable event per annotation and recipient; invalid project linkage is rejected | I | FR-ANN-03 | `packages/db/test/annotation-mention-storage.int.test.ts` |
| SC-ANN-015 | The parent case is purged or the mention recipient is permanently deleted | The mention records are removed without deleting unrelated notes | I | FR-ANN-03 | `packages/db/test/annotation-mention-storage.int.test.ts` |
| SC-ANN-016 | An event uses a nested delegate or attempts to reassign an identity | Only directly scoped event operations are allowed; event identity is immutable | U | FR-ANN-03 | `packages/db/src/annotation-mention-scope.test.ts` |
| SC-ANN-017 | A contributor saves explicit mention candidates on a new or edited note | Only current workspace members resolve; stable pending events are deduplicated; no recipient details are returned | I | FR-ANN-03 | `apps/api/test/annotations/annotation-mention-route.acceptance.test.ts` |
| SC-ANN-018 | Writing a pending mention event fails within a comment transaction | The create or edit rolls back with no partial note or event | I | FR-ANN-03 | `apps/api/test/annotations/annotation-mention-route.acceptance.test.ts` |
| SC-ANN-019 | A Viewer opens the comments panel, pages and sees untrusted syntax | Read-only scoped feed, inert text, accessible pager and both themes | E | FR-ANN-01, FR-ANN-02 | `apps/web/e2e/annotations.spec.ts` |
| SC-ANN-020 | A Member posts with an explicit teammate selection; the first write fails | Pending item rolls back, draft and selection remain, successful retry adds exactly one returned row | E | FR-ANN-01, FR-ANN-03, FR-ANN-05 | `apps/web/e2e/annotations.spec.ts` |
| SC-ANN-021 | Initial comment access is denied | Case view and authoring controls disappear without showing comment data | E | FR-ANN-01 | `apps/web/e2e/annotations.spec.ts` |
| SC-ANN-022 | Member edits and removes their own comment, including a transient edit failure | Only own controls, failed draft retained, PATCH omits mention changes, confirmed deletion removes row | E | FR-ANN-01, FR-ANN-03 | `apps/web/e2e/annotations.spec.ts` |
| SC-ANN-023 | Admin moderates another comment and Viewer reads their own | Delete only for other comment; denied write fails closed; Viewer has no mutation controls | E | FR-ANN-01 | `apps/web/e2e/annotations.spec.ts` |
| SC-ANN-024 | A joined case socket receives annotation hints before join, from other scopes, malformed, duplicated or after revocation | Only a valid unseen hint for the joined case triggers a scoped refresh; reconnect catches up and revocation stops callbacks | U | FR-ANN-05 | `apps/web/src/lib/project-realtime.test.ts` |
| SC-ANN-025 | Two authenticated workspace members open the same case from a real reported run; the Owner posts a comment | The Viewer receives the real project socket event, sees exactly one authoritative comment without navigation, and cannot edit or delete it | E | FR-ANN-05 | `apps/web/e2e/reporter-journey.spec.ts` |

## NOT — Notifications

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-NOT-001 | Each domain event type is routed with default preferences | Recipients match the default routing table; nobody outside the org is notified | I | FR-NOT-01 | `apps/api/test/notifications/quarantine-sla-notifications.acceptance.test.ts`, `apps/api/test/notifications/quarantine-lifecycle-notifications.acceptance.test.ts`, `apps/api/test/notifications/annotation-mention-notifications.acceptance.test.ts` |
| SC-NOT-002 | The router job is retried for the same event | No duplicate notifications | I | FR-NOT-01 | `apps/api/test/notifications/quarantine-sla-notifications.acceptance.test.ts`, `apps/api/test/notifications/quarantine-lifecycle-notifications.acceptance.test.ts`, `apps/api/test/notifications/annotation-mention-notifications.acceptance.test.ts`, `packages/db/test/annotation-mention-storage.int.test.ts` |
| SC-NOT-003 | A notification arrives while the user is online | Bell count updates live; mark-read (single and all) works; click-through opens the linked page | E | FR-NOT-02 | `apps/web/e2e/notifications.spec.ts`, `apps/web/src/lib/notification-hints.test.ts` |
| SC-NOT-004 | Email sending fails transiently, then succeeds | Retried; exactly one email delivered | I | FR-NOT-03 | `apps/api/test/notifications/notification-email.acceptance.test.ts` |
| SC-NOT-005 | A user clicks a category's unsubscribe link | That category stops; security emails (verify, reset, invite) still send | I | FR-NOT-04 | `apps/api/test/notifications/notification-email.acceptance.test.ts` |
| SC-NOT-006 | A user turns email off for an event type; another member has no preferences | First: in-app only; second: project defaults apply | I | FR-NOT-05 | `apps/api/test/notifications/notification-defaults.acceptance.test.ts` |
| SC-NOT-007 | 20 `run.failed` events in an hour, plus one SLA escalation | One digest email for the failures; the escalation email is sent immediately | I | FR-NOT-06 | `apps/api/test/notifications/run-failure-digest.acceptance.test.ts` |
| SC-NOT-008 | A notification is stored twice for the same user and event, or read from another organization | One row per user and dedupe key; other organizations cannot read or mark it | I | FR-NOT-01 | `packages/db/test/notification-storage.int.test.ts` |
| SC-NOT-009 | The notification's project, recipient or organization is permanently removed | Its notifications are removed; other recipients' rows stay | I | FR-NOT-01 | `packages/db/test/notification-storage.int.test.ts` |
| SC-NOT-010 | A user lists notifications across orgs, by org, unread only and page by page | Only their own rows in live orgs they still belong to, newest first, with the unread count | I | FR-NOT-02 | `apps/api/test/notifications/notification-center.acceptance.test.ts` |
| SC-NOT-011 | A user marks one, several or all notifications read, including ids that are not theirs | Only their own unread rows change; others' stay unread; CSRF and empty lists are refused | I | FR-NOT-02 | `apps/api/test/notifications/notification-center.acceptance.test.ts` |
| SC-NOT-012 | The bell shows a count, an age and a stored link | Badge caps at 9+, label names the unread count, ages read plainly, only in-app links are followed | U | FR-NOT-02 | `apps/web/src/lib/notifications.test.ts` |
| SC-NOT-013 | A user opens the bell with unread, empty or failing notifications | Latest list with unread marked; opening one marks it read and follows its link; Mark all read clears the badge; empty and retry states; no axe violations in light or dark | E | FR-NOT-02 | `apps/web/e2e/notifications.spec.ts` |
| SC-NOT-014 | The daily cleanup runs over read, unread and recent notifications | Read notifications older than 90 days are deleted; unread ones and those read within 90 days stay; a second run changes nothing | I | FR-NOT-02 | `apps/api/test/notifications/notification-cleanup.acceptance.test.ts` |
| SC-NOT-015 | The router writes notifications while live updates are on, including when a push fails | One `notification:new` per new row, sent only to `user:{id}` with id, type, title and link; a retry pushes nothing; a failed push keeps the row | I | FR-NOT-02 | `apps/api/test/notifications/notification-push.acceptance.test.ts` |
| SC-NOT-016 | Account email goes out through Resend, and the provider refuses or cannot be reached | Verification, reset and invitation mail reach Resend with the configured sender and escaped HTML; failures raise an error without the API key or message; Resend is used only when its key and sender are set | U | FR-NOT-03 | `apps/api/test/lib/resend-mailer.test.ts` |
| SC-NOT-017 | A user opens, then uses, a one-click unsubscribe link; forged, altered and stale links are tried | GET changes nothing; POST (form or JSON) stores one unsubscribe per user and category, idempotently; bad tokens get a plain 400; production without a signing secret accepts no link; a deleted account gets the same answer with nothing stored | I | FR-NOT-04 | `apps/api/test/email/unsubscribe.acceptance.test.ts`, `packages/db/test/email-unsubscribe-storage.int.test.ts` |
| SC-NOT-018 | A person opens the unsubscribe link from an email, with a valid, rejected or missing token | The page checks the link without changing anything, names the category, unsubscribes only when the button is pressed, recovers from a failed press, and explains bad links; no axe violations in light or dark | E | FR-NOT-04 | `apps/web/e2e/unsubscribe.spec.ts` |
| SC-NOT-019 | Notifications are written while email delivery is on | The sweep queues each recent emailable notification once; the email has the notification's link, a footer unsubscribe link and RFC 8058 headers for its category, and a per-notification idempotency key; it is marked handled; older backlog and in-app-only types are not mailed; email is off in production without Resend and a signing secret | I | FR-NOT-03 | `apps/api/test/notifications/notification-email.acceptance.test.ts`, `apps/api/test/lib/resend-mailer.test.ts` |
| SC-NOT-020 | A member reads and saves their notification channels in a project | Every type is listed with the defaults until chosen; a save changes only the caller's listed types in that project; outsiders, deleted projects and malformed choices are refused | I | FR-NOT-05 | `apps/api/test/notifications/notification-preferences.acceptance.test.ts` |
| SC-NOT-021 | Notifications are written for members with and without channel choices | Each recipient follows their own choice for that type in that project, else the defaults; both off writes nothing; bell off keeps the row for email only (not in the bell, count or live push; cleaned up after 90 days); email off is never emailed | I | FR-NOT-05 | `apps/api/test/notifications/notification-preference-routing.acceptance.test.ts` |
| SC-NOT-022 | A member opens notification settings for the active project | Every type shows its In app and Email choices; Save sends only the changed types and confirms; a failed load explains itself and retries | E | FR-NOT-05 | `apps/web/e2e/notification-settings.spec.ts`, `apps/web/src/lib/notification-preferences.test.ts` |
| SC-NOT-023 | An admin sets project notification defaults | Any member can read them; only Admin+ can change them; members without their own choice see and follow them; a member's own choice wins; defaults belong to one project | I | FR-NOT-05 | `apps/api/test/notifications/notification-defaults.acceptance.test.ts` |
| SC-NOT-024 | An admin opens notification settings | A Project defaults section appears for Admin+ only; saving sends only changed types and reloads the member's own view, which follows the defaults where they haven't chosen | E | FR-NOT-05 | `apps/web/e2e/notification-settings.spec.ts` |

## GH — GitHub CI reporting

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-GH-001 | The reporter runs with `GITHUB_ACTIONS=true` | `$GITHUB_STEP_SUMMARY` contains counts, top failures, flaky/quarantined counts, and a dashboard link from the summary endpoint | I | FR-GH-01, FR-ING-10 | packages/reporter/test/job-summary.acceptance.test.ts, packages/reporter/test/github-summary.test.ts |
| SC-GH-002 | The PR comment option is on and the workflow runs twice | The same comment is updated (marker), not duplicated; long suites are truncated | I | FR-GH-02 | packages/reporter/test/pr-comment.test.ts, packages/reporter/test/github.acceptance.test.ts |
| SC-GH-003 | The check-run option is on with 120 failures | Check run created; annotations sent in batches of 50 | I | FR-GH-03 | packages/reporter/test/check-run.test.ts, packages/reporter/test/github.acceptance.test.ts |
| SC-GH-004 | Fork PR (read-only token), or GitHub returns 403 / rate limit | Summary only, plus a warning; exit code unchanged | I | FR-GH-04 | packages/reporter/test/pr-comment.test.ts, packages/reporter/test/check-run.test.ts, packages/reporter/test/job-summary.acceptance.test.ts |

## WH — Webhooks

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-WH-001 | An Admin creates a webhook; a Member tries to | Admin: secret shown once and stored encrypted; Member: 403 | I | FR-WH-01 | apps/api/test/webhooks/webhooks.acceptance.test.ts |
| SC-WH-002 | A subscribed event and an unsubscribed event occur | Only the subscribed event is delivered; its signature verifies with the documented algorithm | I | FR-WH-02 | apps/api/test/webhooks/webhook-sender.test.ts, apps/api/test/webhooks/webhook-events.acceptance.test.ts |
| SC-WH-003 | The endpoint returns 500 repeatedly | Retries with backoff up to 5 attempts; after 20 consecutive failures the webhook is disabled and admins are notified | I | FR-WH-03 | apps/api/test/webhooks/webhook-delivery.acceptance.test.ts, apps/api/test/webhooks/webhook-events.acceptance.test.ts |
| SC-WH-004 | A delivery is inspected, redelivered, and a test event is sent | The log shows each attempt with status and latency; redeliver and test event succeed | I | FR-WH-03 | apps/api/test/webhooks/webhook-delivery.acceptance.test.ts, apps/api/test/webhooks/webhook-events.acceptance.test.ts (UI pending) |
| SC-WH-005 | A webhook host resolves to a private or loopback address, redirects, or uses plain HTTP | The request is refused at connect time and nothing is sent; redirects are never followed | I | FR-WH-02 | apps/api/test/webhooks/webhook-sender.test.ts |
| SC-WH-006 | Web: an Admin adds a webhook on Settings → Webhooks, sends a test event and reads the log; a Member opens the page | The secret shows once with a verification snippet, a non-HTTPS URL is refused, the log shows each delivery's result with Send again; the Member sees only a notice and no list is loaded; 0 axe violations | E | FR-WH-01, FR-WH-03 | apps/web/e2e/webhook-settings.spec.ts, apps/web/src/lib/webhooks.test.ts |

## ANL — Analytics

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-ANL-001 | A seeded dataset including empty days is aggregated | Pre-computed metrics equal raw-data calculations | I | FR-ANL-01 | packages/db/test/daily-metrics.acceptance.test.ts |
| SC-ANL-002 | Backfill runs twice; incremental rows are deliberately corrupted, then reconciliation runs | Same rows after both backfills; reconciliation fixes the drift | I | FR-ANL-01 | apps/api/test/analytics/daily-metrics.acceptance.test.ts |
| SC-ANL-007 | A run finishes, then the minute sweep runs twice; a running run, an old run and a deleted project's run exist | The first sweep rebuilds today's rows with the new run; the second changes nothing; the others are ignored | I | FR-ANL-01 | apps/api/test/analytics/daily-metrics-refresh.acceptance.test.ts |
| SC-ANL-008 | Daily analytics are requested for a range with missing days, for one branch, with bad ranges, and for a deleted, foreign or unknown project | One point per UTC day with run and test pass rates and zeros for missing days; the branch's own rows; 400 VALIDATION_ERROR; 404 | U, I | FR-ANL-01 | packages/shared/src/api/analytics.test.ts, apps/api/test/analytics/daily-analytics-route.acceptance.test.ts |
| SC-ANL-009 | A run's final update commits after a refresh has read its day; separately, a counted run is deleted | The next refresh counts the late run, then is quiet; the deleted run causes no rebuild | I | FR-ANL-01 | apps/api/test/analytics/daily-metrics-race.acceptance.test.ts |
| SC-ANL-003 | Trend charts are opened with range and branch filters in both themes | Correct data; a data-table alternative exists; no axe violations | E | FR-ANL-02 | apps/web/e2e/analytics.spec.ts |
| SC-ANL-004 | Leaderboards are computed with tied values | Correct ranking with deterministic tie-breaks | I | FR-ANL-03 | apps/api/test/analytics/leaderboards-route.acceptance.test.ts |
| SC-ANL-005 | MTTR trend and branch comparison are computed for a known dataset | Values match hand-calculated expectations | I | FR-ANL-04 | packages/shared/src/api/analytics.test.ts, apps/api/test/analytics/mttr-branches-route.acceptance.test.ts, apps/web/src/lib/analytics.test.ts, apps/web/e2e/analytics.spec.ts |
| SC-ANL-006 | An export is requested within the cap, above the cap, and for another tenant | Streamed file; rejection with guidance; 404 | I | FR-ANL-05 | apps/api/test/analytics/export-route.acceptance.test.ts, apps/web/src/lib/analytics.test.ts, apps/web/e2e/analytics.spec.ts |

## PLAN — Plan limits & retention

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-PLAN-001 | A Free org creates its 3rd project | 403 `PLAN_LIMIT_REACHED`; the UI shows the upgrade (contact/waitlist) modal | I | FR-PLAN-01 | apps/api/test/projects/projects.acceptance.test.ts (API 403; the upgrade modal lands in S-004) |
| SC-PLAN-002 | A Free org with 2 members and 1 pending invite sends another invite | 403 `PLAN_LIMIT_REACHED` | I | FR-PLAN-01 | apps/api/test/invitations/s006-review.acceptance.test.ts, apps/web/src/lib/members.acceptance.test.ts, apps/web/e2e/members-settings.spec.ts |
| SC-PLAN-003 | The usage endpoint is called before and after the quota is exceeded | Correct used/limit values; the over-quota banner shows | I | FR-PLAN-02, FR-ING-07 | apps/api/test/orgs/usage.acceptance.test.ts, apps/web/src/lib/org-usage.test.ts, apps/web/e2e/quota-banner.spec.ts |
| SC-PLAN-004 | A Free project has `retentionDays = 30` | Effective retention is 7 days; only older raw data is deleted, in chunks; daily aggregates are kept | I | FR-PLAN-03 | apps/api/test/retention/retention.acceptance.test.ts, packages/shared/src/retention.test.ts |

## SEC — Cross-cutting security

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-SEC-001 | Table-driven: every route is called by a user from another org | 404 for each | I | FR-SEC-01 | apps/api/test/orgs/tenant-context.acceptance.test.ts (org routes); apps/api/test/projects/project-tenant-context.acceptance.test.ts (project routes); apps/api/test/security/tenant-isolation-audit.acceptance.test.ts (full app); apps/api/test/security/s009a-review.acceptance.test.ts |
| SC-SEC-002 | Table-driven: every route is called with each role below its minimum | 403 for each | I | FR-SEC-01, FR-ORG-09 | apps/api/test/orgs/tenant-context.acceptance.test.ts (org routes); apps/api/test/projects/project-tenant-context.acceptance.test.ts (project routes); apps/api/test/security/tenant-isolation-audit.acceptance.test.ts (full app); apps/api/test/security/s009a-review.acceptance.test.ts |
| SC-SEC-003 | A route is registered without an entry in the isolation table | The meta-test fails | U | FR-SEC-01 | apps/api/test/orgs/tenant-context.acceptance.test.ts; apps/api/test/projects/project-tenant-context.acceptance.test.ts; apps/api/test/projects/s002-review.acceptance.test.ts; apps/api/test/security/tenant-isolation-audit.acceptance.test.ts; apps/api/test/security/s009a-review.acceptance.test.ts |
| SC-SEC-004 | The tenant client runs `findUnique` on a tenant model, a create with a foreign `projectId`, and `findMany` without a filter | Throws; throws; the scope is injected | U | FR-SEC-02 | packages/db/test/tenant-client.int.test.ts; packages/db/test/run-storage.acceptance.test.ts; packages/db/test/run-tenant-client.int.test.ts; apps/api/test/security/tenant-isolation-audit.acceptance.test.ts; apps/api/test/security/s009a-review.acceptance.test.ts; packages/db/test/test-result-storage.acceptance.test.ts; packages/db/test/test-result-tenant-client.int.test.ts |
| SC-SEC-005 | API and web responses are inspected; a request comes from a foreign origin | JSON headers, per-document CSP nonce and HSTS are present. Only the configured origin gets credentialed CORS. The web app hydrates and navigates under CSP | I | FR-SEC-03 | apps/api/test/security/web-api-security.acceptance.test.ts, apps/web/e2e/security-headers.spec.ts |
| SC-SEC-006 | Login, refresh, and ingest requests are logged | Logs redact passwords, tokens, cookies, API keys, and the web proxy credential | I | FR-SEC-04 | apps/api/test/security/audit-and-logging.acceptance.test.ts; apps/api/test/security/s009a-review.acceptance.test.ts; apps/api/test/log-redaction.test.ts; apps/api/test/security/s009b-resilience.int.test.ts |
| SC-SEC-007 | Role change, key create/revoke, project delete, and ownership transfer occur | One `AuditEvent` each, with actor and target | I | FR-SEC-04 | apps/api/test/security/audit-and-logging.acceptance.test.ts; apps/api/test/security/s009a-review.acceptance.test.ts |
| SC-SEC-008 | `<script>`, `javascript:` links, and ANSI escapes appear in test titles, stack traces, and comments | Rendered inert in every view | CT | FR-SEC-05, FR-ANN-02 | `apps/web/e2e/run-detail.spec.ts`, `apps/web/e2e/flaky-tests.spec.ts`, `apps/web/e2e/test-case-search.spec.ts`, `apps/web/src/components/AnnotationFeedView.test.tsx` |
| SC-SEC-009 | Webhook URLs targeting 127.0.0.1, 10.0.0.0/8, 169.254.169.254, `[::1]`, a DNS-rebinding host, or a redirect to a private IP | All blocked | I | FR-WH-04 | apps/api/test/webhooks/webhook-sender.test.ts |
| SC-SEC-010 | A CSV export contains a cell beginning with `=`, `+`, `-`, or `@` | The cell is prefixed with `'` | U | FR-QUA-07, FR-ANL-05 | `apps/api/test/lib/csv.test.ts` |
| SC-SEC-011 | A dependency with a high-severity advisory or a committed secret is introduced | CI fails (`npm audit --audit-level=high`, gitleaks) | U | FR-SEC-06 | apps/api/test/ci-security-gates.test.ts |
| SC-SEC-012 | One authenticated user exceeds the REST budget across API instances, or the shared store is unavailable | Over-budget requests return 429 with `Retry-After`, other users keep their own budgets, and requests continue with logging during the outage | I | FR-AUTH-09 | apps/api/test/security/web-api-security.acceptance.test.ts, apps/api/test/security/s009b-resilience.int.test.ts, apps/api/test/security/redis-policies.contract.test.ts |

## UX — Design system, states, accessibility

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-UX-001 | The component catalog is rendered in both themes | Every primitive appears; no axe critical/serious violations; visual snapshots match | E | FR-UX-01 | apps/web/e2e/catalog.spec.ts |
| SC-UX-002 | The page loads with a dark system preference | The first paint uses dark tokens (no flash) | E | FR-UX-02 | apps/web/e2e/catalog.spec.ts |
| SC-UX-003 | The user picks a theme, reloads, then logs in on another device | Choice persists locally and (from P09-S02) across devices | E | FR-UX-02 | apps/web/e2e/catalog.spec.ts |
| SC-UX-004 | Each key screen is forced into loading, empty, error, read-only (Viewer), and plan-limit states | Each state renders as designed in P01-S02 | CT | FR-UX-03 | packages/ui/src/index.test.ts, apps/web/e2e/members-settings.spec.ts, apps/web/e2e/invitation-accept.spec.ts, apps/web/e2e/api-keys-settings.spec.ts, apps/web/src/components/ErrorScreen.test.tsx, apps/web/e2e/not-found.spec.ts |
| SC-UX-005 | Every page is scanned with axe-core in both themes | 0 critical/serious violations | E | FR-UX-04 | apps/web/e2e/catalog.spec.ts, apps/web/e2e/members-settings.spec.ts, apps/web/e2e/invitation-accept.spec.ts, apps/web/e2e/api-keys-settings.spec.ts |
| SC-UX-006 | The quarantine workflow and live run view are used keyboard-only and with a screen reader | Completable; focus visible; live-region announcements are throttled and meaningful | M | FR-UX-04 | — |
| SC-UX-007 | `prefers-reduced-motion: reduce` is set | Non-essential animations are disabled | E | FR-UX-05 | `apps/web/e2e/reduced-motion.spec.ts` |

## OPS — Operations & deployment

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-OPS-001 | `/health` is called with everything up, with the database down, or after boot during a Redis outage | 200 when the database is available, including degraded Redis status during its outage. 503 when the database is down | I | FR-OPS-01 | apps/api/test/health-db.int.test.ts, apps/api/test/security/s009b-resilience.int.test.ts |
| SC-OPS-002 | Login through the web origin's `/api` proxy, then refresh the session | Cookies are first-party on the web origin, and a refresh updates them | E | FR-OPS-02 | apps/web/e2e/proxy-rewrite.spec.ts |
| SC-OPS-003 | The API starts with `RUN_WORKERS_IN_PROCESS=true`, then with `false` | Jobs are processed in-process; with `false`, no workers start | I | FR-OPS-02 | apps/api/test/ci-pipeline.test.ts |
| SC-OPS-004 | Redis is flushed (non-persistent free tier) and the API restarts | Repeatable jobs are re-registered exactly once | C | FR-OPS-03 | apps/api/test/queues.contract.test.ts |
| SC-OPS-005 | The scenario catalog marks a scenario automated with no matching `[SC-*]` test title | The traceability check fails CI | U | FR-OPS-04 | apps/api/test/ci-pipeline.test.ts |
| SC-OPS-006 | Paid profile: restore drill and alert test | Database restores to a branch; downtime, error, queue, and worker alerts fire | M | FR-OPS-05 | — |
| SC-OPS-007 | PR is opened or push to main occurs | GitHub Actions CI workflow triggers verify and e2e jobs with service containers | I | FR-OPS-04 | apps/api/test/ci-pipeline.test.ts |
| SC-OPS-008 | Commit merges to main | Staging deployment workflow runs Prisma migrations and triggers Render deployment | M | FR-OPS-04 | apps/api/test/ci-pipeline.test.ts |

## PERF — Non-functional (master plan §10)

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-PERF-001 | 10,000 results are ingested as 10 × 1,000 batches (local/CI infrastructure) | Persisted in under 5 s | P | FR-ING-09 | `apps/api/test/ingest/ingest-throughput.int.test.ts` |
| SC-PERF-002 | 100 clients (P05-S06), then 1,000 per instance (P10-S03), receive `run:progress` | p95 publish-to-receive latency under 200 ms | P | FR-RT-07 | `apps/api/test/realtime/progress-latency.contract.test.ts`, [opt-in HTTP fanout](ingest-fanout.md) |
| SC-PERF-003 | 1,000 concurrent WebSocket connections are held on one gateway instance for 10 minutes | Stable memory and CPU; no disconnect storms | P | FR-RT-07 | `apps/api/test/realtime/connection-soak.soak.test.ts` |
| SC-PERF-004 | 1,000 concurrent requests hit read endpoints | p95 under 300 ms | P | NFR §10 | — |
| SC-PERF-005 | The dashboard initial load is measured (p75) | LCP under 2.0 s | P | NFR §10 | — |

## E2E — Critical journeys

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-E2E-001 | **Golden path:** sign up → verify → create org and project → create API key → run the example Playwright suite with the reporter | Results appear live while the suite runs. CI uses a test mailbox; the ≤ 10-minute new-user exercise with hosted email still needs staging verification. | E | FR-ORG-06, FR-REP-01, FR-GTM-02 | apps/web/e2e/reporter-journey.spec.ts |
| SC-E2E-002 | **Live collaboration:** two browsers (two members) watch the same run | Both show identical live state with no duplicate rows | E | FR-DASH-01, FR-RT-03 | apps/web/e2e/reporter-journey.spec.ts |
| SC-E2E-003 | **Triage lifecycle:** test detected flaky → quarantined → assigned → commented (seen live by the other user) → SLA warning (fake clock) → resolved | Every step visible to both users; notification received; audit trail complete | E | FR-FLK-05, FR-QUA-01, FR-QUA-02, FR-ANN-05, FR-NOT-02 | `apps/web/e2e/reporter-journey.spec.ts` |
| SC-E2E-004 | **Invitation:** an Admin invites → the invitee signs up and verifies → accepts | Invitee sees the org's projects with the invited role, and nothing more | E | FR-ORG-07 | apps/web/e2e/invitation-accept.spec.ts |
| SC-E2E-005 | **Notification delivery:** @mention and SLA escalation | In-app notifications plus emails (test transport), according to preferences | E | FR-NOT-02, FR-NOT-03 | `apps/web/e2e/reporter-journey.spec.ts` |

## GTM — Public site & docs

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-GTM-001 | Lighthouse runs on the landing page (mobile and desktop) | Performance, Accessibility, and SEO ≥ 95; LCP under 1.5 s | P | FR-GTM-01 | — |
| SC-GTM-002 | A first-time user follows the quickstart (timed) | First live run within 10 minutes | M | FR-GTM-02 | — |
| SC-GTM-003 | Documentation snippets and examples run in CI; the OpenAPI spec is compared with registered routes | All snippets pass; no undocumented or stale routes | I | FR-GTM-03 | [Ingestion routes and examples](../../apps/api/test/ingest/openapi.int.test.ts) · partial, live CI guides pending |
| SC-GTM-004 | Public and app pages are crawled; analytics payloads are inspected | Unique meta on public pages; app pages `noindex`; analytics events contain no PII | I | FR-GTM-04 | — |

## DEV — Developer tooling & quality gates

| ID | Given / When | Then | Level | FR | Automated by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| SC-DEV-001 | ESLint flat config runs across all workspaces (`npm run lint`) | 0 errors and 0 warnings with type-aware rules enabled | U | FR-DEV-01 | apps/api/test/dev-tooling.test.ts |
| SC-DEV-002 | Code attempts forbidden imports (web importing db, shared importing server code or node built-ins, prisma imported outside packages/db, cross-package relative paths) | ESLint boundary rules reject the imports with explicit architectural guidance | U | FR-DEV-01 | apps/api/test/dev-tooling.test.ts |
| SC-DEV-003 | Prettier check (`npm run format:check`) runs across the repository | All matched files adhere to formatting rules without ESLint conflicts | U | FR-DEV-01 | apps/api/test/dev-tooling.test.ts |
| SC-DEV-004 | TypeScript compiler runs typecheck across all workspaces (`npm run typecheck`) | 0 compiler errors under strict, noUncheckedIndexedAccess, and noImplicitOverride | U | FR-DEV-01 | apps/api/test/dev-tooling.test.ts |
| SC-DEV-005 | Git commit is created with Husky pre-commit and commit-msg hooks | `lint-staged` auto-fixes staged files and `commitlint` validates conventional commit formats and monorepo scopes | U | FR-DEV-01 | apps/api/test/dev-tooling.test.ts |
| SC-DEV-006 | Developer opens monorepo in VS Code | Workspace settings and extension recommendations configure auto-formatting on save and recommended tooling | M | FR-DEV-01 | apps/api/test/dev-tooling.test.ts |

