# S-102: Refresh the bell when a notification arrives

Milestone: P07-S01 task 2 (web side of `notification:new`) · FR-NOT-02. Builds on S-097 (bell) and S-100 (push).

- Pages that already hold a project live connection (runs, flaky tests) now listen for `notification:new` on it. The server only sends it to the recipient's `user:{id}` room, which every socket joins, so no new room or ticket is needed.
- The event is validated with `NotificationNewEventSchema`, de-duplicated by `eventId`, and relayed inside the tab. The bell refetches its list from REST at once; the payload is only a hint and is never rendered.
- No second socket is opened for the bell: it would double ticket requests on every page. The bell's one-minute refresh still covers pages without a live connection and any missed event.

Acceptance: SC-NOT-003. Not yet: a page-independent connection for the bell.
