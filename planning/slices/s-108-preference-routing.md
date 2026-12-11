# S-108: Route notifications by preference

Milestone: P07-S03 task 3 · FR-NOT-05. Builds on S-107.

- The three notification routers (quarantine lifecycle, SLA, mentions) pass the rows they are about to write through `applyNotificationPreferences`, which reads each recipient's choice for that type in that project. No choice means both channels.
- Both channels off: no row. Bell off, email on: the row is kept with `inApp = false`, so the bell list, unread count, mark-read and live push skip it while the email sweep still sends it. Email off: `emailHandledAt` is set at once, so the sweep never picks it up.
- The daily cleanup also removes email-only rows older than 90 days, since nobody can read them.
- Security email (verification, reset, invitations) never goes through notifications, so preferences cannot turn it off.

Acceptance: SC-NOT-021. Not yet: project defaults (task 5) and digests (task 4).
