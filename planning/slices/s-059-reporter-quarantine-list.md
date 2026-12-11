# S-059: List open quarantine fingerprints for reporters

Milestone: P06-S02 · FR-REP-08 · SC-QUA-035/036.

The ingestion key's own project can read its ACTIVE and INVESTIGATING fingerprints using the documented `GET /api/v1/ingest/quarantined-tests` response `{ identifiers, generatedAt }`. Only actual open records count, even if a stale boolean remains. No input can select another project, and responses contain no notes or case metadata. Order is stable and the response is not shared-cacheable. Missing/revoked/expired/deleted-scope keys use the existing ingestion auth failures and rate limits.

Verify on real migrations through the HTTP entry point. No reporter behavior, UI, or run status changes in this slice.
