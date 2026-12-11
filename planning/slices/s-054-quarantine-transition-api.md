# S-054: Change quarantine status or assignment over REST

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-022/023/024.

A signed-in Member or higher can assign, start investigation, resolve, or dismiss a quarantine in the requested project. Strict shared schemas validate inputs and the response. Scope mismatch is 404, Viewer is 403, invalid input is 400, and an illegal state change is 409.

After the transaction commits, a real change publishes the existing lean project-room event. A no-op or rejected change does not publish. Realtime outage does not turn a committed success into an error. No detail/read route, domain queue, or UI in this slice.

Contracts: master plan §§5–7 and REST/realtime inventories. Test the production entry point on migrated PostgreSQL, including cross-project lookup, required close text, committed data visible to publisher, and delivery failure.
