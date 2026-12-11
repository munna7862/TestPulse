# S-058: Deliver and recover quarantine lifecycle jobs

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-032/033/034.

The existing completion sweep queues committed openings and closures on `domain-events` with stable job IDs. Enqueue does not acknowledge a job. Its worker atomically records first receipt only if event kind and project/organization match a live record. Deleted/mismatched events are untouched. A failed enqueue or lost pending Redis job can be recovered by the next sweep, and a PostgreSQL receipt prevents replay after Redis forgets completed jobs.

Test scoped processor behavior on PostgreSQL and remove a waiting job in real Redis before worker recovery. No email, webhook, UI, staging or new scheduler in this slice. Future notification routing consumes durable receipts separately.
