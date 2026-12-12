# Step 03e: a model per phase

Each phase runs on its own tier and effort. By default the spec and the plan run on the strong tier with high effort, because they decide what gets built and how. The build runs on the balanced tier with medium effort and follows the plan. The build also starts in a new session holding only the approved documents, so whatever the plan didn't write down never reaches it.

| Phase | Default | Why |
|---|---|---|
| spec | strong, high | Every decision about behavior is made here (step 03c) |
| plan | strong, high | Every decision about the code: files, functions, tests, by name |
| build | balanced, medium | Follows the plan; the checks catch what it gets wrong |
| last fix round | the plan's tier | The build's tier failed every round before it |

**Tiers, not model names.** Tickets, settings, the API and the form say `strong`, `balanced` or `fast`. One table in `src/models.ts` says which model each tier is (today `opus`, `sonnet`, `haiku`); `MODEL_STRONG`, `MODEL_BALANCED` and `MODEL_FAST` change it without touching code. That table is the only place a vendor's model names appear.

The runner itself is built on the Claude Agent SDK: sessions, tools, the permission callback, structured output. Another vendor would still need a runner of its own. Tiers keep the rest out of it, though: the database, the API, your settings and the audit trail don't change when the models do.

`effort` is how much the model thinks before it answers (`low` to `max`). The SDK sends it with each run. A model without effort levels ignores it.

| Piece | Where |
|---|---|
| Tiers and the model each stands for, efforts, the defaults, a ticket's overrides, escalation | `src/models.ts`: `modelSettings`, `ticketModels`, `modelFor` |
| The model and effort for each run; the build in a new session; cost added up across sessions | `src/agent.ts` |
| What the build starts from: the spec (or the request) and the plan | `src/phases.ts`: `buildPrompt`, `Handoff` |
| `models` and `prior_cost_usd` columns (migration 4) | `src/store.ts` |
| `GET /api/models`; `models` on a new ticket | `src/server.ts` |
| The "Models" section of the new-ticket form | `public/app.js`, `public/index.html` |

## Where it comes from

Step 03c made the spec and the plan complete, so that "a smaller model can build from it". This step puts that claim to work: if the plan really leaves nothing open, a cheaper model can build from it alone. If it doesn't, the failures show where the plan was thin, and the last fix round falls back to the model that wrote it.

## Decisions

You chose:
- **Tiers instead of the vendor's model names**, named `strong`, `balanced` and `fast`: they say what you trade (capability against speed and cost), not how big a model is.
- **Server defaults plus a per-ticket override.** The form shows the defaults under "Models", and a hard ticket can build on the strong tier.
- **A fresh build session, from the documents.**
- **Escalation on the last fix round only.**

What a fresh session means, and why it matters:

- **Before:** the build resumed the plan's session. It saw the whole conversation: the spec draft, your answers to the agent's questions, your feedback, the plan.
  - That was convenient, and it hid gaps. Anything you said that never made it into the documents still reached the builder.
  - It also cost more once the build runs on another model. The prompt cache belongs to one model, so a build on the balanced tier resuming a strong-tier session pays for the whole history again, uncached.
- **Now:** the build starts with `<spec>` (or `<request>` when you skipped the spec) and `<plan>`, and nothing else. That's the hand-off the playbook describes: the documents are the interface between stages.
  - In Kotlin terms, the build used to be an inner class that could reach into its outer class's state. Now it's a separate service that gets a DTO.

Mine:

- **The fix rounds resume the build's own session.** A fix needs what the build just did and why, and that conversation is the build's.
- **Cost adds up across sessions.** The SDK reports `total_cost_usd` per session, counting every resumed turn. The ticket keeps `priorCostUsd`, the cost of its earlier sessions; a run's cost is that plus its own session's total. Before this, starting a new session would have reset the ticket's cost to the build alone.
- **A ticket keeps the model each tier stood for when it was created.** Change `MODEL_BALANCED` and new tickets use the new model; a ticket in the middle of its fix rounds doesn't switch, and its record stays true.
- **Every result and document card says what ran it**, tier and model: "$0.04 · 6 turns · balanced (medium), sonnet". So does `ticket.md`. An audit trail records what actually ran; a tier alone can mean different models over time.
- **A bad `TIER_*` value stops the server at startup** ("TIER_PLAN: tier must be one of strong, balanced, fast"), and a bad `models` on a new ticket gets a 400. Neither falls back silently. `MODEL_*` takes any name the SDK accepts: an alias or a full model id.
- **Older tickets** get their one model for every phase, with effort `high`, and a tier guessed from the model's name.
- **The default mapping uses aliases** (`opus`, `sonnet`, `haiku`), so each tier follows the newest model of its kind without code changes.

## Tried for real

The server ran against the scratch repo with the build's default set to the fast tier with low effort:

- `GET /api/models` returned the defaults with the override.
- The form's "Models" section showed the defaults for each phase. After changes, resetting the form put them back.
- Each select has an accessible name ("build tier", "build effort").
- A tier that doesn't exist and a `models` that isn't an object were refused with a message naming the field.
- A ticket from before this step showed its one model, so migration 4 kept existing data.

No ticket ran through a real agent for this step. The unit tests drive a fake agent: which model and effort each run gets, the fresh build session and its prompt, cost across sessions, and the escalation.

## What it doesn't do

- **Pick the model from the ticket.** A rule like "a high-risk ticket builds on the strong tier" would need a risk field (step 03d's exercise) and a place to decide it.
- **Escalate more than once, or anything but the build.** A spec or plan that goes wrong is your call to send back.
- **Measure whether the cheap build is good enough.** That's step 06's eval set: the same tickets on two settings, compared.
- **Change a ticket's models after it starts.**

## Exercise

1. Run the same small ticket twice, once with the build on fast/low and once on balanced/medium. Compare the cost, the fix rounds, and the diff. Where did the fast tier need the plan to say more?
2. Should a follow-up message on a finished ticket run on the build model, or let you choose? Where would that choice go: the message API, the runner, or `modelFor`?
