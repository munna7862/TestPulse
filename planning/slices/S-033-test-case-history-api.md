# S-033: Read a test case and its recent outcomes

Milestone: test case investigation · Scope: P04-S04 foundation for P05-S05

## Outcome

A project member can fetch an individual test case and its recent outcomes, with an optional
exact branch filter. The future timeline can link to the existing run and failure-detail routes.

## Acceptance criteria

- A Viewer can read the case's metadata in their project. Nonmembers cannot read it, and selecting
  another project does not reveal the case, even if the caller can read both projects.
- History returns at most 20 outcomes by default, up to 100 when requested. Results are ordered by
  recording time, then by ID descending, with exact branch matching. Known cases without results
  return an empty array; invalid filters are rejected.
- Case metadata includes a reference to the most recent failed result if present. Neither endpoint
  contains failure text or stack traces; those still require the existing result-detail request.

## Non-goals and evidence

No browser view, per-test search, flaky score computation, or high-volume performance claim.
[REST conventions](../../docs/api/rest-api.md) · FR-QRY-03 ·
[SC-QRY-004](../../apps/api/test/test-cases/history.acceptance.test.ts).
