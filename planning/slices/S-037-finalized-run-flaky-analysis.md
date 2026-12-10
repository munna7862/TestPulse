# S-037: Save flaky scores when a run completes

Milestone: flaky detection · Sprint: P06-S01 · risk: high (tenant isolation and job ordering)

## Outcome

The existing flaky-analysis queue updates scores for test cases in a fully completed run.
The case detail and search APIs can read the persisted state and score.

## Acceptance criteria

- After a passed or failed run's job is processed, score only its cases, using recorded results
  from complete passed/failed runs in the same project.
- A cancelled, unfinished, missing, foreign or deleted run does not change scores.
- Collection is bounded per case and processing uses small batches. Each batch reads current
  finalized history under the ingestion lock, so an older or duplicate job cannot overwrite
  a score with stale history or reset the time it first became flaky.

## Contracts and evidence

Master plan §§4.2, 5, 7; ADR-006 isolation, ADR-007 ingestion. PostgreSQL integration and real
Redis dispatch cover SC-FLK-012. Scores do not emit notifications or live events in this slice.
A durable recovery path after queued-job loss and the state-change outbox follow separately.
