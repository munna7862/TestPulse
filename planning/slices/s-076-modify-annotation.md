# S-076: Edit and remove test case comments

Milestone: P06-S03 · FR-ANN-01 · SC-ANN-002.

- A Member or higher role can edit or soft-delete their own comment. Admins and Owners may remove other comments but may not edit their text.
- Resolve the live actor, case and comment in the same scoped transaction. Wrong scope and removed rows are indistinguishable from missing rows. Concurrent edits cannot resurrect deleted comments.
- Edits set the edit timestamp without changing author, creation date or mention data. Soft-deleted comments are excluded from the read feed.

Contracts: master plan §§5–7 and P06-S03 task 2. No UI, mention resolution, or new events.
