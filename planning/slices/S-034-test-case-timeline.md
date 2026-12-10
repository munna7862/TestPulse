# S-034: Follow a test result into its execution history

Milestone: test case investigation · Sprint: P05-S05

## Outcome

Open a test case by its title in a run. See its recent outcomes and durations, filter those
outcomes by exact branch, and open the latest failure without downloading any failure text upfront.

## Acceptance criteria

- The URL resolves the indicated organization and project rather than the selected workspace.
  Breadcrumbs, case metadata, and working run links retain that scope.
- The timeline shows up to 20 recent executions, with a labeled duration chart and all values
  available as text. Filtering, clearing, empty states and retries are usable with a keyboard.
- Failure text and stack load only on request and are rendered as text without terminal styling.
  Access denial removes the protected view rather than leaving stale history or failure text visible.
- Light and dark themes pass axe in the browser journey.

[Wireframe](../../docs/ux/wireframes/04-test-case-detail.md) · FR-DASH-03 ·
[SC-DASH-005](../../apps/web/e2e/run-detail.spec.ts).
Quarantine transitions, annotations, and computed flaky reasons belong to later slices.
