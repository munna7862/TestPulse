# FR-RT-07 · SC-PERF-002 HTTP fanout

Master plan §4.2, §4.3 and §10. When ten batches cross the authenticated HTTP boundary, each of 1,000 subscribed sockets must receive every progress event exactly once through Redis with aggregate publish-to-receive p95 below 200 ms. A retried batch must not republish. A second tenant must see only its own progress event. Fail on disconnect, malformed payload, missing or duplicate delivery or unauthorized subscription.

Bound the fixture and deadlines. Measure ingestion separately. No production, browser rendering or sustained capacity claims. Preserve existing CI, publisher contract tests and soak.
