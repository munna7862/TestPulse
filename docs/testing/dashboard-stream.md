# Live dashboard stream acceptance (SC-DASH-001)

An isolated, opt-in Chromium performance journey measures the actual run detail page against 10 × 1,000 unique synthetic passing results. The fixture uses the real API, a versioned Redis publisher/project socket, migrated PostgreSQL and an IPC-only synthetic mailbox. No real account, API key or deployment is used. Input is generated in test code; no API routes are intercepted.

## Run it

Use a fresh disposable database named `testpulse_test` and a private Redis instance, both on loopback. These examples are synthetic credentials for a disposable PostgreSQL test database. Set the following variables in the test shell (PowerShell uses `$env:NAME = "value"`); never point this fixture at an existing workspace or staging:

| Variable | Value |
| --- | --- |
| `DATABASE_URL`, `DIRECT_URL` | `postgresql://postgres:postgres@127.0.0.1:5432/testpulse_test` |
| `REDIS_URL` | `redis://127.0.0.1:6379` |
| `API_INTERNAL_URL`, `NEXT_PUBLIC_SOCKET_URL` | `http://127.0.0.1:4000` |
| `NEXT_PUBLIC_APP_URL`, `WEB_ORIGIN` | `http://127.0.0.1:3000` |
| `NODE_ENV` | `test` |
| `TESTPULSE_DASHBOARD_STREAM` | `1` |

Run from the repository root with Node 24, after the isolated services start:

```sh
npm ci
npx playwright install chromium
npm run db:migrate
npm run build
npm run test:e2e -w @testpulse/web -- --config playwright.dashboard.config.ts --fail-on-flaky-tests
```

The GitHub Actions **Live dashboard stream** workflow provides the same disposable infrastructure and runs at the exact PR head. Same-repository PRs touching the benchmark, configuration or its acceptance docs run the job automatically; it can also be manually dispatched. Fork PRs do not start the disposable hosted service job. The normal CI suite does not run this timing experiment. Both benchmark and negative-control tests have retries disabled and disable trace, screenshot and video recording.

## Measurement window

1. Start an authenticated run with expected count 10,000. Open its canonical run detail and wait for the genuine project-subscribe acknowledgement and empty running count.
2. Arm a Long Tasks observer and continuous animation-frame sampling in the visible document. Send the first 1,000-result batch and wait for the rendered count. Use keyboard load-more to load 125 rows and assert windowing (fewer than 100 mounted results, at least one).
3. Keep that window open for the remaining nine sequential batches without artificial pacing. Check every accepted response, all ten real schema-valid progress events and all 10,000 distinct expected titles/case IDs in the correct project/run. Check the final visible counters and list without a reload, and validate the mounted distinct title/link-ID pairs against the genuine delivered first and last batch. Sample the mounted row count on animation frames throughout the windowed portion. A disconnected/rejoined socket, navigation, hidden document or missing frame sampling invalidates the test.
4. Keep measuring through a 500 ms settle and two animation frames; drain pending observer records. Every observed task overlapping the interval must be at most 200 ms. The negative-control page deliberately blocks for 250 ms and must be rejected by the identical threshold predicate.

Read the JSON lines `[dashboard-negative-control]` and `[SC-DASH-001]` in the job output. They report actual browser version, count, mounted rows and maximum observed mounted rows across windowed frame samples, measurement duration, long-task count/max/p95, frame count/gap max/p95 and individual HTTP request times. A zero long-task count means the supported observer saw no ≥50 ms task; the reported max/p95 are then zero, not a sub-50 ms estimate. Frame gaps and HTTP duration are diagnostic (scheduler, browser paint, backend processing and host load may all affect them). No frame-gap or HTTP threshold is substituted for the 200 ms long-task gate.

This is a bounded run with an intentional interaction after the first batch, not a sustained or cross-environment load claim. The virtualized view loads a subset of the 10,000 persisted results; it does not eagerly render or fetch all rows. The outcome is browser-observed main-thread responsiveness in that Chromium run, not a guarantee of INP, every operating-system stall, web accessibility conformance, production or other-device latency. SC-PERF-001/002 and existing realtime soak checks are separate and unchanged.

## Verified baseline

[GitHub Actions run 53015140628](https://github.com/munna7862/TestPulse/actions/runs/53015140628), exact benchmark commit `fe0b25810b5f87b32789b9ed4d3984c2875dacf3`: Chromium 153.0.8010.12, Node 24.24.0, PostgreSQL 16.14 and Redis 7.2.7, 2/2 tests passed without retries. The intentionally blocking input task was recorded as 251 ms, and the real 10,000-result stream produced no observed long tasks (≥50 ms). Maximum sampled mounted rows: 11 across 158 windowed frame samples. Measurement interval 3,240.2 ms; 195 frames, frame-gap max 22.1 ms and p95 18.2 ms. These are observations for that exact controlled run, not a performance guarantee. Subsequent runs must independently satisfy the same acceptance gate.
