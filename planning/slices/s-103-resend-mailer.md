# S-103: Send account email through Resend

Milestone: P07-S02 (email transport) · FR-NOT-03 · task.md G9. Independent of the notification slices.

- `MAIL_TRANSPORT` accepts `console` (default) or `resend`. With `resend`, `RESEND_API_KEY` and `MAIL_FROM` are required at startup, so a half-configured deploy fails fast instead of dropping mail.
- `ResendMailer` implements the existing `Mailer` interface (verification, password reset, invitation) with one HTTPS call to the Resend API through `fetch`, bounded by `MAIL_PROVIDER_TIMEOUT_MS`. No new npm dependency.
- Each message has a plain-text and an HTML part. Names, org names and links are HTML-escaped.
- A refused or unreachable provider raises `MailDeliveryError` with the status only: never the API key, the response body or the link. The auth and invitation services already log background mail failures without failing the request.
- The production "no mail transport" warning now only appears when the console transport is in use.

Acceptance: SC-NOT-016. Not yet: queued email with retries and idempotency (SC-NOT-004), notification email templates and preferences, `file` and `smtp` transports. G9 stays open until Resend secrets are set on staging.
