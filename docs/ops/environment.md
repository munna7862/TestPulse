# Environment Variable Catalog

> **Sprint:** P01-S03 (draft) → finalized in P02-S05. Every variable is validated at startup with Zod (`packages/shared/src/env/*` schemas, with server-only schemas living in each app). Missing or invalid values fail fast with a readable message.
> **Never commit real values.** `.env.example` files contain placeholders only. Local `.env` files are git-ignored.

Legend: **W** = apps/web, **A** = apps/api (server and in-process workers), **T** = tests/CI, **S** = secret.

## Core

| Variable | Used by | Example / default | Notes |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | W A | `development` | |
| `DEPLOYMENT_PROFILE` | W A | `free` | `free` \| `paid` (master plan §4.4) |
| `DATABASE_URL` (S) | A | `postgresql://…-pooler…/testpulse?sslmode=require` | Pooled; runtime client via `@prisma/adapter-pg` |
| `DIRECT_URL` (S) | A T | `postgresql://…/testpulse?sslmode=require` | Direct; used by `prisma.config.ts` for migrations |
| `DATABASE_URL_TEST` (S) | T | `postgresql://postgres:postgres@localhost:5432/testpulse_test` | Schema-per-worker test harness |
| `REDIS_URL` (S) | A T | `redis://localhost:6379` | Required for production auth and `test:contract`. Local API runs can use in-memory rate limits |
| `RUN_WORKERS_IN_PROCESS` | A | `true` (free) | Start BullMQ workers inside the API process |
| `PORT` | A | `4000` | Render injects it |
| `LOG_LEVEL` | A | `info` | pino |

## URLs & origins

| Variable | Used by | Example | Notes |
| :--- | :--- | :--- | :--- |
| `WEB_ORIGIN` | A | `https://testpulse-staging.vercel.app` | CORS and CSRF allow-list; OAuth redirects |
| `APP_URL` | A | `https://testpulse-staging.vercel.app` | Base URL for verification and password-reset email links; defaults to `WEB_ORIGIN` |
| `API_PUBLIC_URL` | A | `https://testpulse-api.onrender.com` | Used in dashboard links for the reporter and GitHub summaries |
| `API_INTERNAL_URL` | W | `https://testpulse-api.onrender.com` | Server runtime target of the `/api/:path*` forwarding route. Verified client addresses require HTTPS |
| `NEXT_PUBLIC_SOCKET_URL` | W | `https://testpulse-api.onrender.com` | Direct WebSocket endpoint (ticket auth) |
| `NEXT_PUBLIC_APP_URL` | W | `https://testpulse-staging.vercel.app` | Canonical URLs, OG tags |
| `TRUST_PROXY` | A | `1` | Proxies allowed to set X-Forwarded-For: `false`, a hop count (`1` = Render's load balancer only), or comma-separated trusted IPs/CIDRs. `true` is rejected at startup because it lets clients spoof their IP |

## Auth & secrets

| Variable | Used by | Notes |
| :--- | :--- | :--- |
| `JWT_ACCESS_SECRET` (S) | A | ≥ 32 random bytes; rotate in P10-S06 |
| `JWT_REFRESH_SECRET` (S) | A | ≥ 32 random bytes (refresh tokens are opaque and stored hashed; this secret pepper-hashes them) |
| `COOKIE_DOMAIN` | A | Unset in the free profile (host-only). Paid profile per ADR-005 |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (S) | A | OAuth; both required to enable Google. Setup: [oauth-setup.md](oauth-setup.md) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` (S) | A | OAuth; both required to enable GitHub |
| `OAUTH_REDIRECT_BASE_URL` | A | Optional. Origin used to build provider callback URLs; defaults to `WEB_ORIGIN` (same-origin `/api` proxy) |
| `OAUTH_PROVIDER_TIMEOUT_MS` | A | Default `10000`. Bound for each outbound provider call |
| `OAUTH_RATE_LIMIT_PER_MINUTE` | A | Default `30`. Per-IP limit for OAuth start/callback |
| `AUTH_RATE_LIMIT_LOGIN_PER_MINUTE` | A | Default `10`. Password logins per IP per minute (security model §5) |
| `AUTH_RATE_LIMIT_LOGIN_PER_EMAIL_PER_15_MIN` | A | Default `5`. Password logins per account per 15 minutes, from any IP |
| `AUTH_RATE_LIMIT_RECOVERY_PER_HOUR` | A | Default `20`. Register, resend, forgot/reset and verify-email requests per IP per hour |
| `AUTH_RATE_LIMIT_RECOVERY_PER_EMAIL_PER_HOUR` | A | Default `5`. Register, resend and forgot requests per email per hour |
| `AUTH_GENERIC_RESPONSE_MIN_MS` | A | Default `250` (`0` when `NODE_ENV=test`). Minimum time for register/resend/forgot responses so timing cannot reveal accounts (ADR-005 §9) |
| `WEB_PROXY_SHARED_SECRET` (S) | W A | Matching server-only values on Vercel and Render. Generate from at least 32 random bytes and encode as base64url. Without a verified assertion, API IP limits use `request.ip` under `TRUST_PROXY`. See [ADR-008](../architecture/adr-008-verified-web-proxy.md) |
| `WEBHOOK_SECRET_ENCRYPTION_KEY` (S) | A | 32 random bytes encoded as base64 (`openssl rand -base64 32`). Encrypts webhook signing secrets with AES-256-GCM. Unset outside production uses a fixed dev key; unset in production means webhooks can't be created and secrets can't be rotated (503). Workers need the same value to sign deliveries; without it they don't send webhooks. Changing it makes existing webhook secrets unreadable (deliveries fail with a message to rotate), so rotate each webhook's secret afterwards |
| `UNSUBSCRIBE_SIGNING_SECRET` (S) | A | At least 32 characters. HMAC for one-click unsubscribe links, which do not expire; rotating it retires every link. Unset outside production uses a fixed dev value; unset in production means no link verifies |

## Email

| Variable | Used by | Notes |
| :--- | :--- | :--- |
| `MAIL_TRANSPORT` | A | `console` (default) \| `resend`. `console` prints mail to stdout and withholds links in production. `file` and `smtp` are planned and not accepted yet |
| `MAIL_FROM` | A | Required for `resend`, e.g. `TestPulse <noreply@…>`; the domain must be verified in Resend |
| `RESEND_API_KEY` (S) | A | Required for `resend` |
| `MAIL_PROVIDER_TIMEOUT_MS` | A | Default `10000`. Upper bound for one call to the mail provider |

Notification email (quarantine updates, comment mentions) is sent only when it can be delivered and unsubscribed from: in production that needs `MAIL_TRANSPORT=resend`, `UNSUBSCRIBE_SIGNING_SECRET` and `APP_URL`; outside production the console mailer prints it. Only notifications from the last 24 hours are emailed, so turning it on never sends a backlog.
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (S) | A | Planned for `MAIL_TRANSPORT=smtp`; not read yet |

## Observability

| Variable | Used by | Notes |
| :--- | :--- | :--- |
| `SENTRY_DSN` (S) | A | Not read yet: error tracking is deferred until the first real staging deploy (see `task.md`) |
| `NEXT_PUBLIC_SENTRY_DSN` | W | Public by design |
| `SENTRY_ENVIRONMENT` | W A | `local` \| `ci` \| `staging` \| `production` |
| `GIT_COMMIT_SHA` | W A | Release tagging; shown short in `/health` |

## Reporter (customer CI, documented in P04-S05)

| Variable | Notes |
| :--- | :--- |
| `TESTPULSE_API_KEY` | Required; store as a CI secret |
| `TESTPULSE_API_URL` | Set the TestPulse API origin for the Playwright reporter until a default public API endpoint is configured |
| `TESTPULSE_RUN_ID` | Overrides the detected `externalRunId` |
| `TESTPULSE_DISABLED` | `1` disables the reporter |
| `TESTPULSE_QUARANTINE_MODE` | `advisory` (default) \| `non-blocking` (Playwright) |
