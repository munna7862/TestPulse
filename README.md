# TestPulse

> [!WARNING]
> **TestPulse is retired (2026-12-31).** Active development has moved to **[TriageLine](https://github.com/munna7862/TriageLine)**.
>
> TestPulse required a hosted API, PostgreSQL, Redis, accounts, and ongoing server operations. **TriageLine** takes the core triage workflow in a zero-infrastructure direction: a single Playwright npm package with no server, database, or account, storing history on GitHub Pages.
>
> This repository is kept as a read-only reference. Selected serverless utilities from TestPulse (such as multi-signal flaky scoring, CI metadata detection, secret redaction, and GitHub PR/Check Run helpers) will be carried over to TriageLine where they fit.

[![CI Quality Gate](https://github.com/munna7862/TestPulse/actions/workflows/ci.yml/badge.svg)](https://github.com/munna7862/TestPulse/actions/workflows/ci.yml)

TestPulse is a multi-tenant SaaS for watching test runs live and triaging flaky tests: a CI reporter streams results to a dashboard, tests get a flakiness score, and flaky tests move through a quarantine lifecycle.

## Status

TestPulse is retired and no longer under active development. The sections below record what was merged and tested in CI when work stopped, what remained on the original roadmap, and the hosted staging status.

### Merged and CI-tested

113 of the 122 features in the [feature catalog](docs/product/feature-catalog.md) are done: every scenario linked to them is automated and passing in CI. In short:

- **Accounts and workspaces:** verified email signup, password reset, Google and GitHub sign-in, invitations, organization roles, ownership transfer, plan limits and project-scoped ingestion keys with rate limits.
- **Ingestion and live runs:** the Playwright and Vitest reporters stream results (sharded runs, retries, redaction, run summaries in GitHub job summaries, PR comments and check runs). The live Runs dashboard updates over WebSockets with a polling fallback. Filter test results by status. Above 100 loaded rows, the run page uses a measured scrolling list. Choose **Show all loaded tests** for a full list of the pages fetched so far. The [live dashboard stream acceptance](docs/testing/dashboard-stream.md) checks 10,000 synthetic results through real ingestion in an isolated Chromium run, with windowed rows and no observed main-thread Long Task over 200 ms. 10,000 results in 10 batches are stored in under 5 seconds, and one gateway holds 1,000 live dashboards (checked weekly by a 10-minute soak).
- **Flaky tests:** retry-flake and same-commit signals, a flakiness score with decay, rankings, per-project settings and a “Why flaky?” explanation.
- **Quarantine:** open, assign, investigate, resolve or dismiss with an audit trail; bulk actions; SLA markers at 80, 100 and 200 percent; metrics such as MTTR; and an injection-safe CSV export.
- **Collaboration:** comments with safe Markdown and @mentions, labels, an in-app notification centre, queued email with one-click unsubscribe, per-project preferences, digests and signed webhooks.
- **Analytics and search:** daily metrics, pass-rate and duration trends, leaderboards, MTTR and branch comparison, CSV and JSON exports, and test case search.
- **Accessibility:** axe checks in light and dark themes, reduced motion, and a polite live region for run progress with throttled announcements.
- **Running it:** `npm run local` runs the whole app on one computer, Windows included (see below).

See the [Playwright reporter guide](packages/reporter/README.md) for the workspace package. It is not published to npm yet. For custom reporters, use the [ingestion contract](docs/api/ingestion.md) and [OpenAPI 3.1 reference](docs/api/ingestion.openapi.json).

### Remaining roadmap

- **Publishing:** the reporter on npm with provenance (FR-REP-09).
- **Accessibility:** a screen-reader pass of the quarantine workflow and live run view (FR-UX-04).
- **Production:** a paid environment with backups, alerts and a restore drill (FR-OPS-05).
- **Go to market:** landing page, docs portal with a timed quickstart, live CI guide validation and an interactive API explorer, and privacy-first analytics (FR-GTM-01 to 04).

The [feature catalog](docs/product/feature-catalog.md) has the status of every feature, and the [full roadmap](planning/master/TestPulse_Master_Plan.md) has the plan.

### Hosted staging is separate

Passing PR checks does not verify hosted staging. As of 2026-12-28 the staging workflow stops at its required-secret check, before migrations or deployment, because the secrets `STAGING_DIRECT_URL` and `RENDER_DEPLOY_HOOK_URL` are not set ([run](https://github.com/munna7862/TestPulse/actions/runs/52304548960)). A green [staging workflow](.github/workflows/deploy-staging.yml) checks that the expected API commit responds; real signup email and a hosted Playwright reporter-to-dashboard run need separate verification.

## Tech stack

- **Web**: Next.js 16 (App Router), React 19, Tailwind CSS v4
- **API**: Fastify 5, Zod 4, `@fastify/jwt`, argon2, Arctic (OAuth), BullMQ on Redis (ioredis), Pino
- **Data**: PostgreSQL 16 via Prisma 7; `embedded-postgres` for Docker-free local development
- **Tooling**: TypeScript 6, npm workspaces + Turborepo, ESLint 10, Prettier, Husky, lint-staged, commitlint
- **Tests**: Vitest (unit, integration, real-Redis contract tests), Playwright + axe-core (E2E smoke and accessibility)
- **Runtime**: Node.js 24 LTS (`.nvmrc`)

## Quick start

[Send your first Playwright run](docs/quickstart.md) with the bundled three-test example. For an existing suite, see [GitHub Actions](docs/integrations/github.md), [GitLab CI](docs/integrations/gitlab.md) and [Jenkins](docs/integrations/jenkins.md).

Prerequisites: Node.js 24, npm 10+, Redis 7 (needed for workers and `test:contract`). PostgreSQL is optional locally because `npm run db:start` runs an embedded PostgreSQL 16.

```bash
git clone https://github.com/munna7862/TestPulse.git
cd TestPulse
npm install
cp .env.example .env

npm run db:start      # embedded PostgreSQL on port 5433, keep this terminal open
npm run db:migrate    # in a second terminal
npm run dev           # web on http://localhost:3000, API on http://localhost:4000
```

The API serves auth under `/api/v1/auth`. See `docs/database/local-setup.md` and `docs/ops/environment.md` for every variable.

### Run it on your own computer, no hosting

```bash
npm install
npm run local         # web on http://localhost:3000; Ctrl+C stops everything
```

`npm run local` starts PostgreSQL, Redis (from WSL, `redis-server` or Memurai), the API with its workers and the web app in one terminal, and works on Windows. See [local mode](docs/ops/local-mode.md).

## Project structure

```
apps/
  web/                Next.js app: auth pages, app shell, runs and settings pages, Playwright E2E tests
  api/                Fastify API: auth, OAuth, orgs, projects, tenant-context plugin, BullMQ worker
packages/
  db/                 Prisma schema, migrations, seed, tenant-scoped client, embedded Postgres script
  shared/             Zod schemas, API contracts, env parsing, shared utilities
  ui/                 Shared React components
  reporter/           Playwright reporter for streaming CI results
docs/                 PRD, ADRs, API, database, security, testing and UX docs
planning/             Master plan, 11 phase blueprints, sprints, slices, NOW.md
scripts/              Quality gates: traceability, PR size, audit, skills sync
```

## Tests and CI

```bash
npm run lint                 # ESLint with architecture boundary rules
npm run typecheck
npm run format:check
npm run test                 # Vitest unit and integration tests with coverage
npm run test:contract        # BullMQ and Redis contract tests against a real Redis
npm run test:e2e             # Playwright smoke, auth, OAuth and accessibility tests
npm run check:traceability   # every automated scenario in docs/testing/scenario-catalog.md exists
npm run build
```

`.github/workflows/ci.yml` (CI Quality Gate) runs on pushes and pull requests: PR size budget, lint, typecheck, format, skills sync, traceability, unit and contract tests, production build, dependency audit, Gitleaks secret scan, then a Playwright E2E job against a migrated database.

The staging and keep-alive workflows are separate from the PR quality gate and depend on staging configuration.

## Deployment target

The free-tier profile (until feature complete) is Vercel for the web app, Render for the API and workers, Neon for PostgreSQL and Upstash or Render Key Value for Redis. Details are in `docs/ops/free-tier-deployment.md` and ADR-003.
