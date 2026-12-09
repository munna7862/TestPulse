# S-031: Prove the first live Playwright run

Milestone: M1 First live run · Risk: medium (timing across real services)

## Outcome

A Chromium journey uses fresh signup and verification, a real workspace and a scoped key to prove that
Playwright reporter results appear on the Runs dashboard before the runner exits.

## Acceptance criteria

- Use real API routes and production web UI: create and verify an account, sign in, create a project,
  and generate its ingestion key. The test mail transport sends the token to the browser test over private IPC.
- Run a separate Playwright process using the built reporter. While its second test is deliberately held,
  show the committed first result via a real Redis-backed project connection without reloading the page.
- When the runner finishes with an intentional failure, clear the active panel and show both results
  plus the failure detail through the run-history link.
- The browser accepts the existing unwrapped ticket success body without changing the route contract.
- Only use disposable, loopback PostgreSQL and Redis. No real mail, accounts, deployments or secrets.

## Non-goals

Staging and email-provider verification, a timed human onboarding exercise, workers unrelated to synchronous
result delivery, and two-member collaboration (SC-E2E-002).

## Contracts and evidence

[Ingestion API](../../docs/api/ingestion.md) · [Realtime events](../../docs/api/realtime-events.md) ·
[Browser proof for SC-E2E-001](../../apps/web/e2e/reporter-journey.spec.ts).
