# S-064: Keep quarantine details current across sessions

Milestone: P06-S02 · FR-QUA-02 · SC-QUA-050/051.

- While a case is open, only a well-formed, unseen quarantine event for its joined project, organization, and case shall trigger a fresh read.
- On relevant events and reconnect, the existing case subscription shall refetch authoritative case and visible quarantine status/audit without reloading execution history. A new record reference shall load from its scoped endpoint. Revocation removes access and cancels scoped work.

Contracts: master plan §§5–7, live event registry. No new event payloads, subscription rooms, polling interval, or mutation API.
