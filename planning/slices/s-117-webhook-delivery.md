# S-117: Signed webhook delivery with a network guard

Milestone: P07-S05 tasks 3 (signing and headers), 4, 5 (retries) and 7 · FR-WH-02, FR-WH-03.

- `WebhookDelivery` model: one row per event and webhook, used as the outbox (status, attempt, next attempt time,
  last response code, latency and error). The payload stays on the row so retries and redelivery resend it unchanged.
- Signing: `X-TestPulse-Signature: v1=<hex HMAC-SHA256 of "<timestamp>.<body>">` with `X-TestPulse-Event`,
  `X-TestPulse-Delivery` and `X-TestPulse-Timestamp`.
- Sender: HTTPS only, every resolved address must be public at connect time (DNS rebinding), no redirects, 10 second
  limit, 16 KB response cap. No new dependencies.
- Worker: a `webhooks` queue (so slow endpoints never hold up domain events) and the minute sweep enqueue due rows; an
  attempt claims its row first; 5 attempts with waits of 1 minute, 5 minutes, 30 minutes and 2 hours.
- `POST /api/v1/projects/:projectId/webhooks/:webhookId/test` (Admin+): queues a signed `webhook.test` delivery.

Acceptance: SC-WH-005 (network guard), SC-WH-002 signature part, SC-WH-003 retry part, SC-WH-004 test event part.
Not yet: event fan-out, auto-disable after 20 failures, delivery log and redeliver, the settings UI.
