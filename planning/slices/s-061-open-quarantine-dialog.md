# S-061: Open a quarantine from test details

Milestone: P06-S02 · FR-QUA-01 · SC-QUA-040/041/042/043.

- When a Member, Admin, or Owner views a case without an open quarantine, they shall be able to supply a reason and optionally select an eligible workspace contributor.
- When opening succeeds, the UI shall refetch the scoped case and show its new status without a reload. The Viewer role and open cases shall not have a create control.
- If a concurrent quarantine exists, the UI shall refresh the case and explain the conflict. Denied access shall remove protected details; transient errors shall not be reported as success.
- The dialog shall be keyboard-usable and pass axe in light and dark themes.

Contracts: master plan §§5–7, P06-S02 tasks 3–4 and 8. Existing endpoint and server authorization are unchanged. No PATCH controls, realtime expansion, or reporter changes.
