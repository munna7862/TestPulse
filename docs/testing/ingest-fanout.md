# HTTP ingestion fanout (SC-PERF-002)

Run this separately from the default tests and the ten-minute connection soak. Use Node 24, a disposable local Redis 7 instance and at least 4,096 open files per process. Do not point the test at a shared Redis instance. Pub/Sub crosses database numbers. Use embedded PostgreSQL by leaving `DATABASE_URL_TEST` unset, or provide a disposable local PostgreSQL 16 instance with database creation rights using a loopback PostgreSQL URL without query options.

From the repository root, after `npm ci` and `npm run build -w @testpulse/db`, set `FANOUT_REDIS_URL` to the loopback Redis endpoint, for example `redis://127.0.0.1:6379`. Run `npm run test:fanout -w @testpulse/api`. On GitHub, dispatch **HTTP ingestion fanout** manually. A same-repository PR changing the workflow, config or fanout test files can opt in on open or push by including `[run-fanout]` in the PR body. No scheduled runs.

## Reading the output

One viewer opens 1,000 independently ticketed WebSocket connections in a separate Node process on the same host. Another tenant opens a control connection. All must join their own room and be denied the foreign room. Ten sequential authenticated HTTP batches carry 20 new results each. A retry must produce no new publication. The control tenant sends its own batch. After waiting up to five seconds for arrivals, clients listen for another 500 ms before comparing every progress envelope with the publisher output.

- `httpMs` and `httpP95` measure the ten original requests through response parsing. Retry and control traffic are excluded.
- `publishP95` covers all 10,000 target deliveries, from entry into the real versioned publisher through Redis and the gateway to the client callback, using Node's time origin plus monotonic elapsed time. The aggregate must be below 200 ms. `worstBatchP95` reports the slowest batch separately.
- `requestToArrivalP95` starts before the HTTP request and includes ingestion. These measurements overlap. Do not add them.

The client watchdog is 150 seconds. The test body has a 180-second timeout with separate setup and teardown budgets. Hosted execution is capped at ten minutes. Both processes compete for host resources. This burst checks socket delivery for one active project, with no claim about browser rendering, 1,000 distinct users, long-term stability or production capacity.
