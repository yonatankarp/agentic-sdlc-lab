# Evals

## What it does

Measures how a model does the build on small tasks, with tests the agent never sees.

## When it happens

When you run it; it is not part of a ticket.

## What you see and do

```bash
npm run eval -- --models fast/low,balanced/medium --budget 1
```

It reports pass rate, cost, turns and time per model. **It makes real API calls**; `--budget` stops it at that many dollars. Results are written to `evals/results/`.

## Settings

`MODEL_STRONG`, `MODEL_BALANCED`, `MODEL_FAST` choose the models behind the tiers.
