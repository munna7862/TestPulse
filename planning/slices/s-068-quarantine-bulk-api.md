# S-068: Apply a quarantine action to several records

Milestone: P06-S04 · FR-QUA-04 · SC-QUA-008/059/060.

- When a Member submits one assignment or state change for 1–100 distinct records, apply the existing PATCH rules independently and return one ordered outcome per ID. A closed or inaccessible item does not undo or block other items.
- Reject malformed batches and duplicate IDs before any mutation. Anonymous callers receive 401, Viewers 403 and outsiders 404. A sibling or foreign ID is indistinguishable from a missing ID.
- Publish only committed changes; never retry automatically or turn a committed change into an error because realtime delivery failed.

Contracts: master plan §§5–7; REST quarantine endpoints; P06-S04 task 4. No dashboard changes, migration, or cross-project action.
