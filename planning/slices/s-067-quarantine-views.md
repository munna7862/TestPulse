# S-067: Closed quarantines and shareable filters

Milestone: P06-S04 · FR-QUA-03 · SC-QUA-057/058.

- Viewers can toggle between Open (Active, Investigating) and Closed (Resolved, Dismissed), with separately paged groups and links to the test case.
- Status, assignee, escalated and overdue filters are validated and encoded in the URL. View changes retain compatible filters; changed filters restart pagination. Malformed and repeated values never reach the API.
- Assignee options come from the selected workspace; list scope and deny behavior are unchanged. Verify keyboard navigation and both themes.

No mutations, bulk actions, SLA worker, or API changes.
