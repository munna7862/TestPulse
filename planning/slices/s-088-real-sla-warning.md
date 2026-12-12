# S-088: Real SLA warning in the triage journey

FR-FLK-05, FR-QUA-01, FR-QUA-02, FR-ANN-05, FR-NOT-02 · SC-E2E-003 · master §§4.3, 5, 6, 7.

- Extend the real two-browser reporter journey: before the 80% SLA threshold neither user receives a warning. At the threshold the production marker and real worker deliver one persisted notification and live bell hint to the assigned Owner, not the Viewer. Both authenticated sessions read the same scoped SLA marker; repeated sweeps do not duplicate the warning.
- Preserve the real detected-flaky, open, assign, live comment, resolve and audit proof without navigation. Advance only the isolated worker clock via test-parent IPC; no production changes, external email or webhook setup.
