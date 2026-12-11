# S-093: Quarantine health strip on the dashboard

Milestone: P06-S05 task 7 · FR-QUA-06 · builds on S-092.

- The quarantine dashboard shows a "Quarantine health" section above the filters with: open, escalated and overdue counts, mean time to resolve, the share resolved within SLA, and the share of closed quarantines resolved rather than dismissed.
- Means read in words ("under 1 hour", "5 hours", "4.2 days"); rates are whole percentages. When nothing has been resolved, the values read "—" with a plain sentence, never 0.
- The strip reloads with the lists after a bulk change. A failed read shows its own message and retry button and leaves the lists usable. Losing access (401/403/404) hides the project like the other dashboard reads.
- Viewer+. Light and dark themes pass axe.

Acceptance: SC-QUA-074 (client and formatting), SC-QUA-075 (values and empty state, axe), SC-QUA-076 (failure and access loss).
Out of scope: trends and per-branch MTTR (P08-S04).
