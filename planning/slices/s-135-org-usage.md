# S-135: Org usage endpoint

Milestone: P04-S06 (API half) · FR-PLAN-02, FR-ING-07.

- `GET /api/v1/orgs/:orgId/usage` (Viewer and up) returns the plan tier, retention days and three meters, each with
  `used` and `limit` (`null` is unlimited): runs this UTC month (with `periodStart` and `resetsAt`), members plus active
  invitations, and live projects.
- Counts match how the limits are enforced: the run counter only counts when `runQuotaMonth` is the current month (ingest
  resets it on the next run), pending invitations count only while unaccepted, unrevoked and unexpired, and soft-deleted
  projects never count. Limits come from `PLAN_LIMITS`.
- Reads go through the tenant client; another org's usage is a 404, like every org route.

Acceptance: SC-PLAN-003 (API half).
Not yet: the over-quota banner and usage card in the web app.
