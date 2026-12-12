# S-090: Keep private screens out of search indexes

Milestone: Release readiness · P11-S04 / FR-GTM-04 (partial) · Risk: low.

- When a crawler requests an app, authentication or development page, the production proxy shall add
  `X-Robots-Tag: noindex` to the response, even when it renders an error or an unauthenticated shell.
- When the public home page is requested (including query parameters), the proxy shall not add a noindex directive.
  Future public routes need an explicit allowlist entry.
- Preserve the existing CSP, HSTS, cache policy and proxy matcher. No auth, tenant, API or queue changes.

Tests first: scoped proxy unit tests and a production-browser crawl across representative public, app, auth, dev and
unknown paths (partial SC-GTM-004). No change to current user-facing screens.

Non-goals: sitemap, robots.txt, marketing metadata/landing redesign, analytics, actual search-index removal, deployment.
Do not mark SC-GTM-004 complete until the complete crawl and privacy-safe analytics checks exist.
