# S-115: GitHub check run and setup guide

Milestone: P07-S04 tasks 4 to 6 · FR-GH-03, FR-GH-04.

- With `github: { checkRun: true }` (or `TESTPULSE_GITHUB_CHECK_RUN=1`) the reporter creates one completed check run on the pull request head commit, or `GITHUB_SHA` on other events, with the run summary as its output and an annotation per failed test (up to 1,000, sent 50 per request).
- The pull request comment and job summary gain environment switches (`TESTPULSE_GITHUB_COMMENT`, `TESTPULSE_GITHUB_SUMMARY`), and the GitHub API base accepts a loopback `http` address like the ingestion URL does, so the reporter's own acceptance test drives a fake GitHub end to end.
- Shared GitHub request code moves to `packages/reporter/src/github/client.ts`. Every failure prints one warning and keeps Playwright's exit status; there are no retries.
- `docs/integrations/github.md` documents the options, permissions and a workflow example.

Acceptance: SC-GH-003, SC-GH-004. Not yet: a real smoke run in this repository's CI, which needs the reporter wired into a workflow with a TestPulse API key secret.
