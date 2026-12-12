# Security model

## What it does

Limits what the board, the agents and the checks can reach.

## When it happens

Always.

## What you see and do

- **Token:** printed once, only its hash stored, sent as the `X-SDLCopilot-Token` header. The server listens on 127.0.0.1 only, and requests without a valid token are rejected, so an agent's `curl localhost` can't drive the board.
- **Permission prompts:** commands and questions an agent raises wait for your approval in the drawer.
- **Worktrees:** each ticket works in its own worktree; your checkout is not touched.
- **Check sandbox:** can't read your home folder or the data folder, and has no network unless `VERIFY_ALLOWED_DOMAINS` allows hosts.
- **Caps:** `MAX_TURNS` and `MAX_BUDGET_USD` per run.

## Settings

`MAX_TURNS`, `MAX_BUDGET_USD`, `VERIFY_ALLOWED_DOMAINS`.
