# S-153: Hostile test text stays inert on the run page

Milestone: P05-S03 (security half) · FR-SEC-05. Test-only.

- A new browser test opens a run whose failed result has an `<img onerror>` and `javascript:` text in its title, a
  `<script>` and `<b>` in its error message, a `javascript:` link in its stack trace, and ANSI colour codes in both.
- It checks the title, message and stack show as the literal text, ANSI codes are removed, no image, bold, script or
  `javascript:` link is created, nothing runs (no global set, no dialog).
- A second test opens a test case whose title, suite, file path, tag and latest failure carry the same kind of
  payloads, and checks the heading, breadcrumb, tag and failure text show literally and nothing runs.
- Comments were already covered by `AnnotationFeedView.test.tsx`; the catalog now lists both.

Acceptance: SC-SEC-008 (run page, test case page and comments).
Not yet: the same check on the list views (flaky tests, quarantine dashboard, search), so FR-SEC-05 stays In progress.
