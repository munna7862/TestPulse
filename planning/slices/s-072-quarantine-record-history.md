# S-072: Open the exact quarantine record from the dashboard

Milestone: P06-S04 · FR-QUA-03 · SC-QUA-068/069.

- A Viewer can open any dashboard row's quarantine history, including an archived record when the same test has a newer quarantine. The separate test-case link stays available.
- Display the selected record's summary and paged state transitions, with actor attribution, timestamps and literal notes. Previous/next pages use the same scoped record.
- Invalid links or denied access show no record data. Reject a response with the wrong project or record ID.

Contracts: P06-S04 task 6 and existing quarantine detail REST endpoint. No new API or edits; annotations are separate.
