# S-149: Reporter resilience evidence

Milestone: P04-S05 · FR-REP-06.

- Test-only. `packages/reporter/test/cold-start.test.ts` runs the session on a fake clock (request timeouts included):
  the first API call takes 45 s while the suite runs for 30 s. Every result is buffered and delivered once the API
  answers, and the run completes 15 s after the suite, inside the default 30 s final-flush timeout. A cold start longer
  than that timeout ends at the timeout with one warning and no results sent.
- `packages/reporter/test/session.test.ts` adds the unreachable, 500, 429 and 401 cases: each finishes without a run,
  with bounded attempts and exactly one warning. The process exit status is already covered by the Playwright
  acceptance test.
- No reporter source changes were needed.

Acceptance: SC-REP-006, SC-REP-007 (SC-REP-008 was already automated).
