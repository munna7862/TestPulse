# S-119: Webhook settings page

Milestone: P07-S05 task 8 · FR-WH-01, FR-WH-03.

- `/settings/webhooks` (new **Webhooks** tab): owners and admins list the project's webhooks, add one (HTTPS URL and
  events, checked in the browser before the API call), copy the signing secret once with a Node.js verification
  snippet, turn a webhook off or on, send a test event, rotate the secret and delete it, each risky step behind a
  confirmation.
- Each webhook opens its latest 20 deliveries with a one-line result and **Send again** for finished ones while the
  webhook is on. Members and viewers see a notice and the page loads nothing.
- The auto-disable notification now links to `/settings/webhooks`.

Acceptance: SC-WH-006 (E2E with axe, plus unit tests for the helpers).
Not yet: editing a webhook's URL or events in place (delete and add again), paging past the latest 20 deliveries.
