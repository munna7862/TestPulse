# S-051: Open a quarantine and write its first audit entry together

Milestone: P06-S02 · FR-QUA-01/02 · SC-QUA-017/018.

When a contributor opens a quarantine, the scoped service revalidates the case, live project, actor and optional eligible assignee. It keeps one open quarantine, derives the due date from project settings, and records ACTIVE, the opening actor and timestamp, and the case flag in one transaction. An audit failure, a duplicate or a refused request leaves all writes unchanged.

The case write serializes competing opens. All quarantine mutation follow-ups must use the same case-first lock order. Protect quarantine collections and ownership in the tenant client; use project-scoped delegates and scalar IDs rather than nesting writes under other models.

No new route, scheduling, reporter/Socket.IO behavior or UI yet. HTTP authorization tests and after-commit event delivery remain FR-QUA-01 follow-ups. Existing SC-QUA-014 covers atomic audit behavior of later transitions beyond opening.

Contracts: master plan §§5.1–5.2, 6, 7 and P06-S02 tasks 2–6.
