# Shipping

## What it does

Gets the finished work out of the ticket's worktree.

## When it happens

After the review passes.

## What you see and do

- The **Changes** section of the drawer shows the diff.
- A GitHub repo gets a pull request on its own.
- Any other repo gets a **Merge** button, which merges locally into a clean checkout on the branch the ticket started from.
- When the pull request is merged or closed, or after a local merge, the worktree is removed. The server checks pull requests every `PR_POLL_MIN` minutes.

## Settings

`PR_POLL_MIN`.
