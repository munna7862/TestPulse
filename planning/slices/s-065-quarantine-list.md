# S-065: Read the quarantine dashboard list

Milestone: P06-S04 · FR-QUA-03 · SC-QUA-052/053/054.

- A project Viewer can list quarantines with a bounded cursor in newest-first order, including tied creation timestamps. A sibling project, a different organization, and soft-deleted projects do not leak data.
- Exact status and assignee filters combine with SLA marker filters. An invalid or out-of-result cursor does not return a page. Rows carry status, test identity, assignee, and timestamps, not notes or actor profiles.

Contracts: master plan §§5 and 7, REST quarantine listing, P06-S04 tasks 1–5. API only, no dashboard, bulk actions, SLA job, or migrations.
