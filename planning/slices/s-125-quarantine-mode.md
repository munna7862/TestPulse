# S-125: Opt-in non-blocking quarantine mode (Playwright)

Milestone: P04-S05 · FR-REP-08 · PRD §6.

- New reporter option `quarantineMode: "non-blocking"` (or `TESTPULSE_QUARANTINE_MODE=non-blocking`). Default stays
  advisory: the exit code is unchanged and the quarantine list is never read.
- In non-blocking mode the reporter reads `GET /ingest/quarantined-tests` once at run start. At `onEnd`, a failed run
  passes in Playwright only if every final failure's fingerprint is in that list and no error happened outside a
  test. An unreadable list fails open to advisory. Stored results and the completion outcome stay `failed`.

Acceptance: SC-REP-010, SC-REP-012.
Not yet: the "CI unblocked by quarantine" run badge (needs the reporter to tell the API), Vitest support.
