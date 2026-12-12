# Step 01: Foundation, one agent running safely

**Goal:** a ticket goes in, an agent works on it in isolation, you watch it live, approve anything risky, and nothing is lost if the server dies.

Before adding pipeline stages (plan, verify, review), the base has to be trustworthy. An agent with shell access is a remote code execution feature by design, so most of this step is about boundaries.

## What was built

```
POST /api/tickets ──► createWorktree (agent/<id> branch, outside the repo)
                  ──► runner.enqueue ──► SDK query() in the worktree
                                          │
                     canUseTool ◄─────────┤  every tool call the SDK doesn't settle itself
                     ├─ file tool inside worktree → allow
                     └─ anything else → "request" item, status needs_input,
                                         wait for POST /api/requests/:id
                                          │
                     messages ────────────┴─► items (SQLite) + SSE ─► board UI
```

| Piece | File | Notes |
|---|---|---|
| Worktree per ticket | `worktree.ts` | Refuses to start unless `TARGET_REPO` is a git repo with a commit. No fallback to running in the repo itself. |
| Permission gate | `permissions.ts`, `agent.ts` | One policy function, `decide()`. Paths are resolved through symlinks before the inside-the-worktree check. |
| Human in the loop | `agent.ts` (`ask`/`answer`) | Tool approvals and `AskUserQuestion` share one mechanism: a pending request settled by the human, by cancel, or by the run ending. |
| Streaming | `agent.ts` (`toDelta`) | Token deltas go to the browser over SSE but are **not** stored. Only completed blocks are written. |
| Persistence | `store.ts` | `node:sqlite`, no dependency. On startup, unfinished tickets become `interrupted` and their open requests `expired`. |
| Resume | `server.ts` `/messages` | Follow-ups resume the stored SDK session id, so the agent keeps its context. |
| Budget | `server.ts` | `maxTurns` and `maxBudgetUsd` per run. The SDK enforces the budget. |
| Localhost only | `guard.ts`, `server.ts` | Binds 127.0.0.1, checks `Host` (DNS rebinding) and `Origin` (other websites). |
| UI | `public/` | Agent output is rendered with `textContent` only, plus a CSP. |

## Concepts worth being able to explain

**Why worktrees.** Each agent gets its own checkout on its own branch. Parallel agents can't trample each other or your working copy, and "accept the work" becomes a normal git merge. The previous demo fell back to running in the repo itself when git was missing, and an agent rewrote the orchestrator's own code. Refusing is the only safe fallback.

**How SDK permissions are layered.** Roughly in order. (Correction from step 02: before all of these, your login can attach claude.ai connectors, which none of the layers below remove. See [step 02, Decision 3](02-plan-gate.md#decision-3-found-while-testing-the-agent-was-getting-your-claudeai-connectors).)
1. `tools` decides what exists at all. Here that's Read, Glob, Grep, Edit, Write, Bash and AskUserQuestion. No web, no subagents.
2. Settings rules (`allow`/`deny` in `settings.json`) and `allowedTools` are checked next. **Anything they allow never reaches your callback.** That's why this step passes `settingSources: []` and no `allowedTools`.
3. Claude Code's built-in defaults (for example, reads inside the cwd).
4. `canUseTool` gets everything else. This is your policy hook.

Verified with real runs (haiku, about $0.02 each) under these settings:

| Agent action | Result |
|---|---|
| Write `note.txt` inside the worktree | ran without asking |
| Read `/etc/hosts` | stopped for approval |
| Bash `ls ..` | stopped for approval |
| Bash `cat /etc/hosts` | stopped for approval |
| Bash `printf 'hi' > hello.txt && cat hello.txt` | stopped for approval |

Even read-only shell commands and reads outside the worktree reach the gate.

**AskUserQuestion is a permission request.** The agent "asks" by calling a tool. You answer by allowing the call with `updatedInput.answers`, keyed by the exact question text.

**Why deltas aren't persisted.** Writing on every token is the classic way to make an orchestrator slow (the demo rewrote a whole JSON file per token). Completed blocks are the durable record; deltas are a view.

**Crash semantics.** A pending approval is a promise in memory, so a restart can't resume it. The honest state is `interrupted`, and you resume with a follow-up message.

**The UI is an attack surface.** Agent output can contain text from repo files or web pages, which means prompt injection. If that text were rendered as HTML on a page that can approve shell commands, injected text could approve its own `rm -rf`. So: text only, plus a CSP.

## Deliberately left for later

- **Concurrency.** Runs are serial. A shortcut, upgraded in step 08 with a configurable limit (`MAX_PARALLEL`).
- **Markdown rendering.** Needs a sanitizer to be safe. Not worth it yet.
- **Diff, merge, PR, worktree cleanup.** Step 05 (Ship).
- **CLAUDE.md and project settings.** Loading them means loading their permission rules too. Revisited in [step 07](07-context.md): the server reads CLAUDE.md and the skills itself.
- **Auth.** Single user, localhost only.

## Try it

```bash
TARGET_REPO=/path/to/a/scratch/repo MAX_BUDGET_USD=0.05 npm start
```

Create a ticket like *"Create hello.txt containing hi, then run `cat hello.txt` with Bash"* using haiku. The Write runs on its own (it's inside the worktree). The Bash call lands in **Needs you** until you approve it. Check `git -C $TARGET_REPO branch` afterwards: the work is on `agent/<ticket-id>`, and your checkout is untouched.
