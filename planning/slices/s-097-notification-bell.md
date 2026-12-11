# S-097: Notification bell

Milestone: P07-S01 tasks 4, 5 and 7 · FR-NOT-02. Builds on S-096 API.

- Replace the header's placeholder bell with `NotificationBell`: an unread badge (capped at 9+, count in the button's accessible name), a menu of the latest 10 notifications with unread ones marked, and plain ages.
- Opening a notification marks it read and follows its `linkPath`; only in-app paths are followed.
- Mark all read clears the badge. Loading, empty ("You’re all caught up.") and error-with-retry states.
- The list refreshes every minute until real-time `notification:new` lands in a later slice.

Acceptance: SC-NOT-012, SC-NOT-013. Not yet: real-time push, full `/notifications` page, cleanup job.
