# S-110: Project notification defaults

Milestone: P07-S03 task 5 (API) · FR-NOT-05. Builds on S-107 to S-109.

- New `ProjectNotificationDefault` model: one row per project per notification type, set by Admin+ (`notificationDefaults.manage`). No row means the built-in default (both channels).
- `GET /api/v1/projects/:projectId/notification-defaults` (any member) and `PUT` (Admin+) use the same shape as member preferences.
- Resolution everywhere is: the member's own choice, else the project default, else the built-in default. The member preferences API shows project defaults for types the member has not chosen, and routing follows the same order.

Acceptance: SC-NOT-006, SC-NOT-023. Not yet: an admin screen for the defaults; digests and the hourly cap (tasks 4 and 6).
