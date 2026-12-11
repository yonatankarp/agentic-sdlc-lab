# Step 02: Plan gate, a human approves the plan before any code is written

**Goal:** every ticket starts with a read-only planning run. The agent investigates and writes a plan. You approve it, or send it back with feedback. Only an approved plan unlocks the tools that change code.

This is the first real stage of an agentic SDLC. The idea interviewers usually want to hear: **the cheapest place to catch a wrong approach is before any code exists.** Reviewing 20 lines of plan is faster than reviewing 400 lines of diff built on a misunderstanding.

This step also ships the lesson 2 exercise (allow exact `git status` / `git diff`), plus a hole that exercise uncovered. See [the end of this doc](#also-in-this-step-the-lesson-2-exercise).

## The flow

```
POST /api/tickets ─► phase=plan, prompt wrapped by planPrompt()
                     tools = Read, Glob, Grep, AskUserQuestion   (nothing that writes or runs)
                       │
                       ▼  result: success
                     final message ─► "plan" item (state: pending), status plan_review
                     the run ENDS here: no process waits for you
                       │
   POST /api/tickets/:id/plan
   ├─ {approve:false, feedback} ─► plan item: changes_requested
   │                               resume same session, revisePrompt(feedback), still read-only ─► new plan item
   └─ {approve:true, feedback?} ─► plan item: approved, phase=build
                                   resume same session, buildPrompt(note), all tools ─► done
```

| Piece | File | Notes |
|---|---|---|
| Phase definition | `phases.ts` | Which tools each phase gets, and the three prompts. This file *is* the process. |
| Read-only tool list | `permissions.ts` (`PLAN_TOOLS`) | Next to `TOOLS`, so every tool list is in the security file. |
| Phase on the ticket | `store.ts` | New `phase` column, added by the first real migration. |
| Plan as an outcome | `agent.ts` (`run`) | In the plan phase a successful result becomes a `plan` item and `plan_review`, not `done`. |
| Review | `agent.ts` (`reviewPlan`), `server.ts` | `POST /api/tickets/:id/plan`. Returns 409 unless a plan is waiting. Feedback is required to send a plan back. |
| UI | `public/app.js` | Plan card with Approve / Request changes. `plan_review` lives in "Needs you". |

## Decision 1: our own read-only phase, not the SDK's plan mode

The SDK has `permissionMode: "plan"`: the agent plans and then calls an `ExitPlanMode` tool. I tried it before writing any code:

| | SDK plan mode | Own read-only phase |
|---|---|---|
| Where the plan ends up | `ExitPlanMode`'s input has no plan field (see `sdk-tools.d.ts`). Its output has a `filePath`, so the plan most likely goes to a file outside the worktree. (Inferred from the types. My probe never got as far as the call.) | The run's final message. `result.result` gives it to us directly. |
| Who enforces "no edits" | The mode, plus the model following the protocol | The `tools` list: Edit, Write and Bash don't exist in the session |
| Testable with the fake `query()` | Needs the `ExitPlanMode` protocol emulated | Yes, just the options and a result message |
| Measured cost, same toy task | $0.28 after 2 turns, cut off by the budget. Not comparable: the connectors from Decision 3 were attached. | $0.018 |

Cost didn't decide this. The deciding row is the second one. **The gate should be enforced by code, not by the model behaving well.** If the plan-phase session has no Write tool, no prompt injection can make it write.

The prompts in `phases.ts` only tell the model what we *want* (a plan in four sections). The tool list decides what it *can* do. Keep those two separate. It's the same split as policy vs. mechanism in lesson 2.

## Decision 2: end the run at the plan, don't park it

There are two ways to wait for your approval:

1. **Park.** Keep the SDK run alive, blocked on a promise (like a tool approval), until you click Approve.
2. **End and resume.** Let the run finish, store the plan, and start a *new* run later with `resume: sessionId`.

I chose 2. You might review the plan the next morning. A parked run holds a process open all night, and a server restart (`markInterrupted`) kills it. An ended run costs nothing while it waits, and `plan_review` survives a restart. There's a test for that in `agent.test.ts`.

Each resumed run gets its own `maxBudgetUsd`. I measured this: a $0.002 budget did not stop a resumed session whose lifetime total was $0.004. `total_cost_usd`, on the other hand, is cumulative for the session, which is why the ticket's cost is assigned rather than added.

Resume keeps the full conversation, so the build run "remembers" the plan it wrote. That's why `buildPrompt()` can just say "the plan is approved" without pasting the plan in.

**Kotlin mapping:** this is the difference between a coroutine suspended on a `CompletableDeferred` (park) and a saga that persists its state and continues when the next event arrives (end and resume). Anything a human approves should be a saga.

A trap I found in the SDK docs and avoided: phase instructions can't go in `systemPrompt.append`. The system prompt is recorded on the first request and **reused as-is on resume**, so a different append on the build run would be silently ignored. Phase instructions go in the user message instead.

## Decision 3 (found while testing): the agent was getting your claude.ai connectors

The first end-to-end run had two strange numbers. The plan cost $0.019, but the revision run cost **$0.17 for two turns** and hit the budget. The session transcript (`~/.claude/projects/<cwd>/<session>.jsonl`) showed why. A few turns in, the session received a 165 KB `deferred_tools_delta`: **the account's claude.ai connectors (mail, drive, calendar and the like)**, attached through the login.

Neither `tools` nor `settingSources: []` turns those off. `tools` only covers built-in tools, and connectors don't come from settings files.

Two problems:
- **Security.** Our gate failed closed, because `decide()` returns "ask" for unknown tools. But a prompt injection in the repo could have asked you to approve something like "send an email", and the approval card would have looked legitimate.
- **Cost.** Tens of thousands of tokens of connector descriptions on every turn.

Fix: `strictMcpConfig: true, mcpServers: {}` ("only the MCP servers I pass, which is none"). I measured the same prompt three ways:

| Config | Connectors in transcript | Cost |
|---|---|---|
| Default | yes | $0.0174 |
| `strictMcpConfig: true` | no | $0.0007 |
| `ENABLE_CLAUDEAI_MCP_SERVERS=false` env | no | $0.0004 |

After the fix the whole smoke ticket cost **$0.0039**: plan, revision, approval, build, and a passing `node --test`. The revision step alone dropped from $0.17 to under $0.001.

**Interview point:** "What does your agent have access to?" isn't answered by reading your config. You answer it by looking at what the session actually received. The transcript is the source of truth. This also corrects step 01's layering list: there's a layer 0, *what the account attaches*.

## Concept: schema migrations without a library

Step 01 created tables with `CREATE TABLE IF NOT EXISTS`. That works until you need to *change* a table. `store.ts` now has the smallest real migration system:

```ts
const MIGRATIONS = [ `CREATE TABLE IF NOT EXISTS ...`, `ALTER TABLE tickets ADD COLUMN phase ...` ];
// PRAGMA user_version = how many have run. Each one runs in a transaction with its version bump.
```

- **Kotlin mapping:** this is Flyway in 20 lines. `MIGRATIONS[i]` is `V{i+1}__*.sql`, and `user_version` replaces `flyway_schema_history`.
- **Rule:** never edit a migration that has shipped. Add a new one.
- Migration 1 keeps `IF NOT EXISTS` on purpose. A step-01 database has the tables but `user_version = 0`, so migration 1 must be a no-op there.
- Old tickets get `phase = 'build'` through the column default, because they had no plan. `test/store.test.ts` builds a real step-01 database file and migrates it.

## Concept: let the compiler find every place a change must reach

Adding `phase` to `Ticket` made `tsc` list every place that builds a `Ticket` (server, tests) as an error. That's the same experience as adding a non-null constructor parameter to a Kotlin data class.

The new `"plan_review"` status needed a manual search instead: `FINISHED` lists, UI columns, `markInterrupted`. Those are plain string arrays, not tied to the `Status` type. That's the `as const` exercise from lesson 1. Do it and the compiler would catch those too.

## What was deliberately left out

- **Skipping the plan for small tickets.** Every ticket plans. A "skip plan" checkbox is easy to add once it's clear which tickets don't need one.
- **Editing the plan text directly.** You give feedback and the agent revises. Hand-editing would mean the agent's conversation no longer matches the plan it's "following".
- **Plan stored outside items.** The plan is an item, with the verdict and feedback in its `meta`. A `plan` column would duplicate it.
- **Bash in the plan phase.** Even `git log` would help planning, but "read-only by construction" is a cleaner guarantee than "read-only except these commands".
- **Duplicate text.** The plan's text is also the agent's last message. The UI hides that message when a plan card follows it. The database keeps both.

## Try it

```bash
npm test                         # 19 tests, no tokens spent
TARGET_REPO=/path/to/repo npm start
```

1. Create a ticket. Watch it read files (no edits are possible) and land in **Needs you** with a plan card.
2. Write feedback, click **Request changes**. A new plan appears, and the old card shows "changes requested" with your note.
3. Click **Approve and build**. The ticket moves to phase `build` and starts editing.
4. Check the worktree: `git -C ~/.agentic-sdlc-lab/worktrees/<id> status` is clean until step 3.

## Exercise

Add an **"Approve, skip review"** fast path for tiny tickets, without weakening the gate:

1. Add `planFirst: boolean` to `POST /api/tickets`, default `true`.
2. When it's `false`, create the ticket in phase `build` and enqueue the raw prompt.
3. Write the test first: a ticket created with `planFirst: false` gets `TOOLS`, never `PLAN_TOOLS`. A ticket created without the field still plans.
4. Question to answer in the PR description: could the *agent itself* create a ticket that skips planning? Hint: what can an approved Bash command reach, and what does `guard.ts` do with a request that has no `Origin` header?

   Answer it before you read [step 02b](02b-api-token.md): that step is the fix for the gap this question points at.

## Also in this step: the lesson 2 exercise

`permissions.ts` now allows exactly `git status` and `git diff` without asking. The tests show that `&&`, `;`, `$( )`, `>` and an embedded newline still ask.

Writing it uncovered a real hole. An exact allowlist controls which *command* runs, but not what the command *reads*. Git reads its config through the worktree's `.git` file, which step 01 let the agent write without asking. So the agent could point `.git` at a folder it made, with `core.fsmonitor = <any shell command>`, then run the "safe" `git status`. I reproduced this in a scratch repo before fixing it.

Now any file-tool path with a `.git` segment asks:
- checked on the resolved path, so a symlink can't hide it
- compared case-insensitively, because on macOS `.GIT/config` is the same file
- `.gitignore` is still allowed
