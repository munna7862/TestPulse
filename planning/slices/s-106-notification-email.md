# S-106: Email notifications

Milestone: P07-S02 tasks 1, 3 and 5 · FR-NOT-03, FR-NOT-04. Builds on S-103 (Resend), S-104 and S-105 (unsubscribe).

- `Notification.emailHandledAt` marks a notification once its email was sent or deliberately skipped. The minute sweep queues `notification.email` jobs (job id per notification) for unhandled quarantine and mention notifications from the last 24 hours, so turning email on never mails a backlog.
- The sender rechecks the notification in its organization and skips it for good when it was read, the recipient left or was deleted, or they unsubscribed from its category. Otherwise it sends the title, body and an absolute link, a footer unsubscribe link to the web page, and `List-Unsubscribe` / `List-Unsubscribe-Post` headers for one-click.
- A failed send throws, so BullMQ retries with backoff and the sweep re-queues it. Resend gets `Idempotency-Key: notification-email/<id>`, so a retry after a lost acknowledgement is delivered once.
- Email is on only where it can be delivered and unsubscribed from: Resend plus `UNSUBSCRIBE_SIGNING_SECRET` and `APP_URL` in production, or the console mailer elsewhere. Security email never reads unsubscribes.

Acceptance: SC-NOT-004, SC-NOT-005, SC-NOT-019. Not yet: React Email/MJML templates, the dev preview route, delivery logging with provider message ids and bounce handling, per-project preferences (P07-S03).
