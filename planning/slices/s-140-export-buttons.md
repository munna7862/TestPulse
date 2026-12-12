# S-140: Analytics export downloads

Milestone: P08-S04 tasks 4 to 6 (web half) · FR-ANL-05. Builds on S-134 and S-138.

- The analytics page gets an Export section with four downloads: daily totals and per-test daily rows, each as CSV or
  JSON. Each covers the range the page shows; daily totals also follow the branch filter, and the per-test export covers
  all branches, as the API does.
- The file is fetched with the session cookie, saved under the server's `Content-Disposition` name (a dated fallback when
  that is missing or unsafe), and the object URL is released after the download starts. Only one download runs at a
  time.
- A refusal above the 100,000 row cap (413) asks for a shorter range; a lost project says access is gone; any other
  failure offers a retry.

Acceptance: SC-ANL-006 (web half).
Not yet: exports of the leaderboard, MTTR and branch comparison views.
