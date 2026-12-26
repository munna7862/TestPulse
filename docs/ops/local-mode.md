# Local mode: run TestPulse on your own computer

`npm run local` starts the whole app on one computer, with no hosting: the web app, the API with its
background workers, PostgreSQL and Redis. It works on Windows, macOS and Linux. The hosted setup
(`docs/ops/free-tier-deployment.md`) is unchanged.

## First time

You need Node.js 24 and Git. Redis 7 comes from whichever of these the computer already has:

| Redis source | How local mode uses it |
| :--- | :--- |
| A Redis already running on this computer (`REDIS_URL` in `.env`, or port 6379 or 6380) | Uses it as is |
| `redis-server` or Memurai on the PATH | Starts it on port 6380 while local mode runs |
| WSL (Windows) with `redis-server` installed in Ubuntu | Starts it inside WSL on port 6380 |

If none is found, local mode stops and lists the one-time options. On Windows the simplest is WSL:
`wsl --install` in PowerShell, restart, then `sudo apt install redis-server` in Ubuntu. Docker is not used,
in line with AGENTS.md (no Docker on dev machines).

Then, in the repository folder:

```powershell
npm install
npm run local
```

Open http://localhost:3000 and sign up. Local mode never sends real email: the verification link is printed
in the terminal after `Verification URL:`. Open it in the browser to finish signing up.

## Every day

```powershell
git pull
npm install
npm run local
```

After `git pull`, local mode rebuilds once (a few minutes); otherwise it starts in under a minute.
Press Ctrl+C to stop everything. Your data stays in `.pg-dev/`.

## What it does

1. Starts PostgreSQL 16 in its own process (embedded, data in `.pg-dev/`, the same folder as `npm run db:start`).
   If PostgreSQL is already running on port 5433, it uses that.
2. Finds or starts Redis (table above). Set `LOCAL_REDIS_VIA=redis-server` or `wsl` to pick one way. A Redis that
   local mode starts saves its data to `.local-mode/` when it stops, so queued emails and webhooks wait for next time.
3. Applies migrations to the local database only. A hosted `DATABASE_URL` in `.env` is never used in local mode,
   and email always goes to the terminal (`MAIL_TRANSPORT=console`).
4. Builds again whenever the code or `package-lock.json` changed since the last build (`npm run local -- --rebuild`
   forces it), then starts the API on port 4000 with
   workers in-process and the web app on port 3000.
5. Keeps sign-in secrets for this computer in `.local-mode/secrets.json` (git-ignored), so sessions survive restarts.

## Sending test results to it

Point the Playwright reporter at `http://localhost:4000` with a project key created in the app. Test runs on
this computer then show live. GitHub's hosted runners cannot reach a laptop, so CI runs need the hosted setup.

## Checked in CI

The **Local mode** workflow (`.github/workflows/local-mode.yml`) runs `npm run local -- --smoke` twice on
Windows (Redis in WSL) and on Ubuntu (`redis-server`): it starts everything, checks the database and Redis are
up, signs up a user and sees the verification email, then stops. The second run checks a restart with an
existing database and build, and a last step checks that nothing is left listening on ports 3000, 4000, 5433
or 6380. Pressing Ctrl+C in a real terminal is not part of the workflow.
