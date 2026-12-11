# S-094: Notification storage

Milestone: P07-S01 task 1 · FR-NOT-01.

- Add `Notification` per master plan §5: `orgId`, optional `projectId`, `userId`, `type`, `title`, `body`, `linkPath`, `readAt`, plus `dedupeKey` (`eventId:type`).
- `(userId, dedupeKey)` is unique, so a retried router job cannot notify the same person twice for one event.
- Indexes: `(userId, readAt, createdAt)` for the unread badge, `(orgId, userId, createdAt, id)` for the org-filtered list, `(projectId)` for project purge.
- Org-scoped through the tenant client (already classified). Reads must also filter by the current user (schema doc note 2).
- Purging the project, the recipient or the organization removes its notifications.

Acceptance: SC-NOT-008, SC-NOT-009. No router, API or UI yet.
