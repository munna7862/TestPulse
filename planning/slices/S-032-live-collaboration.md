# S-032: Verify two members see the same run live

Milestone: M1 First live run · Risk: medium (independent sessions and timing)

## Outcome

An owner and an invited Viewer watch the same reporter run in separate Chromium contexts.
The real Redis-backed gateway delivers updates to both, and neither dashboard shows duplicate rows.

## Acceptance criteria

- The first account creates the workspace and invites a second, independently verified account as a Viewer.
  The invitation and verification paths use the existing local IPC mailbox and real API routes.
- While the reporter is held after the first result, both clients receive a real progress message and
  show the same single running row with the same count and run link, without reloads.
- After reporter completion, both active panels clear. Each history has exactly one row for the run,
  and both detail pages show the same two unique results and the expected error.

## Scope

[SC-E2E-002](../../docs/testing/scenario-catalog.md), FR-DASH-01 and FR-RT-03.
Extends [the existing real reporter journey](../../apps/web/e2e/reporter-journey.spec.ts).
No production changes, new endpoints, staged email, provider configuration or deployment.
