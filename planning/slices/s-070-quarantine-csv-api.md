# S-070: Export a project’s quarantines safely

Milestone: P06-S04 · FR-QUA-07 · SC-SEC-010 / SC-QUA-064/065.

- A Viewer can download all matching quarantine records (including closed records), in newest-first order with stable ID ties. Scope the read to live project membership and accept the dashboard's exact filters, not its page cursor.
- Emit a UTF-8 CSV attachment with quarantine fields, no member profiles or audit history, and quote all cells. Treat formula-like cells as text.
- Export a header for zero matches; reject more than 2,000 matching rows with a filter-narrowing error and no partial file.

Contracts: master plan §§5/7, REST quarantine CSV, P06-S04 task 7. API only; dashboard download follows.
