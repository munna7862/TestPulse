# S-073: Persist scoped test-case annotations

Milestone: P06-S03 · FR-ANN-01/03 · SC-ANN-007/008/009.

- Store annotations under the owning project and test case. PostgreSQL rejects sibling and cross-organization case references and cascades with the test case or its project.
- Annotation bodies are stored as text with a 5,000-character maximum, plus mention IDs and created, edited, and soft-deleted timestamps. Keep history if the author is removed, clearing attribution on a physical user delete.
- Use only the project-scoped delegate; reject nested annotation operations and reassignment of the project, case, or author.

Contracts: master plan §§5/7, database schema and P06-S03 task 1. No API, comment rendering, mention resolution, notification, or UI in this slice.
