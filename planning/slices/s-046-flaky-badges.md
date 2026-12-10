# S-046: Identify flaky cases independently of run outcomes

Milestone: P06-S01 · Covers FR-FLK-05 and SC-FLK-015.

When someone views run results, a suspected or confirmed case is flagged even if that run passed. A result that passed on retry is labeled separately. Stable or older results without case classification get no flaky case badge. The same labels and visual component appear in rankings and case detail.

Project-scoped result queries carry the existing case state through the existing relation projection. The state is current when the query runs; no new query per row, historical state, reasons, schema migration, or new subscriptions.

Acceptance coverage exercises the real result routes and the Chromium run-detail page (light/dark accessibility). Existing case and ranking journeys remain targeted regressions.
