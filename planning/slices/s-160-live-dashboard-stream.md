# S-160: Measure live run responsiveness against a real 10,000-result stream

Milestone: P05-S03 · FR-DASH-01 · SC-DASH-001 · risk: timing sensitivity on shared infrastructure.

## Outcome

An opt-in, isolated production-build Chromium journey measures the live run detail view while a real authenticated HTTP ingestion workload passes through PostgreSQL, Redis and the actual project socket. The result distinguishes browser-visible stalls from backend ingestion latency.

## Acceptance criteria

- Start the measurement on a visible canonical run detail page with an empty running run, after a fresh project join acknowledgement. Observe real events and intermediate rendered progress, then ingest 10 batches of 1,000 separate results.
- After the first batch, exercise load-more with the real API until more than 100 rows are loaded; assert a bounded DOM list in windowed mode and verify the mounted real title/case-ID links against delivered first-batch events. Send the remaining nine batches sequentially, without artificial pacing, while that windowed view remains open.
- Every batch response is successful and reports the exact cumulative count. The same subscribed socket receives ten unique, schema-valid, correct-project/-run progress events, with exactly the expected titles and distinct case IDs. Disconnect/rejoin, navigation, visibility loss and missing events invalidate the measurement. Final rendered progress and windowed list are verified without a reload, including genuine last-batch links; frame sampling records maximum mounted rows from the first windowed render through the remaining stream.
- Use a continuous Chromium Long Tasks observer from before the first POST through the final render and a bounded settle; collect any task overlapping the interval, including pending records. Require support, active visible document and observed animation frames. No measured task may exceed 200 ms (SC-DASH-001). Report task count, maximum and p95, diagnostic animation-frame gaps and elapsed time. An independent disposable page with a >200 ms busy task must fail the same threshold predicate.
- Dedicated path-triggered same-repository CI uses the exact commit and no retries; release evidence requires both measured tests to execute successfully (a skipped job is not acceptance). Protect isolated services: loopback origins, disposable database name, synthetic mail recipients, no credentials in captures or logs.

## Non-goals

No new runtime route, synthetic socket shortcut, changed gate, continuous-capacity or cross-environment claim; no general INP/WCAG or actual production latency guarantee. This is a bounded ten-batch workload with a first-batch pagination interaction, not all 10,000 DOM rows at once, and not SC-PERF-001/002.

## Contracts and tests

Master plan §4.2 ingestion, §4.3/6 realtime, §10 performance; unchanged. Reuse reporter fixture and real public API. `apps/web/e2e/dashboard-stream.spec.ts` is the performance acceptance test. Keep normal Playwright CI intact and run the separate opt-in job at the exact reviewed head.
