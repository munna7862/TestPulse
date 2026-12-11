# S-071: Download the quarantine CSV from the dashboard

Milestone: P06-S04 · FR-QUA-07 · SC-QUA-066/067.

- A Viewer can download the selected project's CSV by keyboard or pointer. The action sends only valid export filters, states when both open and closed records are included, and never sends a list cursor.
- A pending download cannot be double-submitted. A 413 explains how to narrow the filters. Denied access clears the dashboard; a different project, filter or view cannot deliver a stale download.
- Only a successful CSV response is saved under a fixed filename. No automatic retries, external requests or new API.

Contracts: REST quarantine CSV, master plan §7, and P06-S04 task 7.
