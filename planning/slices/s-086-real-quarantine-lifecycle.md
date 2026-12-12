# S-086: Actual two-user quarantine lifecycle

FR-QUA-01, FR-QUA-02 · SC-QUA-079 · partial SC-E2E-003 · master §§4.3, 5, 6, 7.

- Following the real reported run, the authenticated Owner and Viewer open the same case. The Owner opens an unassigned quarantine, assigns an eligible maintainer, posts a comment, and resolves with a note.
- Both browsers receive the actual scoped Redis-backed quarantine events, display the authoritative states and attributed audit (three newest-first rows), and the Viewer sees the comment without navigation or write controls.
- Test-only, no mocked API, no changes to production or fixture services. Flaky scoring, fake-clock SLA warning and notification delivery remain outside this slice; SC-E2E-003 is not marked complete.
