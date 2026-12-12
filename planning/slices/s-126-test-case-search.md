# S-126: Test case search page

Milestone: P04-S04 follow-up (NOW.md "remaining search") · FR-QRY-04.

- New page `/o/:org/p/:project/tests` lists the project's test cases from `GET /projects/:projectId/test-cases` with
  title search and filters for latest result, flaky state, quarantine and label. Filters live in the page URL, so a
  reload or shared link restores them; invalid values in the URL are dropped.
- Each row links to the test case page and shows latest result, flaky state, quarantine and labels. Cursor pages with
  Previous and Next; changing filters starts again at page 1.
- Test Runs gets a "Search test cases" link beside the flaky and quarantine links.
- SC-QRY-005's existing API acceptance test is now listed in the scenario catalog.

Acceptance: SC-QRY-005, SC-QRY-006 (new).
Not yet: suite filter control, label suggestions in the filter.
