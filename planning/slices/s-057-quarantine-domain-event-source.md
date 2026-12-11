# S-057: Recover quarantine events from committed audit records

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-030/031.

- Use the attributed audit row written with a quarantine opening or close as the durable event source. Its UUID is the event identity; a reopened test has a new record and new opening audit. Starting investigation is not a created or closed event.
- A bounded scanner returns only unreceived events in active organizations/projects, oldest first. The strict internal job contract carries only the event identity and tenant scope, never audit text or personal details. A nullable receipt on the audit row tracks queue-worker receipt separately from the immutable status history.
- An abort of the audit write leaves no event. Rescanning without Redis returns the same event IDs until receipt is stored. No producer enqueue, worker receipt, or external notification is enabled here; real-Redis recovery is verified in the dispatch follow-up.

Contracts: master plan §§5, 6.2, 7 and P06-S02. Reuse the existing transaction and database-job discovery boundary; the dispatch worker must revalidate tenant scope before writing any receipt.
