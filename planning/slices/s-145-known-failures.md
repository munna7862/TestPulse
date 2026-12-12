# S-145: Known failures shown apart from new failures

Milestone: P05-S03 / P06-S02 (FR-QUA-08 web half; API, run status and GitHub summary were already in place).

- Run list, Running now and run detail show failed counts as "1 new, 2 known (quarantined)" when a run has failures of
  quarantined tests (`counters.quarantinedFailed`); otherwise "N failed" as before.
- On run detail, a failed result of a quarantined test carries a "Known failure (quarantined)" badge.
- Tests pin the rest of SC-QUA-013: the run stays FAILED with `quarantinedFailedCount = 2`, and the GitHub job summary
  lists new failures before quarantined ones.

Acceptance: SC-QUA-013.
