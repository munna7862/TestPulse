# FR-DASH-01 · Large run results

Under P05-S03 and master plan §6 and §10, retain REST snapshots, failure-first cursors and lazy details.
When more than 100 results are loaded, render a measured window with stable result IDs.
When focus is inside the list, keep that row and its neighbors mounted through reordering.
When the user requests all loaded tests, expose the full semantic list.
When status changes, restart pagination with the server filter.
SC-DASH-002 checks large runs and accessible navigation. No event, database or API contract changes.
Watch for variable-height errors, stale requests and focus loss. Manual assistive technology testing remains separate.
