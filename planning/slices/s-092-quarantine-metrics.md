# S-092: Quarantine health metrics endpoint

Milestone: P06-S05 task 6 · FR-QUA-06.

- `GET /api/v1/projects/:projectId/quarantines/metrics` (Viewer+) returns, for one live project: open count, open records carrying the escalated and overdue markers, resolved and dismissed counts, MTTR, mean time to dismissal, resolution rate and the share of resolved records closed within their SLA.
- MTTR is the mean `closedAt − createdAt` over RESOLVED records only (glossary). Dismissed records are reported separately and never change MTTR.
- With no data a mean or rate is `null`, never `0` (SC-QUA-012). Counts are plain integers. Rates are fractions rounded to four decimals.
- Deleted, foreign and unknown projects all answer 404. Anonymous calls answer 401. The raw SQL repeats the tenant boundary with a project/org join.
- One read in a repeatable-read tenant transaction, so the counts agree with each other.

Acceptance: SC-QUA-012 (pure summary), SC-QUA-072 (route values, empty project), SC-QUA-073 (scope).
Out of scope: the dashboard health strip (P06-S05 task 7), trends over time (P08-S04).
