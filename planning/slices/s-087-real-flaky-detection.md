# S-087: Actual same-commit flaky detection

FR-FLK-02, FR-FLK-05 · SC-FLK-018 · partial SC-E2E-003 · master §§4.3, 5, 6, 7.

- Keep the original real reported failing run and case, both authenticated browser sessions open. The same reporter test passes on a distinct run of the same explicit fixture commit.
- Use the real queue client and workers plus controlled IPC sweeps in the loopback fixture. Both already-joined browsers receive the same canonical flaky-state event, score 90 and saved same-commit explanation before opening quarantine. No seeded score, no mock routes, no external notifications or product test endpoint.
- Existing live run, comment and quarantine lifecycle proof remain; fake-clock SLA warning and notification are still separate.
