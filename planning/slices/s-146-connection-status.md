# S-146: Header connection status from the real live connection

Milestone: P05-S02 / P05-S06 · FR-DASH-04 (connection status half; the "waking up" half is S-143).

- The header pill was hard-coded to "Live". It now follows the page's live connections
  (`apps/web/src/lib/realtime-status.ts`, fed by `watchProject`):
  - Live: at least one connection has joined its project room.
  - Reconnecting: connecting or retrying, before the 15 s polling fallback.
  - Offline: polling every 5 s because live updates are unavailable.
  - Hidden: no page view is watching live updates, or no socket URL is configured.
- No server change.

Acceptance: SC-RT-009 (header part), alongside the existing degraded-mode notice.
