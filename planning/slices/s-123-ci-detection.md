# S-123: CI metadata detection in the reporter

Milestone: P04-S05 · FR-REP-05.

- New `detectCi(env)` in the reporter reads GitHub Actions, GitLab CI, Jenkins and CircleCI: provider, branch (merge or
  pull request source branch first), commit SHA, CI link and a run ID that every shard of one CI run shares. Any other
  CI reports `other`; no CI reports `local`.
- Malformed SHAs fall back to `0000000`; links that are not plain http(s) or carry credentials are dropped.
- `TESTPULSE_RUN_ID` and the `runId` option still override the detected ID.

Acceptance: SC-REP-005.
Not yet: Vitest reporter (FR-REP-02), branch and SHA overrides for generic CI.
