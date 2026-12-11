# S-104: One-click email unsubscribe

Milestone: P07-S02 task 5 (signed one-click unsubscribe per category) · FR-NOT-04. Comes before any notification email is sent, so the first one can carry a working link.

- New global table `EmailUnsubscribe (userId, category)`, cascading with the user. Categories are `quarantine` and `mentions`; security email (verification, reset, invitations) has none and is always sent.
- Tokens are `v1.<userId>.<category>.<HMAC-SHA256>` signed with `UNSUBSCRIBE_SIGNING_SECRET`. They do not expire; rotating the secret retires every link. Comparison is constant-time. Production without the secret verifies nothing.
- `GET /api/v1/unsubscribe?token=` only checks the link, because mail scanners open links. `POST` records it, from JSON or the RFC 8058 `List-Unsubscribe=One-Click` form body that mail clients send. Repeats are idempotent. A valid link for a deleted account answers the same and stores nothing.
- Per-IP rate limit shared with the recovery limit setting.

Acceptance: SC-NOT-017. Not yet: the web confirmation page, the `List-Unsubscribe` headers on outgoing mail, and honoring unsubscribes when notification email is sent (next slice).
