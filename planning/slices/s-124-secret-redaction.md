# S-124: Optional secret redaction in the reporter

Milestone: P04-S05 task 6 · FR-REP-07.

- Truncation and ANSI stripping move into `packages/reporter/src/sanitize.ts` unchanged.
- New opt-in `redactSecrets` option (or `TESTPULSE_REDACT_SECRETS=1`) replaces common secret patterns in error
  messages and stack traces with `[REDACTED]`: GitHub, GitLab, npm, Slack, Stripe, AWS and TestPulse keys, JWTs,
  `Bearer`/`Basic` values and passwords in URLs. Redaction runs after ANSI stripping and before truncation.

Acceptance: SC-REP-009.
Not yet: redaction in the Vitest reporter (FR-REP-02 is not built), custom patterns.
