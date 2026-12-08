# Now

Current focus for agent sessions. Keep it under ~40 lines; history lives in git and `task.md`.

## Now
- [S-019 dashboard run list](slices/S-019-dashboard-runs.md) uses the project run API in the Runs page. S-018 run details merged in [PR #38](https://github.com/munna7862/TestPulse/pull/38).

## Next
- Connect run detail and live updates, then prove the reporter-to-dashboard journey.

## Later
- Prove the first live run locally, then reproduce it on staging. S-009b merged in [PR #29](https://github.com/munna7862/TestPulse/pull/29).

## Owner actions outstanding
- Before hosted verification, configure `STAGING_DIRECT_URL`, `RENDER_DEPLOY_HOOK_URL`, and `STAGING_API_URL` for the Deploy Staging workflow.
- Tick Step 2 and G4, G5, G7 in `task.md` (PRs #11 and #12 merged with green checks); agents do not mark `[x]`.
- Choose and configure an email provider (G9) before real users touch staging.
