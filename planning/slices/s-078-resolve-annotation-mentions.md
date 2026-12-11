# S-078: Resolve selected workspace mentions and persist events

Milestone: P06-S03 · FR-ANN-03 · SC-ANN-017/018.

- An optional list of up to 20 distinct user IDs from the workspace picker supplies explicit mention candidates. Do not guess identities from names, emails or comment text.
- Only active members of the comment's workspace resolve. The acting user is never a recipient. Ineligible candidates are ignored uniformly and no recipient data is returned in the API or realtime payload.
- The comment, resolved mention IDs and pending events commit atomically. Removing and re-adding a recipient preserves the original event ID.
- On edit, an omitted list leaves existing mention metadata unchanged; an explicit empty list clears the selection.

Contracts: master plan §§5–7 and P06-S03 task 4. Queue handoff, recipient delivery and picker UI follow separately.
