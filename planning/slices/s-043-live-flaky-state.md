# S-043: Refresh flaky-test views on state changes

Milestone: P06-S01 · Risk: medium (project and case scope)
Covers FR-FLK-05 and browser presentation of SC-FLK-009.

When an authorized project event reports a flaky state transition, the ranking and any matching open test case shall refetch authoritative REST data. While rejoining, the existing project connection catches up without trusting events as snapshots. Invalid, duplicate, and unrelated events shall not trigger updates. If project access is revoked, hide protected details and stop watching until access is checked again.

No changes to scoring, query APIs, run event semantics, or quarantine. Contracts: docs/api/realtime-events.md and the shared flaky-state event schema.

Targeted socket unit coverage and Chromium coverage exercise ranking, case detail, event filtering, and revocation. Required GitHub jobs are the full gate.
