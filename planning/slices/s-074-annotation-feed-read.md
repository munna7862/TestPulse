# S-074: Read a test case’s comment feed

Milestone: P06-S03 · FR-ANN-01 · SC-ANN-011/012/013.

- A Viewer can read a live test case's non-deleted annotations newest first, with stable ID ties and a bounded cursor.
- A different case, sibling project, foreign organization, or invalid cursor never returns another feed. Recheck project and membership in the same snapshot as the read.
- Return literal comment text, timestamps, scoped active-member display names, and a requester-ownership flag. Do not expose author IDs, emails, or mention targets.

Contracts: master plan §§5/7, REST annotation list, P06-S03 task 2. Read only; no mutating routes, rendering, mentions, or delivery.
