# Getting started

## What it does

SDLCopilot is a local kanban board. You describe a change; Claude agents take it through spec, plan, build, checks, review and ship, and you approve at the gates.

## When it happens

Once, when you install it, and each time you start the server.

## What you see and do

**Requirements.** Node 24+ and git, on macOS, Linux or Windows (alpha).

**Sandbox prerequisites.** Checks run in [Anthropic's sandbox runtime](https://github.com/anthropics/sandbox-runtime), which needs nothing extra on macOS; on Linux `bubblewrap`, `socat` and `ripgrep` (Ubuntu 24.04 also `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`; Ubuntu 26.04 fails in CI even with it, not yet diagnosed); on Windows a one-time `npx @anthropic-ai/sandbox-runtime windows-install --allow-loopback --skip-profile-grant` as admin. Without them the server says what's missing and doesn't start.

**Authentication.** The SDK authenticates like Claude Code does: your `claude` login, or `ANTHROPIC_API_KEY`.

**Install and start.**

```bash
git clone https://github.com/yonatankarp/sdlcopilot.git && cd sdlcopilot && npm install && npm start
```

**First start and the token.** The first start prints a `http://localhost:3457/#token=…` link, once. Open it; your browser keeps the token. Only the token's hash is stored. With `OPEN_BROWSER=1` the server opens the link for you. Lost it? See [Troubleshooting](troubleshooting.md).

**Picking a repo.** In the New ticket dialog, choose a repository: git repos found under `REPO_ROOTS` (default `~/Projects`), or a GitHub repo you add. See [Repositories](repositories.md).

## Settings

`REPO_ROOTS`, `PORT`, `OPEN_BROWSER`, `DATA_DIR`. See [Configuration](configuration.md).
