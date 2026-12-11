# S-048: Explain flaky classification on the case page

Milestone: P06-S01 · FR-FLK-05 · SC-FLK-017.

When a viewer opens a suspected or confirmed flaky test, the case page explains the saved signs from its latest assessment: retry passes, conflicting outcomes on the same commit, changes between pass and fail on a tracked branch, and the clean-pass rule retaining its classification. A missing snapshot says no explanation has been recorded; an empty snapshot says no signs were found. Stable cases do not show the panel.

The existing scoped case summary is authoritative. Do not recalculate the score, fetch underlying results, expose raw evidence, or introduce subscriptions. Render branch names as literal text. Browser coverage checks the states, exact branch display, access loss, and light/dark accessibility.
