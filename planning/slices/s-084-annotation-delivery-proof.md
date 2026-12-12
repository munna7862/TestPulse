# S-084: Actual two-member live comment delivery

FR-ANN-05 · SC-ANN-025 · Master §§4.3, 6, 7.

- After the existing real reporter journey completes, both independently authenticated browser contexts open the same failed test case and join the real project room.
- When the Owner posts a comment, the Viewer receives the actual Redis-backed Socket.IO event and authoritative comment data exactly once without navigating or reloading. Only the Owner sees edit controls.
- Use the existing migrated loopback database, disposable API, test mailbox and Redis. Keep traces, screenshots and videos disabled. No product code or new infrastructure; SC-E2E-003 remains a separate lifecycle proof.
