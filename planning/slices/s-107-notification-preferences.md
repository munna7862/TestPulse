# S-107: Notification preferences (storage and API)

Milestone: P07-S03 tasks 1 and 2 (API side) · FR-NOT-05. Builds on S-106.

- New `NotificationPreference` model: one row per member per project per notification type, holding the chosen `channels` (`IN_APP`, `EMAIL`). No row means the defaults (both channels), so a new notification type is on for everyone until they choose.
- `GET /api/v1/projects/:projectId/notification-preferences` lists every tunable type in a fixed order with `isDefault`. `PUT` sets only the listed types and returns the full set. A member changes only their own rows, so read access to the project is enough.
- The route sits under the project-scoped tenant routes instead of the planned `/me/notification-preferences`, because preferences are per project.

Acceptance: SC-NOT-020. Not yet: the router honoring preferences (task 3), the settings page (task 2, web), project defaults (task 5), digests and the hourly cap (tasks 4, 6).
