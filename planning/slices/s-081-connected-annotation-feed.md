# S-081: Connected test case comment feed and composer

P06-S03 · FR-ANN-01/03/05.

- Load the case-scoped feed with bounded cursor pages and fail closed on access loss. Viewer sees the feed but no post controls.
- Member+ may submit a bounded comment and optionally select up to 20 teammates using the current workspace member list. Typed text never implicitly addresses a person.
- Show a pending comment immediately; a failed write rolls back only the optimistic item, retains the draft, and clearly asks the user to retry. Successful creation resets pagination to the newest page and refetches; never auto-retry writes.
- Integrate with test-case detail only after the label editor's coordinated handoff. Verify the actual browser journey, keyboard operation and both themes.
