# S-055: Read quarantine detail and audit history

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-025/026/027.

- Viewers and above can read an accessible quarantine record with a page of attributed transitions, including closed records. The route never reads user profiles.
- Transition pages default to 20 and accept up to 100 rows, newest timestamp first with ID breaking ties. A cursor belongs to the exact record in the requested project; a missing or foreign cursor returns 404.
- The scoped record and transition page come from one consistent snapshot. Anonymous calls return 401; projects and records outside the caller's scope return 404.

Contracts: master plan §§5, 7 and the existing Viewer GET in the REST route map. Test the HTTP entry point against PostgreSQL. This slice does not add case-to-quarantine discovery, the project-wide dashboard list, UI, or events.
