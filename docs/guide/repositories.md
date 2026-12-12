# Repositories

## What it does

Chooses which repository a ticket works on, and keeps your own checkout untouched.

## When it happens

When you create a ticket.

## What you see and do

- Local repos: git repos found up to 3 levels under the `REPO_ROOTS` folders.
- GitHub repos: add one in the dialog; it is cloned into the data folder and fetched before each ticket.
- `TARGET_REPO` adds one more repo and preselects it.
- Only these can be chosen; anything else is rejected with an error saying the path is outside the folders SDLCopilot may use.
- Each ticket gets its own branch and worktree under the data folder. Your checkout is never touched.

## Settings

`REPO_ROOTS`, `TARGET_REPO`, `DATA_DIR`. See [Configuration](configuration.md).
