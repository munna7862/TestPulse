# S-109: Notification settings page

Milestone: P07-S03 task 2 (web) · FR-NOT-05. Builds on S-107 and S-108.

- New `/settings/notifications` page, linked from the settings tabs. For the active project it lists every notification type in plain words with an In app and an Email checkbox, loaded from `GET …/notification-preferences`.
- Save sends only the types that changed (`PUT`), confirms in a status line, and stays disabled until something changes. A failed load shows one message with Try again; a failed save says so and keeps the choices.
- The page says that account email (password resets, invitations) always arrives.

Acceptance: SC-NOT-022. Not yet: project defaults for admins (task 5).
