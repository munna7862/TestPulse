# S-114: Pull request comment from the reporter

Milestone: P07-S04 task 3 (and the warning half of task 5) · FR-GH-02, FR-GH-04.

- With `github: { prComment: true }` on a `pull_request` or `pull_request_target` run, the reporter posts the run summary as one pull request comment through the GitHub REST API with the workflow's `GITHUB_TOKEN`. It finds its earlier comment by a hidden marker (up to 1,000 comments) and updates it, so re-runs never add a second one.
- The summary endpoint is read once and shared by the job summary and the comment. Bodies over 60,000 characters are cut at a line break with a link to the full run.
- Any GitHub or summary failure (fork read-only token, 403, rate limit, network) prints one warning and leaves Playwright's exit status alone. No new dependency: the reporter uses `fetch`, and tests stub it instead of using MSW.

Acceptance: SC-GH-002, SC-GH-004 (comment part). Not yet: check run with annotations (task 4), retry on rate limits and the setup guide in `docs/integrations/github.md` (tasks 5 and 6).
