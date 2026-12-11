# S-069: Bulk actions on open quarantines

Milestone: P06-S04 · FR-QUA-04 · SC-QUA-061/062/063.

- Members can select up to 100 open quarantines from the current filtered project, review their names, then apply one assignment or transition.
- A mixed response reports failed or uncertain items by name. Writes reset the list cursors. No mutation retries automatically. Changing the project, view or filters clears selections and stale results.
- Viewers and closed views have no bulk controls. Lost project access hides the lists and action UI.

Contracts: quarantine REST bulk endpoint, master plan §§5/7, P06-S04 task 4. No CSV, timeline, or new API.
