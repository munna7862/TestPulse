# S-062: Assign a quarantine and start investigation

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-044/045/046.

- Members, Admins, and Owners shall be able to set, change, or clear the assignee on an open quarantine and start an unassigned investigation from Active. Assigning an Active quarantine shall reflect the server's automatic move to Investigating.
- Viewers and closed records shall be read-only. The assignee list is scoped and fetched only when the controls are opened.
- Mutations shall refresh the scoped case and detailed status/audit, distinguish conflict from denial, and prevent duplicate submissions.
- Keyboard controls shall pass axe in light and dark themes.

Contracts: master plan §§5–7, P06-S02 tasks 2, 4, and 8. No closing controls, API changes, or realtime changes.
