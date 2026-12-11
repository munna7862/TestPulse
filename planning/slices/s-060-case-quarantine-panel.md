# S-060: Quarantine status and audit on test cases

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-037/038/039.

- When a case has no quarantine record, the panel shall show an empty state without querying quarantine detail.
- When a case references a record, Viewers shall see the current or latest status, reason, closing note if present, and up to 20 recent attributed audit entries. The UI renders notes as text, has no write controls, and passes axe in both themes.
- While detail loads or a request fails, the panel shall distinguish loading and retryable failure from an empty case. If access is denied, it shall hide protected case content. Responses must match project, case, and record IDs.

Contracts: master plan §§5–7 and P06-S02 task 8. No API, write controls, actor profile lookups, or live refresh changes in this slice.
