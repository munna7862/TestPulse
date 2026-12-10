# Now

Current focus for agent sessions. Keep it under ~40 lines; history lives in git and `task.md`.

## Now
- [S-020 run details](slices/S-020-run-detail.md) merged in [PR #40](https://github.com/munna7862/TestPulse/pull/40).
- [S-021 realtime tickets](slices/S-021-realtime-ticket.md) merged in [PR #41](https://github.com/munna7862/TestPulse/pull/41).
- [S-022 realtime gateway](slices/S-022-realtime-gateway.md) merged in [PR #42](https://github.com/munna7862/TestPulse/pull/42).
- [S-023 shared project access](slices/S-023-shared-project-access.md) merged in [PR #43](https://github.com/munna7862/TestPulse/pull/43).
- [S-024 access version](slices/S-024-realtime-access-version.md) merged in [PR #44](https://github.com/munna7862/TestPulse/pull/44).
- [S-025 versioned project rooms](slices/S-025-versioned-project-rooms.md) merged in [PR #45](https://github.com/munna7862/TestPulse/pull/45).

## Next
- [S-026 cross-gateway contract](slices/S-026-cross-gateway-redis.md) merged in [PR #46](https://github.com/munna7862/TestPulse/pull/46).
- [S-027 dashboard catch-up](slices/S-027-browser-run-catch-up.md) merged in [PR #47](https://github.com/munna7862/TestPulse/pull/47).
- [S-028 live run detail](slices/S-028-live-run-detail.md) merged in [PR #48](https://github.com/munna7862/TestPulse/pull/48).
- [S-029 polling fallback](slices/S-029-realtime-polling.md) merged in [PR #49](https://github.com/munna7862/TestPulse/pull/49).
- [S-030 Running now](slices/S-030-running-now.md) merged in [PR #50](https://github.com/munna7862/TestPulse/pull/50).
- [S-031 reporter journey](slices/S-031-reporter-dashboard-journey.md) merged in [PR #51](https://github.com/munna7862/TestPulse/pull/51).
- [S-032 live collaboration](slices/S-032-live-collaboration.md) merged in [PR #52](https://github.com/munna7862/TestPulse/pull/52).
- [S-033 test case history API](slices/S-033-test-case-history-api.md) merged in [PR #53](https://github.com/munna7862/TestPulse/pull/53).
- [S-034 test case timeline](slices/S-034-test-case-timeline.md) merged in [PR #54](https://github.com/munna7862/TestPulse/pull/54).
- [S-035 test case search API](slices/S-035-test-case-search-api.md) merged in [PR #55](https://github.com/munna7862/TestPulse/pull/55).
- [S-036 flaky scoring](slices/S-036-flaky-score.md) merged in [PR #56](https://github.com/munna7862/TestPulse/pull/56).
- [S-037 finalized-run scoring](slices/S-037-finalized-run-flaky-analysis.md) merged in [PR #57](https://github.com/munna7862/TestPulse/pull/57).
- [S-038 scoring recovery](slices/S-038-durable-flaky-analysis.md) merged in [PR #58](https://github.com/munna7862/TestPulse/pull/58).
- [S-039 flaky state-change outbox](slices/S-039-flaky-state-change-outbox.md) merged in [PR #59](https://github.com/munna7862/TestPulse/pull/59).
- [S-040 flaky delivery](slices/S-040-flaky-event-delivery.md) merged in [PR #60](https://github.com/munna7862/TestPulse/pull/60).
- [S-041 flaky test ranking](slices/S-041-ranked-flaky-tests.md) exposes paginated scores to project viewers.

## Later
- Prove the first live run locally, then reproduce it on staging. S-009b merged in [PR #29](https://github.com/munna7862/TestPulse/pull/29).

## Owner actions outstanding
- Before hosted verification, configure `STAGING_DIRECT_URL`, `RENDER_DEPLOY_HOOK_URL`, and `STAGING_API_URL` for the Deploy Staging workflow.
- Tick Step 2 and G4, G5, G7 in `task.md` (PRs #11 and #12 merged with green checks); agents do not mark `[x]`.
- Choose and configure an email provider (G9) before real users touch staging.
