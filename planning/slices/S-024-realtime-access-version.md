# S-024: Persist realtime access revocation in the membership transaction

Milestone: M1 First live run · Risk: high (tenant isolation)
Covers: P05-S01 revocation prerequisite; FR-RT-04 (not yet delivered).

## Outcome

The database records an organization-level realtime entitlement version alongside each revocation. A following
slice can route newly published events to current rooms without relying only on an asynchronous eviction arriving
first. This slice does not create project rooms or change event routing.

- Membership removal, self-leave and role downgrade increment the version in the same transaction.
- Ownership transfer increments because it downgrades the former owner; organization deletion also increments.
- A role promotion, no-op, failed eligibility check or rolled-back mutation does not increment the committed version.
- Existing organizations get version zero; clients and REST payloads do not see the field.

The next slice must combine the authoritative version, current membership and project state on join and publish;
the Redis eviction signal remains useful for prompt client recovery but is not the sole access boundary.
Project deletion needs no organization-wide increment if publishing refuses soft-deleted projects.
