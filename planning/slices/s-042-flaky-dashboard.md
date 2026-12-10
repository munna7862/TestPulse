# S-042: Browse ranked flaky tests

Milestone: P06-S01 · Appetite: 1 session · Risk: medium (project scope and access loss)
Covers FR-FLK-05 and browser presentation of SC-FLK-010.

## Outcome
Project viewers can open the ranked list from Test Runs, browse pages, and open a case’s execution history.

## Acceptance criteria (EARS)
- When viewing Test Runs for a project, the page shall link to that project's flaky-tests list.
- When opening the list, it shall use the project in the URL and display API order, flaky state, score, and a case-history link.
- While a page loads, the prior page's rows shall not be shown. If access is denied, the list shall not retain rows or cursors. Empty pages and recoverable errors shall have distinct messages.

## Contracts and non-goals
UX information architecture: scoped `/flaky` page. Existing viewer endpoint, cursor and case-history route only. No scoring changes, state subscriptions, or quarantine actions.

## Evidence
Targeted `apps/web/e2e/flaky-tests.spec.ts` covers project scope, cursor navigation, denial, empty/retry states, and light/dark accessibility. Required GitHub jobs are the full pre-merge gate.
