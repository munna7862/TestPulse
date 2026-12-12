# S-091: Publish only the public home in search discovery metadata

Milestone: Release readiness · P11-S04 / FR-GTM-04 (partial) · Risk: low.

- When NEXT_PUBLIC_APP_URL is a valid HTTP(S) origin, the public home shall advertise its canonical URL and basic
  Open Graph metadata, sitemap shall contain only that URL, and robots.txt shall identify that sitemap.
- If the canonical origin is invalid or missing, omit canonical URLs and return an empty sitemap, rather than
  deriving them from an incoming Host or Forwarded header or guessing a deployment hostname.
- Private routes remain excluded from the sitemap and retain their noindex response directive. Do not forbid crawlers
  from reading that noindex directive. API URLs are not intended for crawl.

Tests first: unit tests for origin validation and configuration behavior; production browser verifies XML, robots,
canonical meta, query-independent URL and private noindex. Partial SC-GTM-004 only. No new public pages, external
index submission, OG image, analytics instrumentation, deployed validation or third-party services.
