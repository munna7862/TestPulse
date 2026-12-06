# ADR-009 — Allocate run numbers and quota when a run starts

## Status

Accepted in S-013.

## Context

CI can start several shards concurrently. A duplicate external ID in a project must keep the same run number. All projects in an organization share a UTC monthly limit. History retention can remove runs before the quota period ends.

## Decision

Start runs in a PostgreSQL transaction that locks the organization, the project, and any matching run in that order. The database package owns the parameterized locking queries and establishes the tenant context for the transaction. The transaction rechecks the API key in its owning project. A new external ID advances the project counter and claims one run from the organization's current UTC month. The quota counter is stored on the organization so retention and project deletion cannot refund it. A new month starts counting at the next successful create.

Record each distinct shard in `TestRunShard`. Its composite foreign key pins it to the run's project. The first accepted report for a shard supplies its estimate. Compute the total within the transaction and reject sums outside the PostgreSQL integer range.

The migration preserves existing rows, advances project counters to cover existing run numbers, and initializes the current quota period from existing runs. A legacy run keeps its original estimate until a shard sends an estimate through the new endpoint. The sum then comes from the recorded shards.

S-018 supports lookup by stored ID, with a project-local run number as the fallback. Dashboard links carry run numbers, so dashboard callers pass the explicit `runNumber` query parameter to select the run even if a legacy numeric ID collides. The summary returns the stable run ID used for result routes.

## Consequences

Transactions for one organization queue briefly on its quota row. A duplicate request does not use another run or publish another event. The API publishes after commit. If Redis rejects the event, the request still returns the committed run and the API records the delivery failure.
