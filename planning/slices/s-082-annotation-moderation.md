# S-082: Comment editing and moderation

P06-S03 · FR-ANN-01, FR-ANN-03.

- When a contributor opens their own comment, they can edit its text or confirm removal; Admin/Owner can delete another author's comment but cannot edit it.
- Viewers get no mutation controls. Use the shared capability table and server-supplied requester ownership.
- Save a scoped PATCH, omitting mention recipients so existing associations are preserved. Confirm DELETE inline, with cancellation and no automatic write retries.
- Use returned server state, keep draft on transient failure, and refresh the scoped feed. On revoked access or missing scoped resource, fail closed. Successful deletion resets pagination to the first page.
- Realtime and selecting new recipients during editing are out of scope.
