# S-118: Webhook events, auto-disable and the delivery log

Milestone: P07-S05 tasks 3 (fan-out), 5 (auto-disable) and 6 · FR-WH-02, FR-WH-03.

- Fan-out: the run, flaky and quarantine domain event receivers queue a delivery for each active webhook subscribed to
  the type, in the same transaction as the event's receipt. Event IDs are derived from the type and the source row, so
  a retried job never makes a second event. Payloads carry identifiers, names and counts; quarantine reasons, notes and
  people stay out. Flaky recoveries are not sent.
- Auto-disable: `Webhook.consecutiveFailures` counts failed attempts in a row; the 20th turns the webhook off and adds an
  in-app notification for the org's owners and admins. A delivered attempt, or turning the webhook back on, resets it.
- Delivery log: `GET …/webhooks/:webhookId/deliveries` (newest first, cursor pages) and
  `POST …/deliveries/:deliveryId/redeliver` (finished deliveries only). The daily cleanup deletes deliveries older than
  30 days.

Acceptance: SC-WH-002 (subscribed only, once), SC-WH-003 (auto-disable), SC-WH-004 (log and redeliver).
Not yet: the settings page (task 8). The log keeps the last attempt's result, not every attempt.
