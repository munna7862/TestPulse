# S-089: Real notification delivery journey

FR-NOT-02, FR-NOT-03 · SC-E2E-005 · master §§5, 6, 7.

- The real Owner uses the mention picker on a live shared case; the mentioned Viewer receives one scoped in-app notification and one queued test-transport email with the case link, not the author.
- Owner disables warning email through the real preferences screen; the 80% warning remains in-app only. At the exact SLA due time the assigned Owner receives one canonical in-app escalation and queued test-transport email with exact quarantine link; Viewer excluded. Repeat sweeps are deduplicated and no warning email is sent.
- Reuse the isolated reporter journey, real PostgreSQL and Redis workers, IPC test mailbox for synthetic recipients only. Keep simulated SLA marking separate from real notification creation-time sweep; no external email provider or product changes.
