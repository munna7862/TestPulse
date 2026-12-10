# S-044: Tune flaky detection per project

Milestone: P06-S01 · Risk: medium (role and concurrent edits)
Covers FR-FLK-06 and SC-FLK-011.

When an Admin saves valid detection settings via project PATCH, the next analysis shall use those settings. A Member or Viewer cannot save them, and another organization gets 404. Invalid or incompatible values shall reject the whole PATCH, including when two otherwise valid partial requests overlap.

Use the existing tenant-scoped project PATCH, settings columns, and analysis path; no migration, backfill, new roles, or UI. The current heuristic has a five-sample minimum and confirms at five transitions; the worker bounds the window and branch count. See master plan §5 and §7, plus docs/api/rest-api.md.

Verification: real PostgreSQL route and worker acceptance coverage, including an overlapping partial-edit test and role/isolation assertions. Required hosted CI is the full gate.
