# SDLCopilot

[![test](https://github.com/yonatankarp/sdlcopilot/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/yonatankarp/sdlcopilot/actions/workflows/test.yml) ![Node 24+](https://img.shields.io/badge/node-24%2B-339933?logo=node.js&logoColor=white) ![macOS | Linux | Windows (alpha)](https://img.shields.io/badge/platforms-macOS%20%7C%20Linux%20%7C%20Windows%20%28alpha%29-lightgrey) [![Built with the Claude Agent SDK](https://img.shields.io/badge/built%20with-Claude%20Agent%20SDK-D97757)](https://code.claude.com/docs/en/agent-sdk/overview)

A local kanban board where Claude agents take each ticket through intent → spec → plan → build → checks → review → ship. You approve at the gates: the spec, the plan, and anything the agent asks to run.

![The board: tickets in Needs you, Running and Done columns with status pills](docs/images/board.png)

## Requirements

- Node 24+ and git.
- macOS, Linux or Windows (alpha).
- Sandbox prerequisites for checks, which run in [Anthropic's sandbox runtime](https://github.com/anthropics/sandbox-runtime): nothing extra on macOS; on Linux `bubblewrap`, `socat` and `ripgrep` (Ubuntu 24.04 also `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`); on Windows a one-time `npx @anthropic-ai/sandbox-runtime windows-install --allow-loopback --skip-profile-grant` as admin. Without them the server says what's missing and doesn't start.
- Claude authentication, like Claude Code: your `claude` login, or `ANTHROPIC_API_KEY`.

## Install and first start

```bash
git clone https://github.com/yonatankarp/sdlcopilot.git && cd sdlcopilot
npm install
npm start                          # repos are found under ~/Projects
REPO_ROOTS=~/code,~/work npm start # look somewhere else
```

The first start prints a `http://localhost:3457/#token=…` link, once. Open it; your browser keeps the token.

## Your first ticket

1. Click **New ticket**, pick a repository, choose an intent form (or Blank), and describe the change. Pick the model per phase if you like.

   ![The new-ticket dialog: repository, intent form and models per phase](docs/images/new-ticket.png)

2. Read the spec the agent drafts and approve it, or ask for changes. Then do the same for the plan.

   ![A spec waiting for approval in the ticket drawer](docs/images/approval.png)

3. The build runs, then the checks and a review. A GitHub repo gets a pull request on its own; any other repo gets a Merge button.

   ![A reviewed ticket's changes, with its pull request](docs/images/review-ship.png)

## Common settings

| Env var | Default | Meaning |
|---|---|---|
| `REPO_ROOTS` | `~/Projects` | Folders searched for git repos you can pick |
| `DATA_DIR` | `~/.sdlcopilot` | Database, worktrees, the token's hash |
| `PORT` | `3457` | Bound to 127.0.0.1 only |
| `MAX_BUDGET_USD` | `1` | Per agent run |
| `VERIFY_ALLOWED_DOMAINS` | (none) | Hosts checks may reach; none means no network |

All of them: [configuration reference](docs/guide/configuration.md).

## Documentation

- [User guide](docs/guide/README.md)
- [Upgrading from Agentic SDLC Lab](docs/guide/upgrading.md)
- [Developer docs](docs/development.md)
- [Design notes](docs/design-notes/README.md): how SDLCopilot was built, step by step
