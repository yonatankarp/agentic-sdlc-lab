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
| Run the command in a sandbox, on macOS, Linux or Windows | `src/checks.ts`, on [Anthropic's sandbox runtime](https://github.com/anthropics/sandbox-runtime) |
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

**The catch:** running the tests means running code the agent wrote, without asking you. Any test file can do anything. So the checks run inside a sandbox: [Anthropic's sandbox runtime](https://github.com/anthropics/sandbox-runtime) (`@anthropic-ai/sandbox-runtime`, the one Claude Code uses). We describe the policy once, and it enforces it with each OS's own mechanism:

| OS | Mechanism | Needs |
|---|---|---|
| macOS | Seatbelt (`sandbox-exec`) | nothing |
| Linux | bubblewrap, plus its own network namespace | `bubblewrap`, `socat`, `ripgrep`; on Ubuntu 24.04 `sysctl kernel.apparmor_restrict_unprivileged_userns=0`. Ubuntu 26.04 failed in CI even with it (bubblewrap's nested namespace got no capabilities); not yet diagnosed |
| Windows (alpha) | a dedicated local account, a firewall egress fence, a write-restricted token | `npx @anthropic-ai/sandbox-runtime windows-install --allow-loopback --skip-profile-grant`, once, as admin. `--allow-loopback` because checks get loopback (Gradle). Without `--skip-profile-grant` the install makes your whole profile readable to sandboxed commands; our policy denies your home, so we skip it |

**It fails closed.** If the OS isn't supported, a dependency is missing, or a trial `exit 0` fails inside the sandbox, the server refuses to start and prints the install line. Checks never run unsandboxed. The trial run exists because CI on Ubuntu 26.04 passed the runtime's dependency check and then failed every command: without it the server would start, and every ticket would spend its paid fix rounds on a sandbox setup error.

The policy:

| | Allowed | Denied |
|---|---|---|
| Write | the worktree, a private check home, temp folders | everything else, including the repo's `.git`, even when the repo is in a temp folder (no planting hooks that run later, outside the sandbox) |
| Read | everything outside your home and the lab's data folder; in there only the worktree, the check home, the repo's `.git`, and the toolchains on your `PATH` (`~/.sdkman`, `~/.nvm`…) | the rest of your home: `~/.ssh`, `~/.aws`, other projects, browser profiles; and the lab's data wherever it lives: `lab.db`, the token hash, other tickets' worktrees |
| Network | loopback for the check's own processes; the hosts in `VERIFY_ALLOWED_DOMAINS`, through the runtime's proxy | everything else, raw IPs included |
| Unix sockets | system ones outside your home | any in your home, and Docker's, even with an allowlist |
| Env | `PATH`, locale, `JAVA_HOME`, where SDKMAN keeps toolchains, and a private `HOME` | everything else: API keys and tokens in your shell never reach a check |

**A private `HOME`** (`~/.agentic-sdlc-lab/check-home`): Gradle, Maven, npm, cargo and pip keep their caches under `HOME`, so a check writes its caches there and never into your real ones. That matters because a check that could write to your real `~/.m2` could plant a bad jar that your *other* projects would later run, outside any sandbox.

**Network off by default** (you chose this), **and a domain allowlist to open it** (you chose this over on/off). With open network a malicious test could upload your source code anywhere. With `VERIFY_ALLOWED_DOMAINS=repo.maven.apache.org,…` it can only reach those hosts, through a proxy the runtime runs. The price of the default: a check can't download dependencies, so a JVM project's first build needs the allowlist (see "Try it").

In Kotlin terms the policy is like a Java `SecurityManager` policy, enforced by the operating system instead of the JVM, so it also covers child processes the check starts. `RunCheck` is the interface; `createCheckRunner` is the one implementation, and the runtime picks the OS mechanism behind it.

### Why the runtime and not our own profile

Step 03 first shipped with a hand-written Seatbelt profile: macOS only. You wanted the lab to run on any OS. The options were the runtime (chosen), containers (each repo's toolchain must be in an image, which clashes with "any build system", and they're slow on macOS), or writing a backend per OS ourselves (the most code to own). The runtime is the same code Claude Code's sandbox runs on.

The rule for the switch: **the attack tests in `test/checks.test.ts` are the spec.** They kept their assertions and only changed their setup. Where an error differs by OS (macOS says `EPERM`; Linux, with no network namespace, says `ENETUNREACH`), macOS keeps the exact original assertion and the others assert the same property: denied quickly, not by a timeout.

### What I measured, and the traps found

All of these were tested on this Mac; the tests in `test/checks.test.ts` run the real sandbox, and CI runs them on Ubuntu, macOS and Windows. Traps 1 to 6 come from the hand-written profile; their tests still guard the runtime.

1. **`(allow network* (local ip "localhost:*"))` allows outbound connections to anywhere.** It looks like "loopback only". In fact a raw-IP connection to `1.1.1.1` succeeded under it; my first `curl example.com` test only failed because DNS was blocked. The working rules allow bind and inbound on localhost, and outbound only *to* localhost. Under them TCP and UDP to `1.1.1.1` both get `EPERM`. Test the thing you want blocked, not a proxy for it.
2. **Gradle needs loopback.** It opens a local UDP socket for file-lock coordination, and its client talks to a single-use daemon over TCP. With no network at all it fails at startup.
3. **The JVM ignores `$HOME`.** Java takes `user.home` from the system user database, so Gradle kept looking for your real `~/.gradle` (and the sandbox, correctly, refused). Checks also get `JAVA_TOOL_OPTIONS=-Duser.home=<check home>`, which every JVM picks up. Gradle then compiled offline from a warm private cache.
4. **`/private/var/folders` is too broad to make writable.** It also holds other apps' caches. Only this process's own temp folder (`TMPDIR`) and `/private/tmp` are writable.
5. **The Docker socket is an exit.** On this Mac `/var/run/docker.sock` points into your home (`~/.docker/run/docker.sock`). A check that can talk to it can start a container with your disk mounted, outside any sandbox. With network off, all Unix sockets are blocked anyway; with network on, a separate rule still blocked sockets in your home and Docker's. On the runtime the test runs with an allowlist set, and they stay blocked.
6. **The default layout holds.** With the data folder and the repo under your real home, `node --test` and `git status` work in the worktree, while reading `lab.db`, `token-hash`, a sibling worktree or another project, and writing the repo's `.git`, all get "Operation not permitted". Gradle compiles there too. (Re-measured on the runtime: same result.)

Moving to the runtime found more:

7. **Its environment leaks.** `wrapWithSandboxArgv` returns an `env` for the command: a copy of this whole process's environment, 94 variables here, test secret included. We ignore it and pass our minimal one; the proxy settings the runtime needs are part of the command line it builds, so nothing is lost. The private-HOME test caught nothing because it never used the returned env; reading what the library returns did.
8. **It owns `JAVA_TOOL_OPTIONS`.** Its Java agent goes there (JVMs ignore proxy variables, so the agent points them at the proxy), and our `-Duser.home` was dropped. It moved to `JDK_JAVA_OPTIONS`, which the `java` launcher also reads, plus `GRADLE_USER_HOME`.
9. **Gradle still got `407 Proxy Authentication Required`.** The agent gives the proxy password to Java's `Authenticator`, but Gradle's HTTP client reads `https.proxyUser`/`https.proxyPassword` system properties only. The server writes them into the private `GRADLE_USER_HOME/gradle.properties` at startup. That exposes nothing new: the same token is in every check's `HTTPS_PROXY`.
10. **Node's `fetch` ignores proxy variables** unless `NODE_USE_ENV_PROXY=1` (Node 24+). Checks get it, so a Node check can reach allowlisted hosts; without it, `ENOTFOUND`.
11. **A deny inside an allow becomes absolute.** With `DATA_DIR` in a temp folder, re-allowing the temp folder made the data folder deny "more specific", and then even the ticket's own worktree inside it was unreadable. Temp is readable anyway, so it's re-allowed only where it sits inside a denied folder (Windows keeps it in your profile). The test for it is new: the data folder must stay unreadable wherever it lives.
12. **Allowlists must name redirect targets.** `services.gradle.org` sends the Gradle download to GitHub. The check failed, and the output said exactly why: `deny network-outbound github.com:443 (host is not on the allow list)`. A failed check's output now ends with the runtime's list of denials, so the fixing agent (and you) can tell a sandbox rule from a bug.
13. **Gradle finds JDKs through SDKMAN's variables.** With a private home and `SDKMAN_CANDIDATES_DIR` filtered out, a project asking for a Java 17 toolchain found none. `SDKMAN_DIR` and `SDKMAN_CANDIDATES_DIR` now pass through: they say where toolchains are, nothing secret.
14. **On Windows the helper needs your `LOCALAPPDATA`.** The trial `exit 0` at startup failed in CI with `LOCALAPPDATA not set or empty`: the runtime's Windows helper is the process we start, and it keeps its records of write grants there. It passes through now, with `ProgramData`. It doesn't reach the check: the helper gives the check the sandbox account's own `USERPROFILE`, `HOME`, `APPDATA`, `LOCALAPPDATA`, `TEMP` and `TMP`, so on Windows the check home is that account's profile, not ours. Without the trial run the server would have started, and every check would have failed with this.
15. **Ctrl+C stopped the sandbox, not the server.** The runtime adds its own SIGINT/SIGTERM handler to clean up its proxies, and in Node any handler replaces the default "exit on signal". So the first Ctrl+C (or `kill`) tore the sandbox down and left the server running. Found while stopping a test server that ignored `kill`. `startSandbox` now adds handlers that wait for that cleanup and then exit (130 for SIGINT, 143 for SIGTERM), and a test sends SIGTERM to a child process that started the sandbox: without the fix it was still running 10 s later.
16. **Windows grants only at start-up, as permissions on disk.** The first Windows CI run that got past start-up threw on every check: "Per-exec filesystem.allowRead/allowWrite is not supported on Windows". There the runtime turns grants into access-list entries for one shared `srt-sandbox` account when it starts, and a command can only add denies. Those denies are permanent too: they "are added to but not removed by later sessions", so denying other tickets' worktrees (the first idea) would have locked them out for good. You chose: on Windows, restart the sandbox before each check with that ticket's grants, and run checks one at a time (`checkPolicy`, `runInSandbox`). Home and the data folder aren't denied there: checks run as the other account, which can't read your profile without the profile grant, and a deny on all of home would be written into every file below it at every check. The tests lock their fake home with `icacls` so it's private the same way, and every probe is a small Node script, because checks on Windows run in cmd.exe, not bash.
17. **GitHub's Windows runners call `C:` a network drive**, and the sandbox won't start a command in a working folder there. CI keeps temp on the runner's work drive.
18. **Node couldn't start a script in a private folder.** With the grants fixed, Windows checks died in Node's own start-up: `EPERM: operation not permitted, lstat '...\\worktrees'`. To find the real path of a script, Node looks at every folder on the way to it, and the sandbox account may not even see a private folder's name. The runtime grants that for your profile's folders only with its profile grant, which we skip. So before a check, the lab grants `sandbox-runtime-users` "read attributes" (`(RA)`) on each folder above the granted paths (`parentFolders`). That covers that one folder, not the files in it: its name and dates, never its listing or contents. These entries stay after uninstalling the sandbox; `icacls <folder> /remove:g sandbox-runtime-users` takes one off. Untested so far with tools that list each parent folder instead (Java's canonical paths may): they would need more.
19. **On Windows our env never reached the check.** The runtime starts the check from the sandbox account's own fresh env and copies over only `PATH`, `PATHEXT` and its proxy settings; the env we spawn with goes to its helper, not the check. Secrets can't leak that way, but `CI=true` and the Gradle settings were missing too. They now go into the command itself (`set "CI=true" && ...`). A UDP test also passed on macOS and Linux but failed on Windows for a different reason: there a blocked UDP send is dropped silently and reports success, so the test now sends a real DNS query and checks that no answer comes back.

With all that, a copy of one of your Gradle projects ran `./gradlew build`, tests included, from an empty cache, with downloads allowed only from Maven Central, the Gradle hosts and GitHub's release hosts: `BUILD SUCCESSFUL`, 45 s.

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

- **Hide what exists in your home, on macOS.** Seatbelt blocks reading contents and listing, but a check can still `stat` a path there and learn that a file exists. Linux mounts an empty folder over a denied one, so there nothing shows.
- **Keep localhost private.** Loopback is open, because Gradle needs it. So agent-written test code can reach any service on localhost that doesn't ask for credentials: a dev database, another dev server. The lab's own API is safe: it needs the token.
- **Protect writes if your data folder is in a temp folder.** Reads are protected wherever it lives (trap 11), but temp folders are writable, so with `DATA_DIR` there a check could change the database or other worktrees. The default, `~/.agentic-sdlc-lab`, is protected.
- **Catch an agent that weakens the tests.** Told "the checks fail", an agent may change the test rather than the code. The fix prompt says to fix the cause and to explain any change to a check, but nothing enforces it. That's what the reviewer in step 04 is for.
- **Install dependencies by default.** No network unless you allowlist hosts, and there's no separate "setup" step. A safer design would download dependencies from your unmodified base branch with network, then run the agent's code offline; it's more code, so not yet.
- **Work for tools that ignore both `$HOME` and `user.home`.** Some macOS tools look up the home folder from the system directly. They fail loudly (the check card shows "Operation not permitted"), not silently.
- **Keep tickets' caches apart.** The private check home is shared by all tickets on this server: one ticket's check could poison a cache another ticket's check uses. Both are still sandboxed.
- **Prove Windows.** The runtime's Windows support is alpha and needs an admin install; CI runs the same tests there, but a red Windows run doesn't block a PR. Linux and macOS are required to pass.
- **Keep tickets' worktrees apart for reading, on Windows.** Writes are: a check can write only its own worktree. But the runtime keeps a write grant after the check, and "any sandboxed session can read a kept root", so a check can read another ticket's worktree once that one has had a check. The data files and the rest of your profile stay unreadable.
- **Run checks in parallel on Windows.** They queue, one at a time, because each restarts the sandbox with its own grants.
- **Hide localhost on macOS.** Loopback is open for Gradle there (`allowLocalBinding`), which also lets a check reach services on your machine's localhost. Linux gives each check its own loopback, so it can't.
- **Long-lived daemons.** A daemon a check starts (a Gradle daemon without `--no-daemon`, say) can outlive the check. It stays inside the sandbox. Not measured.

## Decided without you

These came up while building; tell me if you'd decide differently.

- **Reads are allowed everywhere outside your home** (system folders, `/opt/homebrew`, `/Applications`). Tools and compilers live there. Inside your home it's an allow-list.
- **Only reading contents is blocked**, not seeing that paths exist (see above).
- **One check home for all tickets**, so caches stay warm between tickets.
- **`JDK_JAVA_OPTIONS=-Duser.home=…` and `GRADLE_USER_HOME`** for every check, so JVM tools use the check home. Every JVM prints "Picked up …" lines in the output.
- **`NODE_USE_ENV_PROXY=1`** for every check, and **the proxy login in the check home's `gradle.properties`** (traps 9 and 10).
- **Denials listed only when a check fails.** Passing checks have harmless ones too (tools probing what they may not read); listing those would be noise.
- **3 fix rounds means up to 4 check runs**: the first check, then one after each fix.

## Try it

```bash
TARGET_REPO=/path/to/repo npm start
```

File a ticket and look at the plan card: the proposed check command is in an editable field above the buttons. Approve, and watch the ticket go Running → checking → Done, or back to Running for a fix round.

| Env var | Default | Meaning |
|---|---|---|
| `VERIFY_ALLOWED_DOMAINS` | (none) | Comma-separated hosts checks may reach, wildcards allowed. For a Gradle project from a cold cache: `services.gradle.org,downloads.gradle.org,plugins.gradle.org,repo.maven.apache.org,github.com,*.githubusercontent.com`. For npm: `registry.npmjs.org`. |
| `CHECK_TIMEOUT_MIN` | `15` | Per check run |
| `MAX_FIX_ROUNDS` | `3` | Fix runs before the ticket waits for you |

## Exercise

Make test-weakening visible.

1. After each fix run, before the check, record which files the fix changed (`git diff --name-only` in the worktree, against the previous round), and store the list on the check card's `meta`.
2. In the UI, list them on the check card, and highlight paths that look like tests (`test/`, `*_test.*`, `*.test.*`, `src/test/`).
3. Write the test first, with a fake `runCheck`, and use a real temporary git repo for the diff.
4. Question for the PR: a highlighted test file isn't proof of cheating, since sometimes the test *is* wrong. What would you want the reviewer agent in step 04 to check before it accepts a fix that changed a test?
