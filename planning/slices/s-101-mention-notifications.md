# S-101: Route comment mentions to in-app notifications

Milestone: P07-S01 task 3 (mention → mentioned user) · FR-NOT-01. Builds on S-078 mention events, S-094 storage and S-100 real-time push.

- New `annotation.mentioned` job on the `domain-events` queue. The run-completion sweep enqueues pending `AnnotationMentionEvent` rows (50 at a time, live projects only), like the quarantine lifecycle outbox.
- The worker marks the event received and writes the mentioned person's notification in one tenant transaction, then pushes `notification:new` to their room after commit.
- The recipient is rechecked as a current member; a deleted comment, a deleted project or the author themselves notifies nobody.
- Text names who mentioned them and the test, never the comment body. Dedupe key `<annotation id>:annotation.mentioned`, so an edit that mentions the same person again adds nothing.

Acceptance: SC-NOT-001 and SC-NOT-002 for mentions.
