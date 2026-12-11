# S-098: Route quarantine opened and closed events to the assignee

Milestone: P07-S01 task 3 (quarantine created/closed → assignee) · FR-NOT-01. Builds on S-095.

- `quarantine.created` and `quarantine.closed` write the assignee's notification in the same tenant transaction as the existing delivery receipt.
- Nobody is told about their own action: when the assignee opened or closed the quarantine, no notification is written. An assignee who left the org gets nothing.
- Dedupe key `<transition id>:<event type>`. Text holds the test title, project name and the outcome (resolved or dismissed), never the reason or closing note.
- The SLA router and this one share one context reader so both links and text stay consistent.

Acceptance: SC-NOT-001 and SC-NOT-002 for lifecycle events.
