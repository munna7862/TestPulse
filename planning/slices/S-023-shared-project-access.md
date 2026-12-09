# S-023: Share the project authorization decision

Milestone: M1 First live run · Risk: medium (tenant isolation)
Covers: P05-S01 project membership prerequisite; FR-RT-02 (not yet delivered).

## Outcome

Project REST access and the future Socket.IO room join have one authorization decision to reuse.
The existing REST route classifications and responses remain unchanged.

- AC1: A project access decision looks up only the authenticated user's membership in a live organization and live project.
- AC2: A malformed ID, missing project, soft-deleted tenant or missing membership returns not found without revealing existence.
- AC3: An active member whose role lacks the requested permission receives a denied decision; failed database reads are not allowed.
- AC4: There are still no socket project joins or releases of project data. Room joins and revocation will land together in a later slice.

## Verification

Targeted authorization tests cover decision shape, isolation query, malformed IDs, role changes, and database failures.
Existing REST tenant-isolation tests protect route and response compatibility in hosted CI.

Contracts: master plan §6.1 and §7.2; ADR-006 (system-client lookup scoped to the authenticated user).
