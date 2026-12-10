# S-036: Score flaky tests from recorded outcomes

Milestone: flaky detection · Sprint: P06-S01 · risk: medium (false positives)

## Outcome

Add the shared, deterministic scoring function for retry flakes, same-commit disagreement,
and transitions on tracked branches. This slice does not change what the dashboard shows.

## Acceptance criteria

- Direct retry or same-commit evidence is independent of the branch transition heuristic.
- Transition evidence counts only decisive pass/fail observations on each tracked branch,
  with at least five per branch. A one-directional regression or fix is not a flaky signal.
- Twenty consecutive clean tracked passes return a flagged test to stable. Before then,
  evidence aging out alone does not clear the flag.
- Explain the score with typed, countable reasons; identical inputs give identical results.

Master plan §5 (states and 0–100 interval) and §6 (later events), Phase 06 rules and P06-S01.
Unit evidence: SC-FLK-001 through SC-FLK-008. Wiring, data selection/persistence, events,
UI and project settings are later slices. No migrations, environment changes or deployments.

## Score and evidence

The highest-severity, highest-scoring current signal wins; scores are not added:

| Evidence | Score |
| --- | ---: |
| One retry flake | 35 |
| Two or more retry flakes | 75 + 5 for each beyond two |
| Same-commit pass and fail | 90 + 5 for each additional disagreeing commit |
| At least five transitions | 70 + 5 for each beyond five |
| Suspected transitions (configured threshold, never below two) | 30 at two, 35 at three, 40 at four |
| No evidence and no retained flag | 0 |

All scores cap at 100. The direct signals use the latest configured number of finalized
observations. Commit matching is case-insensitive and exact, not a prefix match.
Transition counts use up to that number of decisive observations **per tracked branch**,
ignoring retry-flake/skipped rows for that heuristic. This avoids labeling a test flaky
merely because it behaves differently on two branches. The caller must supply enough
ordered finalized history for all three signals and the twenty-pass decay check.
For decay, skipped, failed or retried tracked observations stop a clean streak.
Without twenty clean passes, a stronger saved state and score are retained when its
evidence ages out. The reason explicitly identifies this as retention, not fresh evidence.
