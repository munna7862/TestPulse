# S-154: Daily metrics count runs that commit during a refresh

Milestone: P08-S01 · Appetite: 1 session · Risk: low (one discovery query, no schema change)
Replaces or covers: FR-ANL-01, fixes a gap in S-129

## Outcome
A run whose final update commits while the minute sweep is refreshing its project day is counted by the next sweep.
Today it can stay missing until another run in that project finishes the same day, or the 00:15 UTC reconciliation. A
run last active just before midnight can be timed out after that reconciliation, and then nothing repairs it.

## Cause
`findStaleDailyMetricDays` calls a day stale when `max(updatedAt) >= computedAt`. `updatedAt` is set before the run
commits. If the refresh starts after that but reads before the commit, it misses the run, and the run then looks older
than the refresh. A throwaway probe against embedded Postgres (UTC session) reproduced this 5 out of 5 times: the
refresh after the commit returned 0 and the day's row stayed at `runCount` 1 with 2 finished runs.
Timed-out runs are the most exposed: the reaper runs beside the refresh and nothing updates the run afterwards.

## Acceptance criteria (EARS)
AC1 When a run's final update commits after a refresh of its project day has read the runs, the next refresh shall
rebuild that day and count the run, even though the run's `updatedAt` is older than the day's `computedAt`.
AC2 While no run has finished or changed since the last rebuild, the refresh shall rebuild nothing (SC-ANL-007).
AC3 If a day's row counts more runs than are still stored, then the refresh shall not treat that difference as stale.

## Approach
Keep the timestamp check and add one condition to the same `HAVING`: the day is also stale when it has more finished
runs than its `*` row counted (`count(*) > max(m."runCount")`). In the probe this found the missed day after the commit
and nothing before it. It is enough because a finished run's status, duration and results do not change, so a missed
commit shows up as a higher count. `>` rather than `<>` keeps a deleted run from causing a rebuild that lowers the
recorded count.

Known limit: discovery skips runs whose `lastActivityAt` is over a day before yesterday, and the rebuild does not. A
run with a `finishedAt` over 24 hours ahead of the server (a badly wrong CI clock) can therefore hide one missed
commit. Deleting a counted run from today or yesterday would do the same.

Rejected: an overlap window (`updatedAt >= computedAt - N seconds`) rebuilds unchanged days on each sweep inside the
window, which breaks SC-ANL-007, and still misses a commit slower than N. Running the reaper before the refresh leaves
the same race with the ingest API.

## Non-goals
The `computedAt` time zone fix (merged in PR #183), sweep ordering, the nightly reconciliation, schema
changes.

## Contracts touched (read only these sections)
None changed. No new or changed Zod schemas.

## Risks to test explicitly
- Isolation: no new route; discovery still returns ids only and each rebuild stays in its own tenant transaction.
- Races: the test holds a finishing transaction open across a refresh, then commits it.
- Free-tier profile: same query and rows scanned, two more aggregates.

## Tests written first
`apps/api/test/analytics/daily-metrics-race.acceptance.test.ts` covers AC1 and AC3, and that the sweep is quiet again
afterwards (AC2). New SC ID: SC-ANL-009, added to the scenario and feature catalogs. The existing SC-ANL-007 test is
not edited.

## Done means
Required checks green · claims audit shows no MISSING or STUB · the user merged the PR.
