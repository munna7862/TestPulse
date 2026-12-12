# S-121: Test case labels API

Milestone: P06-S03 task 5 · FR-ANN-04.

- `PUT /projects/:projectId/test-cases/:testCaseId/labels` (Member and up) replaces a case's labels: up to 20, each
  trimmed to 1–50 characters with no control characters, repeats dropped in the given order. The role is rechecked
  inside the transaction; another project's case is 404.
- `GET /projects/:projectId/labels` (Viewer and up) returns labels in use for autocomplete, read from the 500 most
  recently changed labeled cases, filtered by an optional case-insensitive `q`, sorted, at most 50.
- The existing `label` filter on the test case list now has labels to match.

Acceptance: SC-ANN-005.
Not yet: the label editor on the test case page (next slice), live label updates for other viewers (FR-ANN-05).
