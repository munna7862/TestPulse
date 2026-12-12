# S-152: The packed reporter works in a clean project

Milestone: P10-S07 (local half) · FR-REP-09. Test-only.

- A new acceptance test builds the reporter with its own tsup config into a scratch folder, runs `npm pack` offline with
  scripts off, and unpacks the tarball into a clean project whose only other package is the `@playwright/test` peer.
- It checks that the tarball holds only `dist/`, the README and `package.json`, that every file named in `exports` is
  in it, that the manifest declares no runtime dependency on `@testpulse/shared`, and that no built file loads
  `@testpulse/shared` or `zod`.
- Every `exports` entry is loaded from the clean project with both `import` and `require`, and each gives the reporter
  class. Marking `@testpulse/shared` external in the build makes two of the three checks fail.

Acceptance: SC-REP-011.
Not yet: publishing to npm with provenance (P10-S07 release workflow). The bundle also inlines the whole
`package.json` to read the version; trimming that is a separate change.
