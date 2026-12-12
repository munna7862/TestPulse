# S-138: Resolution time and branch comparison on the analytics page

Milestone: P08-S04 (web half) · FR-ANL-04. Builds on S-132 and S-133.

- The project analytics page gains a "Quarantine resolution time" section for the chosen range: one sentence with the
  resolved count, average and median resolution time and the dismissed count, a weekly bar chart of the average, and
  the weeks as a table (weeks start on Monday, UTC). Times read in hours under two days and in days above.
- A "Compare branches" form takes a base branch (the project's default branch to start) and a compare branch, checks
  them the way the API does (both named, not `*`, different), and shows runs, run and test pass rates, flaky results and
  average duration side by side with the change, compare minus base.
- Charts stay plain SVG with a table as the text alternative; no charting library is added.

Acceptance: SC-ANL-005 (web half).
Not yet: download buttons for the export endpoint, and branch suggestions from recent runs.
