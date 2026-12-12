# S-136: Over-quota banner

Milestone: P04-S06 (web half) · FR-PLAN-02. Builds on S-135.

- Every page in the signed-in app reads `GET /orgs/:orgId/usage` for the active org and shows a banner above the page
  content when the monthly run quota is at 80% or more ("used 450 of 500 test runs this month") and a stronger one when
  it is used up ("New runs are refused until January 1 (UTC).").
- Unlimited plans, orgs under 80% and failed reads show nothing, so a usage outage never blocks a page. The read is
  cached for a minute and not retried.

Acceptance: SC-PLAN-003 (with S-135).
Not yet: a usage card for members and projects on a settings page, and an upgrade link (v1 has no payment flow).
