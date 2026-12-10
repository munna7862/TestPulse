# S-041: List a project's flaky tests by score

Milestone: P06-S01 · FR-FLK-05 · SC-FLK-010

A Viewer can page through the current confirmed and suspected flaky cases for one project.
The list starts with the highest score, uses immutable case ID as the tie-break, and returns
the case and suite metadata needed to open its execution history.

- Stable cases do not appear. Recorded scores and state, rather than the most recent result
  alone, determine whether a case is listed.
- Page size defaults to 25 and caps at 100. A keyset can continue even if the prior row is
  gone; score changes can move rows, so refresh the first page for a fresh ranking.
- Unauthenticated and non-member requests receive 401 and 404 respectively. A cursor
  is only a position in the current project's result set, not a resource reference.

Master plan §§5 and 7; REST contract P06-S01. Evidence: SC-FLK-010 PostgreSQL acceptance.
No migrations, dashboard edits, extra filters, or performance claim in this slice.
