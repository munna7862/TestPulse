# TestPulse

[![CI Quality Gate](https://github.com/munna7862/TestPulse/actions/workflows/ci.yml/badge.svg)](https://github.com/munna7862/TestPulse/actions/workflows/ci.yml)

TestPulse is a multi-tenant SaaS for watching test runs live and triaging flaky tests: a CI reporter streams results to a dashboard, tests get a flakiness score, and flaky tests move through a quarantine lifecycle.

## Status

TestPulse is still in development. The sections below distinguish what is merged and tested in CI from work on the roadmap and what has been verified on a hosted deployment.

### Merged and CI-tested

- Account and workspace setup: verified email signup, password reset, Google and GitHub sign-in, invitations, organization roles, and project-scoped ingestion keys.
- Playwright ingestion and the live Runs dashboard: the [reporter-to-dashboard test](https://github.com/munna7862/TestPulse/pull/51) covers result delivery, live progress, completed history and failure details against PostgreSQL and Redis. A [two-account test](https://github.com/munna7862/TestPulse/pull/52) covers live delivery to an owner and an invited Viewer. These tests use a test mailbox, not real email delivery.
- [Test case history](https://github.com/munna7862/TestPulse/pull/54), flaky-test rankings and settings, and a [“Why flaky?” explanation](https://github.com/munna7862/TestPulse/pull/68) on individual test cases.
- Quarantine on individual test cases: Viewers can read status and recent activity; Members and above can [open](https://github.com/munna7862/TestPulse/pull/81), [assign and investigate](https://github.com/munna7862/TestPulse/pull/82), and [resolve or dismiss](https://github.com/munna7862/TestPulse/pull/83) a quarantine with a recorded note or reason.

See the [Playwright reporter guide](packages/reporter/README.md) for the workspace package. It is not published to npm.

### Remaining roadmap

Next is live quarantine refresh across sessions. The quarantine dashboard, bulk actions, SLA escalation, comments and labels, notifications, analytics, remaining search and comparison work, and reporter improvements are still ahead. See [current focus](planning/NOW.md) and the [full roadmap](planning/master/TestPulse_Master_Plan.md).

### Hosted staging is separate

Passing PR checks does not verify hosted staging. A [recorded staging run](https://github.com/munna7862/TestPulse/actions/runs/47667063172) stopped at the required-secret check before migrations or deployment. It does not establish what is configured today. A green [staging workflow](.github/workflows/deploy-staging.yml) checks that the expected API commit responds; real signup email and a hosted Playwright reporter-to-dashboard run need separate verification.

## Tech stack

- **Web**: Next.js 16 (App Router), React 19, Tailwind CSS v4
- **API**: Fastify 5, Zod 4, `@fastify/jwt`, argon2, Arctic (OAuth), BullMQ on Redis (ioredis), Pino
- **Data**: PostgreSQL 16 via Prisma 7; `embedded-postgres` for Docker-free local development
- **Tooling**: TypeScript 6, npm workspaces + Turborepo, ESLint 10, Prettier, Husky, lint-staged, commitlint
- **Tests**: Vitest (unit, integration, real-Redis contract tests), Playwright + axe-core (E2E smoke and accessibility)
- **Runtime**: Node.js 24 LTS (`.nvmrc`)

## Quick start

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

`npm run local` starts PostgreSQL, Redis (from Docker, WSL, `redis-server` or Memurai), the API with its workers and the web app in one terminal, and works on Windows. See [local mode](docs/ops/local-mode.md).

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
