# S-095: Route quarantine SLA events to in-app notifications

Milestone: P07-S01 tasks 2–3 (SLA part) · FR-NOT-01. Builds on S-094 storage.

- When the worker receives `quarantine.sla_warning`, `quarantine.sla_escalated` or `quarantine.overdue`, it writes the notifications in the same tenant transaction as the existing delivery receipt, so a failed attempt retries both and a delivered receipt stops late duplicates.
- Default routing table: warning → assignee; escalated and overdue → assignee plus org owners and admins (roles are org-level in v1, so "project admins" are org admins).
- Recipients are re-read as current members of the event's org, so a removed assignee or another org's admin is never notified.
- Dedupe key `<quarantineId>:<event type>` with the `(userId, dedupeKey)` unique key and `skipDuplicates`.
- Text holds the test title and project name only, never the quarantine reason or notes; `linkPath` opens the quarantine detail page.

Acceptance: SC-NOT-001 and SC-NOT-002 for SLA events. Not yet: lifecycle and mention routing, `notification:new` real-time emission, API and UI.
