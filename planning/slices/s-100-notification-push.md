# S-100: Push new notifications in real time

Milestone: P07-S01 task 2 (emit `notification:new` to `user:{userId}`) · FR-NOT-02. Builds on S-095 and S-098.

- The quarantine routers now return the rows they wrote (`createManyAndReturn` with `skipDuplicates`), so only genuinely new notifications are pushed.
- After the tenant transaction commits, the worker sends one `notification:new` per row to the recipient's `user:{userId}` room with `{ notificationId, type, title, linkPath }`, as `docs/api/realtime-events.md` documents. The body stays behind REST.
- Pushing is best effort: the row is the source of truth and the bell refreshes from REST, so a failed push never fails the job or writes a second row.
- `NotificationNewEventSchema` joins the shared realtime server events.

Acceptance: SC-NOT-015. Not yet: the web socket listener that refreshes the bell on this event.
