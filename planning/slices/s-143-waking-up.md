# S-143: "Waking up the server" instead of an error

Milestone: P05-S06 (cold-start part) · FR-DASH-04. Master plan §9 point 2: cold starts are expected on the free tier.

- The web API client retries a GET that meets a sleeping API: a 502, 503 or 504 that carries no API error body (a
  gateway page) or carries `Retry-After`, or a request that never connected. It backs off 1, 2, 4, then 5 seconds, for
  up to 75 seconds, and stops at once when the request is cancelled. Writes are never retried, so nothing that may
  have reached the API is sent twice. An API error such as `SERVICE_UNAVAILABLE` without `Retry-After` is shown as
  before.
- The same-origin proxy answers a timed-out upstream (an API still starting) with 504 and `Retry-After: 5`; a refused
  connection stays a plain 502.
- While any request waits, the app and sign-in layouts show "Waking up the server… This can take up to a minute after
  a quiet spell." as a status message, which goes away as soon as the API answers.

Acceptance: SC-DASH-006.
Not yet: the socket connection status indicator part of FR-DASH-04.
