# S-139: Webhook SSRF proof

Milestone: P07-S05 (task 4) · FR-WH-04.

- The guard already existed: the URL schema takes only HTTPS domain names (no IP literals or credentials), the API refuses
  local and single-label hosts, and the sender checks every resolved address against the private, loopback, link-local,
  metadata and multicast ranges at connect time and never follows redirects.
- This slice proves each SC-SEC-009 vector with tests: `127.0.0.1`, `10.0.0.0/8`, `169.254.169.254` and `[::1]` refused
  when saved; a host that resolves to an internal address on a later connection (DNS rebinding) refused at connect time;
  a redirect to a private IP not followed, so no second request is made.

Acceptance: SC-SEC-009.
