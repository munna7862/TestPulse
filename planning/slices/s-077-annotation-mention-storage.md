# S-077: Durable annotation mention event records

Milestone: P06-S03 · FR-ANN-03.

- A project-scoped record stores a stable event ID, annotation ID, recipient ID and timestamps, not comment text or contact details.
- The event can only refer to an annotation in the same project. A unique annotation/recipient pair makes producer replay idempotent.
- Pending records survive restarts. Purging the parent annotation or the recipient removes the event; soft-deleting the note does not remove its deduplication record.
- The tenant client rejects nested recipient/annotation access and changes to event identity or scope.

Contracts: master plan §§5–7 and P06-S03 task 4. No production writer, mention parsing, queue delivery, or notifications yet.
