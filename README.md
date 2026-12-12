# Agentic SDLC Lab

A kanban board that runs coding agents (via the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)) through a software delivery pipeline, built up one step at a time as a learning reference.

Each step is a branch/commit with a write-up in [`docs/steps/`](docs/steps/) explaining what was built, why, and what was deliberately left out.

The lessons in [`docs/lessons/`](docs/lessons/) walk through the code line by line, with Kotlin comparisons:

- [Lesson 3: how `agent.ts` drives the agent](docs/lessons/03-agent-loop.md) (the SDK message stream, the queue, waiting for approvals)

## Roadmap

| Step | Pipeline stage | Concept | Status |
|---|---|---|---|
| [01](docs/steps/01-foundation.md) | Implement | One agent runs safely: worktree isolation, permission gate, streaming, persistence, crash recovery | ✅ |
| [02](docs/steps/02-plan-gate.md) | Plan | Agent drafts a plan read-only, a human approves it before any code is written | ✅ |
| [02b](docs/steps/02b-api-token.md) | Harden | The API needs a token, so an agent's `curl localhost` can't drive the board | ✅ |
| [03](docs/steps/03-verify.md) | Verify | The planner proposes a check command you approve; the server runs it in a sandbox after each build, and the agent fixes failures (bounded) | ✅ |
| [03b](docs/steps/03b-artifacts.md) | Audit | Each ticket's intent, plan, checks and approvals are committed to its branch, written by the server | ✅ |
| [03c](docs/steps/03c-spec.md) | Spec | Before the plan (how), the agent drafts the requirements (what and why) with you; you approve them, then it plans against their acceptance criteria | ✅ |
| [03d](docs/steps/03d-intent-template.md) | Intent | New tickets start from a form, like a GitHub issue: Feature (the playbook's intent sections) or Bug, in GitHub's issue-form YAML; a repo can commit its own | ✅ |
| [03e](docs/steps/03e-phase-models.md) | Hand-off | A tier and effort per phase (strong, balanced, fast; one table maps tiers to models): a strong model decides (spec, plan), a cheaper one builds in a new session from the approved documents alone; the last fix round escalates | ✅ |
| [04](docs/steps/04-review.md) | Review | After the checks pass, a reviewer agent with fresh context checks the diff against the spec and plan and writes `review.md`; blocking findings go back to the build (bounded). Fix runs may not edit tests without asking | ✅ |
| [04b](docs/steps/04b-repos.md) | Repos | Pick the repository per ticket in the UI: git repos found under `REPO_ROOTS`, or a GitHub repo cloned on request; `TARGET_REPO` is optional | ✅ |
| [05](docs/steps/05-ship.md) | Ship | A diff view; once the review passes, a GitHub repo gets a pull request on its own, any other repo a local merge on your button; a merged or closed PR removes the worktree | ✅ |
| [06](docs/steps/06-observe.md) | Observe | A Debug tab per ticket (each agent run's tokens, cost and time; the status timeline; every tool call with its result and how it was allowed; commands and skills), and Markdown in the conversation | ✅ |
| [06c](docs/steps/06c-slices.md) | Feature slices | No behaviour change: each feature owns its files (routes, flow, UI modules, CSS), so a new feature stops touching the same five files | ✅ |
| [06d](docs/steps/06d-new-ticket-dialog.md) | New-ticket dialog | The page is the board; tickets are created in a dialog the New ticket button opens | ✅ |
| [06e](docs/steps/06e-design.md) | Design pass | Apple-HIG styling; status pills and progress on cards; the decision pinned in the drawer; design tokens | ✅ |
| [06f](docs/steps/06f-features.md) | Features plug in | No behaviour change: the core never names a feature; phases, statuses, permission rules, columns and hooks come from `src/features/*` | ✅ |
| [06b](docs/steps/06b-evals.md) | Evals | `npm run eval`: the build runs on small tasks with tests it never sees, per model; pass rate, cost, turns and time. Unattended, so the agent's Bash runs in the SDK's sandbox | ✅ |
| [07](docs/steps/07-context.md) | Context | Every session gets the repo's CLAUDE.md (with its @imports) and its skills, read at the commit the ticket started from, without the repo's settings; a skill can't grant tools that skip your approval | ✅ |
| [07b](docs/steps/07b-issues.md) | Issue tracker | For a repo on GitHub, the new-ticket dialog starts a ticket from an open issue: its body and the comments of people with write access, read by the server with gh. The lab comments on the issue and the PR closes it | ✅ |
| [08](docs/steps/08-scale.md) | Scale | Up to 3 tickets at once (`MAX_PARALLEL`); the agent's Bash runs in the step 03 sandbox without asking (leaving it still asks); the board has a swimlane per repo | ✅ |

The roadmap follows Anthropic's [AI-native SDLC playbook](https://claude.com/resources/articles/the-ai-native-sdlc-playbook) where it fits a single-user tool: intent → spec → plan → build → verify → review → ship, each stage leaving a committed artifact the next one reads. Production monitoring is out of scope.

## Run

Requires Node 24+ and git, on macOS, Linux or Windows (alpha). Checks run in [Anthropic's sandbox runtime](https://github.com/anthropics/sandbox-runtime), which needs nothing extra on macOS; on Linux `bubblewrap`, `socat` and `ripgrep` (Ubuntu 24.04 also `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`; Ubuntu 26.04 fails in CI even with it, not yet diagnosed); on Windows a one-time `npx @anthropic-ai/sandbox-runtime windows-install --allow-loopback --skip-profile-grant` as admin. Without them the server says what's missing and doesn't start. The SDK authenticates like Claude Code does: your `claude` login, or `ANTHROPIC_API_KEY`.

```bash
npm install
npm start                          # pick a repo in the UI: found under ~/Projects, or added from GitHub
REPO_ROOTS=~/code,~/work npm start # look somewhere else
# first start: open the http://localhost:3457/#token=… link it prints (once; your browser keeps it)
npm run eval -- --models fast/low,balanced/medium --budget 1   # evals: real API calls, stops at $1 (step 06b)
```

| Env var | Default | Meaning |
|---|---|---|
| `REPO_ROOTS` | `~/Projects` | Comma-separated folders searched (3 levels down) for git repos you can pick. Only these, GitHub clones and `TARGET_REPO` can be chosen. Each ticket gets its own branch and worktree; the repo's checkout is never touched. |
| `TARGET_REPO` | (none) | One more repo to offer, preselected in the form |
| `DATA_DIR` | `~/.agentic-sdlc-lab` | SQLite database, worktrees, the API token's hash |
| `PORT` | `3457` | Bound to 127.0.0.1 only |
| `OPEN_BROWSER` | (off) | `1`: on the first start, open the token link in your default browser |
| `MAX_TURNS` | `30` | Per run (planning, each revision and the build are separate runs) |
| `MAX_BUDGET_USD` | `1` | Per run; the SDK stops the agent past this |
| `MAX_PARALLEL` | `3` | Tickets whose agent runs at once; a ticket waiting for you doesn't count |
| `VERIFY_ALLOWED_DOMAINS` | (none) | Comma-separated hosts checks, and the agent's sandboxed Bash, may reach (e.g. `registry.npmjs.org,repo.maven.apache.org`); none means no network. See the step 03 doc for Gradle's list |
| `CHECK_TIMEOUT_MIN` | `15` | Per check run |
| `MAX_FIX_ROUNDS` | `3` | Fix runs after failing checks, before the ticket waits for you; the last one runs on the plan's model |
| `TIER_SPEC`, `TIER_PLAN`, `TIER_BUILD`, `TIER_REVIEW` | `strong:high`, `strong:high`, `balanced:medium`, `strong:high` | Default `tier:effort` per phase (tiers: strong, balanced, fast; effort: low, medium, high, xhigh, max). A ticket can override them in the form |
| `PR_POLL_MIN` | `3` | Minutes between checks for merged or closed pull requests (their worktrees are removed) |
| `MAX_REVIEW_ROUNDS` | `2` | Fix runs after a review with blocking findings, before the ticket waits for you |
| `TEST_PATTERNS` | (built in) | Comma-separated regular expressions for test files, matched against the path in the repo; a fix run that changes one asks you (its sandboxed Bash can't write them) |
| `MODEL_STRONG`, `MODEL_BALANCED`, `MODEL_FAST` | `opus`, `sonnet`, `haiku` | The model each tier runs on: an alias or a full model id |

```bash
npm test       # unit tests (fake agent, no tokens spent)
npm run e2e    # end-to-end in Chromium (once: npx playwright install chromium): the page's flows with a fake agent,
               # and one ticket on the real Agent SDK, tools and check sandbox with only the model faked
npm run check  # type-check
```

## Layout

```
src/server.ts       the composition root: settings, and the list of features in the order they run
src/core/           runs tickets and knows no feature: runner (queue, SDK session, cost, requests, cancel), the
                    feature contract, the core's statuses, store, models, permissions, web routes
src/features/       one folder per feature, each with its phases, statuses, routes, columns and hooks:
                    context (the repo's CLAUDE.md and skills), gates (spec, plan), checks (sandbox), review,
                    artifacts (audit trail), ship, debug, tickets (create, repos, intent forms), issues
src/app.ts          the composition root (every feature, the routes); src/server.ts starts it with the real agent
                    (the core names no feature; a feature names only the core and itself: test/core/architecture.test.ts)
public/js/, css/    the board UI, split the same way into core/ and features/ (ES modules, no framework, no build;
                    marked and DOMPurify served from node_modules)
test/               core/ and features/ again; test/lab.ts builds a lab with fakes for them;
                    e2e/: the real server (src/app.ts, fake agent and gh) driven in Chromium by Playwright
evals/              npm run eval: tasks/<name>/ (repo/, hidden/ tests, task.json), the runner, results/
templates/intent/   the built-in intent forms (Feature, Bug)
```
