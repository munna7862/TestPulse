# S-085: Case comments alongside exact quarantine activity

FR-QUA-03 · SC-QUA-007/077/078 · Master §§5, 7 · P06-S04 task 6.

- For a validated exact quarantine record, show its transitions and offer bounded case comments in the same activity view. Explain that case comments are not specific to the quarantine occurrence (Master §5 has no quarantineId on Annotation).
- Load comments only on request, scope to the record's project/testCaseId, retain independent cursor navigation, and render using the existing safe comment view. No new schema, endpoint, event or editing controls; link to the case for collaboration.
- Mismatched rows never render. Retry transient or stale-cursor failure without hiding valid activity; authorization loss removes the entire record. Verify keyboard navigation and both themes.
