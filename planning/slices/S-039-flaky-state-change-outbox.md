# S-039: Save a durable record of flaky state changes

Milestone: flaky detection · Sprint: P06-S01 · risk: medium (atomic writes and project ownership)

## Outcome

Each committed flaky state transition leaves one pending event with a stable ID so realtime and
domain dispatch can retry from PostgreSQL instead of guessing from the test's latest state.

## Acceptance criteria

- When analysis changes a case's state, it saves the new score and one transition record in
  the same locked transaction. A score-only update and a job replay add no record.
- When a batch aborts, the score and event both roll back. The event's case and project must
  agree, and another project's scoped client cannot read or reassign it.
- The record carries only IDs, old and new state, score, time, and pending delivery markers.
  It contains no test title, failure text, or credentials.

Master plan §§5–7 and P06-S01. Evidence: SC-FLK-014, real PostgreSQL. The next slice dispatches
the two event streams after commit (SC-FLK-009); this slice makes no realtime or notification claim.
