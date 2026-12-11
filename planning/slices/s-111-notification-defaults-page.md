# S-111: Project defaults on the notification settings page

Milestone: P07-S03 task 5 (web) · FR-NOT-05. Builds on S-109 and S-110.

- Admins and owners see a second card, Project defaults, under their own settings on `/settings/notifications`. It uses the same table, reading and saving `…/notification-defaults`.
- Saving the defaults reloads the member's own view, since types they haven't chosen follow the defaults.
- Members and viewers don't see the card; the API refuses their changes anyway.

Acceptance: SC-NOT-024.
