# S-075: Post a test case comment

Milestone: P06-S03 · FR-ANN-01 · SC-ANN-001.

- A Member or higher role on a live project can post a nonblank comment of at most 5,000 characters to a test case in that project. Store literal text and derive the author from the authenticated membership.
- If the caller lacks membership, or the case is outside the project, return 404. A Viewer cannot post (403).
- After commit, publish the canonical project-room event with annotation, case and author IDs only. If realtime delivery fails, the successful write remains visible in the feed.

Contracts: master plan §§5–7, P06-S03 tasks 2–3 and 6. No edit, delete, mention resolution, or rendering.
