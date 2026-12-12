# S-083: Live comment creation on the existing case connection

FR-ANN-05 · SC-ANN-006/024 · Master §§4.3, 6, 7.

- When a validated, unseen annotation:created envelope arrives after joining the correct project room for the displayed case, coalesce a scoped REST refresh. Ignore other organizations/projects/cases, malformed payloads and duplicate deliveries.
- Use existing case socket, catch-up/reconnect, status and access-revocation paths. Never render an event payload as a comment or fetch comments that were never opened.
- In two isolated browser contexts, a successful author post is seen by a Viewer without reload; a failed subsequent write retains the draft and never appears to the Viewer. This browser wire simulation complements the actual API/publisher integration tests.
- No new edit/delete event types, notification delivery changes or extra connection.
