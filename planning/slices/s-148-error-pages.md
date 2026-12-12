# S-148: App error boundary and 404 page

Milestone: P09-S04 tasks 2 and 6 · FR-UX-03.

- `app/not-found.tsx`: a 404 page for unknown addresses ("Page not found", links to test runs and home), served with
  status 404.
- `app/(app)/error.tsx`: catches render errors inside the app shell, so the header and navigation stay; offers Try again
  (Next's `reset`) and a link to test runs, and shows only Next's error digest as a reference, never the error text.
- `app/global-error.tsx`: the last-resort document when the root layout fails.
- Shared `components/ErrorScreen.tsx`.

Not in this slice: maintenance page (task 7) and the API error-code message map (task 4).

Acceptance: SC-UX-004 (error and not-found states).
