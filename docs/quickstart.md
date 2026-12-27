# Send your first Playwright run

Try three small tests from this checkout. One fails on its first attempt and passes on retry, so you can check that TestPulse received the retry as well as the final outcome. The example uses the workspace reporter and needs no browser binaries or published npm package.

## 1. Start TestPulse

Use a fresh checkout, Node.js 24 and a local Redis 7 instance. See [local mode](ops/local-mode.md) for Redis options and Windows setup. From the repository root, run these commands and leave the terminal open.

```sh
npm ci
npm run local
```

Open [the dashboard](http://localhost:3000), sign up and open the verification link printed in the terminal. Sign in, open **Switch organization or project**, choose **New organization**, then use the switcher again to create a project.

## 2. Create a temporary project key

With that project selected, open [API keys](http://localhost:3000/settings/api-keys). Choose **Generate API key**, give it a recognizable name and choose **Create API key**. Keep the one-time copy dialog open until you have entered the key below.

## 3. Send the example

Open a second terminal in the same repository root. Use Bash or PowerShell. Paste the key at the hidden prompt. Keep it out of command history, screenshots and source control.

### Bash

```bash
(
export TESTPULSE_API_URL=http://127.0.0.1:4000
read -rs -p 'Project key: ' TESTPULSE_API_KEY || exit 1
echo
export TESTPULSE_API_KEY
npx playwright test --config packages/reporter/test/fixtures/playwright.config.ts
)
```

### PowerShell 7.1 or newer

```powershell
$env:TESTPULSE_API_URL = 'http://127.0.0.1:4000'
$env:TESTPULSE_API_KEY = Read-Host 'Project key' -MaskInput
try {
  npx playwright test --config packages/reporter/test/fixtures/playwright.config.ts
} finally {
  Remove-Item Env:TESTPULSE_API_KEY, Env:TESTPULSE_API_URL
}
```

## 4. Check the result

Open [Test Runs](http://localhost:3000/runs) for the same project. The example can finish before you open it. Open the latest run and select **Passed on retry** under **Result status**. Look for **passes on retry**. Switch to **All statuses** to see all three tests. Revoke the temporary key after the exercise and stop local mode with Ctrl+C.

A successful Playwright exit alone does not confirm delivery. If no run appears, check the project, check for a reporter warning, and make sure both variables were set and `TESTPULSE_DISABLED` was not `1`. Use the API origin on port 4000. The web app runs on port 3000. If the key was exposed, revoke it before creating another.

## Bring your own suite

Build and pack locally from the TestPulse root.

```sh
npm run build -w @testpulse/reporter
npm pack -w @testpulse/reporter
```

Copy the resulting tarball into your suite's repository, install it as a dev dependency with `npm install -D ./testpulse-reporter-0.0.0.tgz` (use the filename printed by npm) and keep it available wherever the lockfile is installed. Register the [Playwright reporter](../packages/reporter/README.md) next to your existing reporters. See [GitHub Actions](integrations/github.md), [GitLab CI](integrations/gitlab.md) or [Jenkins](integrations/jenkins.md) for CI setup.
