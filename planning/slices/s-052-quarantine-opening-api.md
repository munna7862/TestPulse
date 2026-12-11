# S-052: Expose opening a quarantine over the project API

Milestone: P06-S02 · FR-QUA-01 · SC-QUA-001/002/003/019.

A signed-in Member or higher can open a quarantine for a case in the requested project. A successful request returns 201 with the scoped record; unauthenticated, Viewer, foreign-scope, invalid, or duplicate requests receive the appropriate error without publication. The existing transaction writes the flag, SLA and audit.

After commit, publish a lean project-room event through the existing versioned publisher. A realtime outage must not rewrite the result of a committed request. This slice does not add durable retry, domain jobs, transition APIs, or UI; these are separate P06-S02 work.

Contracts: master plan §§5–7 and the project-scoped REST and realtime event inventories.
