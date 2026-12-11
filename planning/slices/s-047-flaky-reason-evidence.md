# S-047: Persist the evidence behind flaky detection

Milestone: P06-S01 · Covers FR-FLK-05 and SC-FLK-016.

The completed-run analyzer stores its bounded typed reasons beside state and score under the same transaction. A rerun without changed evidence does not rewrite the case, and reasons-only changes do not emit state-change events. Case detail returns the applied snapshot; null means it was not yet recorded, distinct from an empty reason list.

No historical backfill or new events. No failure text, stack traces, commit IDs, or raw observations in the evidence. Add a nullable JSONB column without changing existing rows. Presentation follows separately.
