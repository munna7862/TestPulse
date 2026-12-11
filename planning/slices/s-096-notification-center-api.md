# S-096: Notification center API

Milestone: P07-S01 tasks 5–6 · FR-NOT-02. Builds on S-094 storage.

- `GET /api/v1/notifications`: the signed-in user's notifications, newest first, cursor-paginated with an `id` tiebreak, filterable by `orgId` and `unread=true`. `meta.unreadCount` drives the bell badge.
- `POST /api/v1/notifications/read` (`{ ids }`, 1–100) and `POST /api/v1/notifications/read-all` (optional `{ orgId }`) set `readAt` once and return `{ updated }`.
- Scope for every route: `userId` = caller, the org is live and the caller is still a member. Ids outside that scope are skipped, never reported, so nothing reveals another user's notification.
- Routes are listed as `auth-user` non-tenant routes; the POSTs require the same-origin CSRF check.

Acceptance: SC-NOT-010, SC-NOT-011. Not yet: bell UI, real-time `notification:new`, cleanup job.
