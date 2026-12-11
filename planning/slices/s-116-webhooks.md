# S-116: Stored webhooks with encrypted secrets

Milestone: P07-S05 tasks 1 and 2 · FR-WH-01.

- `Webhook` model and migration (master plan §5): URL, subscribed event types, active flag and the signing secret encrypted with AES-256-GCM under `WEBHOOK_SECRET_ENCRYPTION_KEY`. The ciphertext is bound to its project, so a copied value doesn't decrypt elsewhere.
- Admin-only routes under `/api/v1/projects/:projectId/webhooks`: list, create (returns the `whsec_` secret once, `no-store`), edit URL, events or active, delete, and rotate the secret. Every change writes an audit event without the secret. At most 10 webhooks per project.
- URLs must be HTTPS with a public domain name: no credentials, IP literals or local names (`localhost`, `.local`, `.internal`). Delivery will check resolved addresses again at connect time.
- Without the key in production, create and rotate return 503 and the rest keeps working; development uses a fixed dev key.

Acceptance: SC-WH-001 (API). Not yet: delivery, signing, SSRF connect checks, retries, delivery log, test event and the settings UI (tasks 3 to 8).
