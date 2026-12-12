# S-122: Label editor on the test case page

Milestone: P06-S03 task 5 · FR-ANN-04.

- The Labels row on the test case page lists applied labels as chips. Members and up get a remove button on each chip
  and an input with suggestions from labels already used in the project (`GET /projects/:projectId/labels`).
- Adding trims the label and refuses blanks, repeats, labels over 50 characters, control characters and a 21st label
  with a message before any request. Each change saves the whole list with `PUT .../labels` and updates the cached
  case summary, so the page does not reload its history.
- Viewers see the same comma-separated list as before, with no edit controls.

Acceptance: SC-ANN-005 (UI half; the API half landed in S-121).
Not yet: live label updates for other viewers (FR-ANN-05), a label filter control on the test case list.
