# Starting from a GitHub issue

## What it does

For a repo on GitHub, a ticket can start from an open issue instead of a form.

## When it happens

In the New ticket dialog after picking the repo, and then through the ticket's life.

## What you see and do

- Pick an open issue. The server reads its body and the comments by OWNER, MEMBER and COLLABORATOR with `gh` (your login); other comments are left out.
- When the ticket starts, SDLCopilot comments on the issue and sets a label: `agent: needs you`, `agent: stopped` or `agent: pr open`.
- The pull request closes the issue.

## Settings

None.
