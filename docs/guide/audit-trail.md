# The audit trail

## What it does

Each ticket leaves its documents in its own branch.

## When it happens

At each milestone of the ticket (for example spec approved, plan approved, done).

## What you see and do

`docs/agentic/<date>-<slug>-<id>/` holds the intent, spec, plan, checks, review and approvals. The server commits them as `sdlcopilot <sdlcopilot@localhost>` with the message `sdlcopilot: <milestone> (<ticket id>)`. Agents must ask before writing there.

## Settings

None.
