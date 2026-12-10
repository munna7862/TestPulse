# S-035: Search a project's test cases

Milestone: M2 · Appetite: 1 session · Risk: medium (project isolation)
Covers P04-S03/P04-S04 · FR-QRY-04 · SC-QRY-005

## Outcome
A project viewer can find cases by title and narrow results by status, flaky state, quarantine, label, or suite.

## Acceptance criteria (EARS)
- When a viewer lists cases, the API shall return a bounded page from only the requested project, ordered by immutable case ID.
- When filters are combined, the API shall require all of them to match. Title search shall be a case-insensitive literal substring; labels and suite IDs shall match exactly.
- If a filter or cursor is invalid, the API shall return 400. A missing session shall get 401; a non-member shall get 404.

## Non-goals
Search UI, flaky scoring, indexing changes and performance claims.

## Contracts and risks
Master plan §§5 and 7; REST API P04-S03. Use shared schemas, tenant-scoped Prisma queries and an opaque cursor. A suite or cursor from another project must not expand the scope.

## Evidence
`apps/api/test/test-cases/list.acceptance.test.ts` (SC-QRY-005) on PostgreSQL; both required hosted checks before merge.
