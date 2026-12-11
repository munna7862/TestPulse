# S-053: Persist quarantine assignment and resolution

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-005/006/014/020/021.

## Outcome and acceptance

- An eligible Member can assign an open quarantine to another active Member or higher. The first assignment starts investigation; later reassignment or clearing does not invent a state transition.
- An explicit legal transition is checked against the current record under the case lock. Closing requires a nonblank note, clears the case flag, and writes the attributed audit in the same transaction. A failed audit rolls back the transaction.
- A subsequent quarantine creates a new record and leaves closed history unchanged. If two closes overlap, only one succeeds. Viewer, foreign-scope, and ineligible assignee requests cannot write.

## Scope and verification

Master plan §§5, 7; P06-S02. Add the service and its narrowly typed input; the PATCH route, reads, and event delivery follow separately. No migration or UI. Test first against real migrated PostgreSQL, including a case-row barrier for overlap. Keep the same case-first lock order as opening.
