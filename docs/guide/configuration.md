# Configuration

Settings are environment variables, read when the server starts. Set them in front of the command: `REPO_ROOTS=~/code npm start`. Where a setting matters to a feature, that feature's page says so.

| Env var | Default | Meaning |
|---|---|---|
| `REPO_ROOTS` | `~/Projects` | Comma-separated folders searched (3 levels down) for git repos you can pick. Only these, GitHub clones and `TARGET_REPO` can be chosen. Each ticket gets its own branch and worktree; the repo's checkout is never touched. |
| `TARGET_REPO` | (none) | One more repo to offer, preselected in the form |
| `DATA_DIR` | `~/.sdlcopilot` | SQLite database, worktrees, the API token's hash |
| `PORT` | `3457` | Bound to 127.0.0.1 only |
| `OPEN_BROWSER` | (off) | `1`: on the first start, open the token link in your default browser |
| `MAX_TURNS` | `30` | Per run (planning, each revision and the build are separate runs) |
| `MAX_BUDGET_USD` | `1` | Per run; the SDK stops the agent past this |
| `VERIFY_ALLOWED_DOMAINS` | (none) | Comma-separated hosts checks may reach (e.g. `registry.npmjs.org,repo.maven.apache.org`); none means no network. See [Checks](checks.md) for Gradle's list |
| `CHECK_TIMEOUT_MIN` | `15` | Per check run |
| `MAX_FIX_ROUNDS` | `3` | Fix runs after failing checks, before the ticket waits for you; the last one runs on the plan's model |
| `TIER_SPEC`, `TIER_PLAN`, `TIER_BUILD`, `TIER_REVIEW` | `strong:high`, `strong:high`, `balanced:medium`, `strong:high` | Default `tier:effort` per phase (tiers: strong, balanced, fast; effort: low, medium, high, xhigh, max). A ticket can override them in the form |
| `PR_POLL_MIN` | `3` | Minutes between checks for merged or closed pull requests (their worktrees are removed) |
| `MAX_REVIEW_ROUNDS` | `2` | Fix runs after a review with blocking findings, before the ticket waits for you |
| `TEST_PATTERNS` | (built in) | Comma-separated regular expressions for test files, matched against the path in the repo; a fix run that changes one asks you |
| `MODEL_STRONG`, `MODEL_BALANCED`, `MODEL_FAST` | `opus`, `sonnet`, `haiku` | The model each tier runs on: an alias or a full model id |

To keep tickets from the old data folder, see [Upgrading](upgrading.md).
