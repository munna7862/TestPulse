# S-063: Resolve or dismiss a quarantine

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-047/048/049.

Members and above can resolve or dismiss an open quarantine with a required note or reason. Cancel performs no writes. A scoped update refreshes the case, closing note, and audit. Conflicts refresh instead of retrying, and lost access hides details. Viewer and closed records have no closure controls. Verify keyboard and axe in both themes.

Contracts: master plan §§5–7, P06-S02 tasks 2, 4, and 8. No API, realtime, or reporter changes.
