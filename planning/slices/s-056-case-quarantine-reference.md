# S-056: Find a test case's quarantine from its detail

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-028/029.

The existing project Viewer test detail includes a small quarantine reference (ID and status). It prefers the current open quarantine, otherwise shows the newest closed record by creation time then ID; a case without records returns null. Read the reference in the same project-scoped snapshot as the rest of the detail. Project-wide test lists stay unchanged. Exact case scoping, reopening, and stable ordering get HTTP tests on migrated PostgreSQL.

Contracts: master plan §§5, 7 and REST route map. No new route, dashboard list, UI, event or migration.
