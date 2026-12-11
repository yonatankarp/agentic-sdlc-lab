# Step 06f: features plug into the core

06c gave every feature its own files, but the same few files still changed in almost every PR: `agent.ts` knew every phase (`if (phase === "review")`, `docReady`, `builtOk`), `server.ts` wired every feature's settings into the runner, `store.ts` carried every feature's columns, and `statuses.ts` listed every feature's statuses. Those files had more than one reason to change. That breaks the single-responsibility principle, whatever their size.

This step inverts the dependency: **the core never names a feature; features name the core.** A new feature is a new folder plus one line in `server.ts` (and one `import` in `main.js` if it has UI).

No behaviour changes. See "How we know nothing changed".

## Layout

```
src/core/          runs tickets; knows no feature
  runner.ts        createLab: the queue, the SDK session, cost, permission requests, cancel; calls the features' hooks
  feature.ts       the contract: what a feature may bring (Feature) and what the core lends it (Core)
  statuses.ts      the core's 7 statuses and the StatusInfo shape; features add theirs
  store.ts         tickets, items, the status log; a migration list per feature
  models.ts        tiers and efforts, per phase the features register
  permissions.ts   the core's rule: file tools inside the worktree run, everything else asks
  sdk.ts           SDK messages → items and streamed text
  web/             the page, events, settings, your answers to requests
src/features/
  gates/           spec and plan phases, their review statuses, approve/send back, spec.md and plan.md
  checks/          the after-build check loop, its statuses and column, "a fix can't edit a test", verification.md
  review/          the review phase (own session), its statuses, review.md
  artifacts/       the audit trail at each milestone; "the agent can't write it"
  ship/            PRs and local merges, its statuses and columns, the diff, PR polling
  debug/           the run record and how each tool call was allowed
  tickets/         the lab's front door: create, follow up, cancel; repos; intent forms
```

## The contract, in Kotlin terms

`Feature` (in `src/core/feature.ts`) is an interface whose every member is optional, like a Ktor plugin with hooks:

```ts
export const checks = (settings: CheckSettings): FeatureFactory => (core) => ({
  name: "checks",
  statuses: { checking: status("Running", "Running checks", "active", { … }), checks_failed: … },
  fields: (t) => ({ checkCommand: commandOf(t.id) }),  // its own column, in the ticket's JSON
  afterBuild: verify,                                  // a step after a successful build
  decide: ({ tool, input, ticket, job }) => …,         // a permission rule
  artifacts: (t, items) => ({ "verification.md": … }),
});
```

| TS | Kotlin |
|---|---|
| `(settings) => (core) => Feature` | a class with two constructors: settings first, then the `Core` it plugs into. Two steps because the core needs every feature's phases before it can run, and a feature's hooks need the core |
| `Feature` with optional members | `interface Feature { val statuses: Map<…>? get() = null; fun decide(call: ToolCall): Decision? = null … }` |
| `PhaseDef` (name, tools, schema, `ownSession`, `onSuccess`) | a `sealed interface Phase` would close the set; here it is open data, because features add phases |
| `on: { milestone, settled, … }` | Spring `ApplicationEventPublisher` listeners, run in a fixed order (registration order) |
| `afterBuild(ctx)` + `ctx.next()` | a chain of responsibility, like a servlet `FilterChain.doFilter` |
| `decide` | a chain of `AccessDecisionVoter`s that can only vote "ask": the first feature that answers wins, then the core's rule, then you are asked |
| `core.feature("checks")?.setCommand(…)` | an optional bean (`ObjectProvider<Checks>.ifAvailable`): gates works without checks |

### Statuses: a runtime registry, not a union type

Before, `Status` was `keyof typeof STATUSES`, a union the compiler checked. Now each feature brings its statuses, so the full list is only known at run time. `setStatus` throws on a status no feature registered, and the tests catch a typo the first time it runs.

TypeScript has a way to keep the compile-time check: *declaration merging*. Each feature would add its statuses to one interface from its own file (`declare module "../core/statuses.ts" { interface Statuses { checking: true } }`). Kotlin has nothing like it. The closest is a sealed class whose subclasses live in other modules, which Kotlin forbids. Here it costs more than it gives: the page already gets the statuses from the server, so most of the list was never compile-time checked anyway.

### The order is part of the contract

`server.ts` lists the features, and that order is how they run:

- **After a build:** checks, then review. The review starts only when checks pass.
- **When a run ends:** the milestone (artifacts commits the audit trail), then `settled` (ship opens the PR). The PR therefore contains the final audit commit. `test/lab.test.ts` checks this order.
- **Permission rules:** checks' "a fix wants to change a test" comes before the core's "inside the worktree".

### What a feature can't break

- **A feature can only make a tool call ask you.** It can never allow one. If features could allow, a rule placed before the core's would skip "nothing under `.git`, nothing outside the worktree".
- **A phase no installed feature runs fails the ticket.** Remove gates and a ticket still in its spec phase gets an error card instead of a run. Running that phase as a build would hand it Edit, Write and Bash.
- **A hook that throws is logged.** The other features' handlers, the queue and the server keep going.
- **A ticket with no model for a phase** (one from before the phase existed) runs on today's default for it.

### What stays the core's

The SDK session and its cost stay in the core. A review runs in a session of its own, because its prompt must not carry the build's conversation. `ownSession: true` on the phase tells the core so. The core does the bookkeeping: the review's cost is counted, and the build's session stays the one a fix resumes. Features only say what they need.

## The database: who owns a column, not where it is

Migrations 1 to 7 have shipped, so they stay as they are (`user_version` 7). `check_command`, `base_branch` and `pr_url` stay in `tickets`. Only the feature that owns a column reads or writes it: checks owns `check_command`, ship owns `base_branch` and `pr_url`. The core's `Ticket` type no longer has those fields. A feature adds its columns to the API through `fields`.

A feature that needs a table brings `migrations`: SQL statements, run once each, in order, tracked per feature in `feature_migrations`. It is Flyway with one history per module.

## What a new feature still touches

- `src/server.ts`: one line in `features` (and its settings, if it has any);
- `public/js/main.js`: one `import` if it has UI. Its stylesheet and its markup (the Spec first box, the Changes section) come from its own JS file now, not `index.html`.

What is still shared, on purpose:

- the frozen migrations above;
- one status flag, `shippable`, in `StatusInfo`. Moving it to ship would change the `/api/statuses` JSON;
- review imports `handoff` from gates (the spec and plan a fresh session starts from), and checks' last fix round runs on the `plan` phase's model. Both fall back cleanly when gates isn't installed.

## How we know nothing changed

- **The API.** The step-06e code and this branch ran side by side on copies of the same database, and the snapshot script compared every endpoint. It also compared `/api/statuses` and ten tickets, one in every status. Bodies are compared with sorted keys, because a feature's fields now come after the core's in the JSON. Key order means nothing to a JSON reader. The only differences: the data folder's path, and `GET /` is smaller because feature markup moved into JS.
- **The runner.** The agent tests changed only how they build the lab. No expected value changed: three assertions now read `checkCommand` through `lab.view`, with the same expected values.
- **Closed for modification.** `test/lab.test.ts` runs the core with zero features: a ticket is a build that ends done. It also plugs in a "triage" feature that exists only in the test file: its phase, status, field, route and hooks work without editing `src/`.
- **Live.** A ticket was created (it started in the spec phase) and cancelled. Statuses arrived over SSE with the feature fields, and the audit commit landed. The board and drawer were checked in the browser.

Two small changes are visible:

- `intent.md` now lists every phase's model, the review's included;
- a fix after failing checks is labelled "fix after checks" in Debug, even after a review round. Before, it said "fix after review".

The tests also found an old race: a cancel in the instant between a document becoming ready and its run finishing is recorded twice. It is the same as before this step, and a click through the UI can't land in that window.

## Try it yourself

1. Write a `notify` feature that logs a line when a ticket settles as `done`. Which files did you touch?
2. Give `notify` a table of its own: `migrations: ["CREATE TABLE notifications (ticket_id TEXT, ts INTEGER)"]`. Restart the server twice, then look in `feature_migrations`.
3. Remove `review(...)` from `server.ts` and run a ticket. What happens after the checks pass, and which line in `runner.ts` makes it so?
4. Swap `artifacts()` and `shipping()` in the list. Which test fails, and what would go wrong in a real PR?
