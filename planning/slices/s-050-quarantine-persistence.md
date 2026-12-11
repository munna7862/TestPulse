# S-050: Persist project-scoped quarantine history

Milestone: P06-S02 · FR-QUA-01/02 · SC-QUA-015/016.

When two writes try to open a quarantine for the same test, PostgreSQL accepts only one across ACTIVE and INVESTIGATING. When a record closes, a new quarantine can coexist with that record and its original history. Cross-project case and transition references fail even if the caller knows both IDs.

Add records and transition rows using composite tenant references and an additive migration. Keep attribution as scalar IDs, as in the audit log, so member removal does not rewrite history. No API, actor/assignee authorization, changes to the case flag, events, backfill, or UI in this slice. Atomic updates and the authoritative audit writer remain SC-QUA-014.

Contracts: master plan §§5.1–5.2, 6, 7; P06-S02 tasks 1 and 6. Integration proof uses PostgreSQL with real migrations and tenant-scoped delegates.
