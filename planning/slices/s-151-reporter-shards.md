# S-151: Shards of one CI run land in one TestPulse run

Milestone: P04-S05 · FR-REP-04. Test-only; builds on S-016.

- A new acceptance test runs a four-test fixture suite as two real Playwright shards (`--shard=1/2`, `--shard=2/2`) at
  the same time, both with the same GitHub Actions environment, against a loopback ingestion stub that joins a start
  with a known external run ID to the existing run, as the API does.
- It checks that both shards start the same run (`github:<run id>:<attempt>`, shard total 2, shard indexes 1 and 2),
  that every test is reported exactly once across the two shards, and that each shard completes with its own index.
- Changing the external run ID to differ per shard makes the test fail.

Acceptance: SC-REP-004 (with the existing unit tests in `config.test.ts`; the API side is covered by the shard cases in
`apps/api/test/ingest/run-results.acceptance.test.ts`).
