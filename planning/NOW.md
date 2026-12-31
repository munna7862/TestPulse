# Now

**Status: Retired (2026-12-31).** Active development has moved to [TriageLine](https://github.com/munna7862/TriageLine) (a serverless Playwright triage package with no database, Redis, or hosting). This repository is kept as a read-only reference; selected stateless helpers may be ported to TriageLine.

Historical slice details are in git; the [master plan](master/TestPulse_Master_Plan.md) and [feature catalog](../docs/product/feature-catalog.md) remain as the record of what was built. The [implementation checklist](../task.md) is out of date.

## Merged and CI-tested

- [PR #51](https://github.com/munna7862/TestPulse/pull/51) exercises the built Playwright reporter through live progress, completed run history and failure detail against migrated PostgreSQL and Redis. [PR #52](https://github.com/munna7862/TestPulse/pull/52) verifies a second authenticated member sees live progress. Both use a test mailbox.
- [PR #54](https://github.com/munna7862/TestPulse/pull/54) adds test case history; [PR #68](https://github.com/munna7862/TestPulse/pull/68) displays saved evidence behind flaky classifications.
- [PR #80](https://github.com/munna7862/TestPulse/pull/80) adds scoped read-only quarantine detail and audit. [PR #81](https://github.com/munna7862/TestPulse/pull/81), [PR #82](https://github.com/munna7862/TestPulse/pull/82), and [PR #83](https://github.com/munna7862/TestPulse/pull/83) add opening, assignment and investigation, and resolution or dismissal from the individual test case.

- [Live dashboard stream acceptance](../docs/testing/dashboard-stream.md) (FR-DASH-01 / SC-DASH-001) proves the bounded 10,000-result synthetic run through authenticated ingestion, real Redis progress events and the virtualized Chromium view, with no observed Long Task over 200 ms. Not a production or cross-device latency guarantee.

## Unfinished when retired

113 of the 122 features in the [feature catalog](../docs/product/feature-catalog.md) were completed and 2 were deferred past the MVP (FR-NOT-07, FR-ANL-06). The remaining 7 were not pursued before retirement:

- **Reporter on npm:** publish with provenance (FR-REP-09).
- **Accessibility:** a manual screen-reader pass (FR-UX-04).
- **Production:** a paid environment with backups, alerts and a restore drill (FR-OPS-05).
- **Go to market:** landing page, docs portal with a timed quickstart, CI guide validation and API explorer, and privacy-first analytics (FR-GTM-01 to 04).

## Hosted verification

The [staging workflow](../.github/workflows/deploy-staging.yml) checks that the deployed API serves the expected commit. As of 2026-12-28 it stops at its required-secret check, before any migration or deployment: the repository secrets `STAGING_DIRECT_URL` and `RENDER_DEPLOY_HOOK_URL` are not set ([run](https://github.com/munna7862/TestPulse/actions/runs/52304548960)). Hosted reporter-to-dashboard onboarding and real email delivery need separate validation.
