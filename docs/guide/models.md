# Models and effort

## What it does

Each phase (spec, plan, build, review) runs on a model tier with an effort level.

## When it happens

Chosen when the ticket is created; applied per phase.

## What you see and do

- Tiers: strong, balanced, fast, each mapped to a model by `MODEL_STRONG`, `MODEL_BALANCED`, `MODEL_FAST`.
- Defaults per phase: spec and plan `strong:high`, build `balanced:medium`, review `strong:high`. Effort: low, medium, high, xhigh, max.
- Override any phase for one ticket in the New ticket dialog.
- The build runs in a fresh session, from the approved documents alone.
- The last fix round runs on the plan's model.

## Settings

`TIER_SPEC`, `TIER_PLAN`, `TIER_BUILD`, `TIER_REVIEW`, `MODEL_STRONG`, `MODEL_BALANCED`, `MODEL_FAST`.
