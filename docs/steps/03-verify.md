# Step 03: verify

After the build, the server runs the repo's checks itself. If they fail, the agent gets the output and fixes the code, and the checks run again, up to a limit. "The agent *says* the tests pass" becomes "we *ran* them."

```
plan ──► you approve plan + check command ──► build ──► checks ──pass──► done
                                                ▲          │
                                                │        fail
                                                │          ▼
                                                └── fix run (same session), up to MAX_FIX_ROUNDS
                                                           │ still failing
                                                           ▼
                                                  checks_failed ("Needs you")
```

| Piece | Where |
|---|---|
| The planner proposes the command, as structured output | `src/phases.ts`, `PLAN_SCHEMA`; `src/agent.ts`, `outputFormat` |
| You approve or edit it on the plan card | `public/app.js`, `renderPlan` |
| Run the command in a sandbox | `src/checks.ts` |
| Checks after each build run, fix loop, limit | `src/agent.ts`, `verify` |
| Ticket remembers the agreed command | `src/store.ts`, migration 3 |

## Decision 1: the planner proposes the command, you approve it

The repo can use any language or build tool, and you didn't want to configure a command per repo. I considered three ways:

| | How | Weak spot |
|---|---|---|
| Detect from build files | `gradlew` → `./gradlew check`, `Cargo.toml` → `cargo test`… | A fixed table: misses monorepos, Makefiles wrapping Docker, anything unusual |
| **The planner proposes it** (chosen) | Planning already reads the repo (build files, README, CI config) and returns `checkCommand` next to the plan | The agent can guess wrong, but you see it before anything runs |
| Both | Detect, then the agent confirms | Two systems for one job |

It also fits how agentic SDLC is meant to work: **the plan defines how the work will be proven, and a human signs off on it.**

**Structured output, not Markdown parsing.** Planning runs with `outputFormat: { type: "json_schema", schema: PLAN_SCHEMA }`. The SDK then adds a `StructuredOutput` tool the agent must end with, and the result message carries the parsed object in `structured_output`. Measured on haiku ($0.002): the tool is added even though our `tools` list doesn't name it, and it never goes through `canUseTool`, so it can't trigger approval prompts. The Kotlin equivalent is asking for a typed response object instead of regex-matching a string.

The first probe also showed why the prompt matters. In a repo with no tests, haiku invented a one-off `node -e "…"` check. The prompt now steers it towards the repo's own checks, or tests the plan itself adds, and towards an empty string when there's nothing to run.

## Decision 2: the server runs the checks, in a sandbox

If the agent ran the tests itself, through Bash, you'd approve every run and rely on the agent to report the result honestly. So the server runs them after every successful build run: the agent can't skip them or fake the output.

**The catch:** running the tests means running code the agent wrote, without asking you. Any test file can do anything. So the checks run inside macOS's Seatbelt sandbox (`sandbox-exec`, the same mechanism Claude Code's own sandbox uses on macOS):

| | Allowed | Denied |
|---|---|---|
| Write | the worktree, a private check home, temp folders | everything else, including the repo's `.git` (no planting hooks that run later, outside the sandbox) |
| Read | everything outside your home; in your home only the worktree, the check home, the repo's `.git`, and the toolchains on your `PATH` (`~/.sdkman`, `~/.nvm`…) | the *contents* of the rest of your home: `~/.ssh`, `~/.aws`, other projects, other tickets' worktrees, the lab's database, browser profiles |
| Network | loopback (localhost) | everything else, unless `VERIFY_NETWORK=1` |
| Unix sockets | system ones outside your home | any in your home, and Docker's, even with `VERIFY_NETWORK=1` |
| Env | `PATH`, locale, `JAVA_HOME`, and a private `HOME` | everything else: API keys and tokens in your shell never reach a check |

**A private `HOME`** (`~/.agentic-sdlc-lab/check-home`): Gradle, Maven, npm, cargo and pip keep their caches under `HOME`, so a check writes its caches there and never into your real ones. That matters because a check that could write to your real `~/.m2` could plant a bad jar that your *other* projects would later run, outside any sandbox.

**Network off by default** (you chose this). With network on, a malicious test could upload your source code. The price: a check can't download dependencies. For a JVM project that means the first build fails until you start the server once with `VERIFY_NETWORK=1`, which fills the private cache.

In Kotlin terms the sandbox profile is like a Java `SecurityManager` policy, enforced by the operating system instead of the JVM, so it also covers child processes the check starts.

### What I measured, and the traps found

All of these were tested on this Mac; the tests in `test/checks.test.ts` run the real sandbox.

1. **`(allow network* (local ip "localhost:*"))` allows outbound connections to anywhere.** It looks like "loopback only". In fact a raw-IP connection to `1.1.1.1` succeeded under it; my first `curl example.com` test only failed because DNS was blocked. The working rules allow bind and inbound on localhost, and outbound only *to* localhost. Under them TCP and UDP to `1.1.1.1` both get `EPERM`. Test the thing you want blocked, not a proxy for it.
2. **Gradle needs loopback.** It opens a local UDP socket for file-lock coordination, and its client talks to a single-use daemon over TCP. With no network at all it fails at startup.
3. **The JVM ignores `$HOME`.** Java takes `user.home` from the system user database, so Gradle kept looking for your real `~/.gradle` (and the sandbox, correctly, refused). Checks also get `JAVA_TOOL_OPTIONS=-Duser.home=<check home>`, which every JVM picks up. Gradle then compiled offline from a warm private cache.
4. **`/private/var/folders` is too broad to make writable.** It also holds other apps' caches. Only this process's own temp folder (`TMPDIR`) and `/private/tmp` are writable.
5. **The Docker socket is an exit.** On this Mac `/var/run/docker.sock` points into your home (`~/.docker/run/docker.sock`). A check that can talk to it can start a container with your disk mounted, outside any sandbox. With network off, all Unix sockets are blocked anyway; with `VERIFY_NETWORK=1` a separate rule still blocks sockets in your home and Docker's.
6. **The default layout holds.** With the data folder and the repo under your real home, `node --test` and `git status` work in the worktree, while reading `lab.db`, `token-hash`, a sibling worktree or another project, and writing the repo's `.git`, all get "Operation not permitted". Gradle compiles there too.

## Decision 3: the loop and its limit

- A failed check enqueues a **fix run**: the same session (`resume`), with a prompt holding the command, the exit code and the last 8 KB of output. Failures are usually at the end.
- After `MAX_FIX_ROUNDS` (default 3) failed fixes, the ticket stops in **checks_failed**, under "Needs you". You can send a message (a hint), which starts a fresh set of rounds, or cancel. You chose this over ending as failed.
- A check that runs past `CHECK_TIMEOUT_MIN` (default 15) is killed with everything it started (it runs in its own process group) and counts as failed.
- Cancelling a ticket while its checks run kills them, and the ticket ends cancelled.
- Each check result is a card: the command, pass/fail, exit code, duration, the round, and the end of the output.

If the approve request carries no command at all (a tab still running the old page, or curl), the plan's proposed command is used; only an explicit empty string turns checks off.

`Job.fixRound` carries the round through the queue. It's in memory only: after a restart a running ticket is "interrupted", and your next message starts at round 0 anyway.

## Tried for real

A scratch repo with a failing test, haiku, about $0.011 for three tickets:

1. The planner proposed `node --test`. I approved it edited to `node --test && test -f CHANGELOG.md`.
2. The build fixed `add` and wrote tests. It also asked to run the checks itself through Bash; denied with "the server runs them".
3. Check, round 0: the tests passed but `test -f` failed → exit 1. The fix run worked out from the command that `CHANGELOG.md` was missing and created it. Check, round 1: passed → done.
4. A "Request changes" round live: the revised plan, from a resumed session, still came back as structured output (Markdown plan, filled command). Resuming keeps `outputFormat`.
5. Second ticket, entirely from the browser: the planner asked a question, then proposed `node --test`. Approved from the plan card. The build agent said it didn't run the tests "since the server runs `node --test`". Checks passed.

## What it doesn't do

- **Hide what exists in your home.** Only *reading contents* is blocked (`file-read-data`), because path lookups need to see the folders above the worktree. A check can still `stat` a path in your home: learn that a file exists, and its size.
- **Keep localhost private.** Loopback is open, because Gradle needs it. So agent-written test code can reach any service on localhost that doesn't ask for credentials: a dev database, another dev server. The lab's own API is safe: it needs the token.
- **Protect much if your data folder is in `/tmp`.** `/private/tmp` is writable inside the sandbox. With `DATA_DIR` there (fine for experiments), a check could change the database or other worktrees. The default, `~/.agentic-sdlc-lab`, is protected.
- **Catch an agent that weakens the tests.** Told "the checks fail", an agent may change the test rather than the code. The fix prompt says to fix the cause and to explain any change to a check, but nothing enforces it. That's what the reviewer in step 04 is for.
- **Install dependencies.** No network by default, and there's no separate "setup" step. A safer design would download dependencies from your unmodified base branch with network, then run the agent's code offline; it's more code, so not yet.
- **Work for tools that ignore both `$HOME` and `user.home`.** Some macOS tools look up the home folder from the system directly. They fail loudly (the check card shows "Operation not permitted"), not silently.
- **Keep tickets' caches apart.** The private check home is shared by all tickets on this server: one ticket's check could poison a cache another ticket's check uses. Both are still sandboxed.
- **Run off macOS.** `sandbox-exec` is macOS only. Apple marks it deprecated, but it's what Claude Code and browsers use; on Linux the equivalent would be `bubblewrap`.
- **Long-lived daemons.** A daemon a check starts (a Gradle daemon without `--no-daemon`, say) can outlive the check. It stays inside the sandbox. Not measured.

## Decided without you

These came up while building; tell me if you'd decide differently.

- **Reads are allowed everywhere outside your home** (system folders, `/opt/homebrew`, `/Applications`). Tools and compilers live there. Inside your home it's an allow-list.
- **Only reading contents is blocked**, not seeing that paths exist (see above).
- **One check home for all tickets**, so caches stay warm between tickets.
- **`JAVA_TOOL_OPTIONS=-Duser.home=…`** for every check, so JVM tools use the check home. Every JVM prints "Picked up JAVA_TOOL_OPTIONS" in the output.
- **3 fix rounds means up to 4 check runs**: the first check, then one after each fix.

## Try it

```bash
TARGET_REPO=/path/to/repo npm start
```

File a ticket and look at the plan card: the proposed check command is in an editable field above the buttons. Approve, and watch the ticket go Running → checking → Done, or back to Running for a fix round.

| Env var | Default | Meaning |
|---|---|---|
| `VERIFY_NETWORK` | off | `1`: checks may reach the internet (dependency downloads). Loopback is always allowed. |
| `CHECK_TIMEOUT_MIN` | `15` | Per check run |
| `MAX_FIX_ROUNDS` | `3` | Fix runs before the ticket waits for you |

## Exercise

Make test-weakening visible.

1. After each fix run, before the check, record which files the fix changed (`git diff --name-only` in the worktree, against the previous round), and store the list on the check card's `meta`.
2. In the UI, list them on the check card, and highlight paths that look like tests (`test/`, `*_test.*`, `*.test.*`, `src/test/`).
3. Write the test first, with a fake `runCheck`, and use a real temporary git repo for the diff.
4. Question for the PR: a highlighted test file isn't proof of cheating, since sometimes the test *is* wrong. What would you want the reviewer agent in step 04 to check before it accepts a fix that changed a test?
