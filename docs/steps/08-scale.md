# Step 08: scale

Until now the lab ran one ticket at a time, and every Bash command the agent wanted stopped the ticket in "Needs you" until you clicked Approve. A build that ran `npm test` five times asked five times, and a ticket parked on a question blocked every ticket behind it. This step fixes three things:

- **The agent's Bash runs in a sandbox, without asking.** It's the same sandbox runtime the checks use since step 03, applied to the agent's commands through the SDK's `sandbox` option:
  - Writes only inside the ticket's worktree.
  - Reads only the worktree, the repo's git data (so `git status` and `git diff` work) and your toolchains (the folders of your `PATH`, like `~/.sdkman`). The rest of your home is off limits: `~/.ssh`, `~/.aws`, the lab's own data folder.
  - The network reaches only `VERIFY_ALLOWED_DOMAINS`, the same list the checks get. None: no network.
  - A command that needs more can ask to leave the sandbox. That one still asks you, as before. Commands in the sandbox never reach `canUseTool`, so they don't ask, and they don't show as requests.
- **Several tickets run at once.** Up to `MAX_PARALLEL` (default 3). Each ticket already works in its own git worktree, so they don't touch each other's files. A ticket waiting for you doesn't hold a slot: waiting for a spec or plan approval never did (the run has ended), and now a run parked on a question or a command approval doesn't either.
- **The board has a swimlane per repo**, like a Jira board's swimlanes by project. The status columns run across, with their titles and totals once at the top. Each lane shows its repo's count and how many tickets need you. A lane folds with its title, and stays folded across reloads. The repo filter still narrows the board to one repo.

## The rule that had to move: a fix can't weaken a test

Since step 03, a fix run (after failing checks) asks you before it changes a test file. That rule lived in `canUseTool`, which sees Edit and Write. Bash got past it only because every Bash command asked you anyway. With sandboxed Bash running unasked, a fix run could `sed -i` a test and nobody would see.

You chose to move the rule into the sandbox. In a fix run, the repo's test files (`git ls-files` matched against `TEST_PATTERNS`) are `denyWrite`. A command that tries to edit one fails. If the agent then retries it outside the sandbox, you get the usual approval card. The build itself may still write tests: that's where it's supposed to add them.

The plan and review phases don't have Bash at all, so they get no sandbox and stay read-only.

## How it's built

- **The runner is a pool** (`src/core/runner.ts`). `active` was a single slot; it's now a `Map` from ticket to its run. `pump()` starts queued jobs while fewer than `maxParallel` runs are working, where "working" leaves out runs with an open request. `ask()` calls `pump()` once its request is pending, so a parked run's slot goes to the next ticket. When you answer, that run resumes even if the pool is full, so for a while more than `MAX_PARALLEL` can work: a `shortcut:` comment says so.
- **A feature can add a sandbox to a session.** `SessionAdds` (what a feature's `session()` hook adds to a run) gets a `sandbox` field, and the runner passes the first one it gets to the SDK. The core still doesn't know about sandboxes or tests.
- **The checks feature adds it.** It owns the sandbox, `VERIFY_ALLOWED_DOMAINS` and `TEST_PATTERNS`, so `session()` returns `agentSandbox(...)` for phases whose tools include Bash. `agentSandbox()` sits next to the check sandbox in `sandbox.ts`, and the evals now use it too (with leaving the sandbox turned off, since nobody is there to approve).
- **The board** (`public/js/core/board.js`) groups by repo, then by column. Each column in a lane is a `role="group"` labelled "Needs you: 1"; each lane is a `section` named after the repo; the fold button carries `aria-expanded`.

## Tests

- `test/core/pool.test.ts`: four tickets with a limit of 3 start three, and finishing one starts the fourth; a run waiting for an answer frees its slot; cancel stops only its own ticket; the build's session gets the sandbox, a fix run's has the test file as `denyWrite`, the plan's has none.
- The real-SDK e2e test now has the fake model run `echo sandboxed > ran.txt` before its Write. The test checks that `ran.txt` is pushed and that no request came up. Without the sandbox the same test fails: the command waits for an approval nobody gives.
- The page e2e test for Cancel also checks the swimlane: the card is in the demo lane's "Needs you" group, and folding the lane hides it, across a reload.

## What it doesn't do

- **Two tickets in one repo can still collide outside their worktrees.** Their branches are separate, but a local merge (for a repo not on GitHub) goes into the repo's own checkout. Two of those at the same moment could conflict. Ship one at a time there.
- **Tests that share a port or a database** can fail when two tickets run checks at once. Set `MAX_PARALLEL=1` for such a repo, or give the tests their own ports.
- **The sandbox on Windows** isn't tested here. If the SDK can't start one, the run fails with the reason instead of running commands unsandboxed.

## For a Kotlin developer

- The pool is a hand-made `Semaphore(maxParallel)` from `kotlinx.coroutines`, except that a run gives its permit back while it waits for you. JavaScript has no threads here, so a `Map` and a counter are enough: nothing can change them between two lines.
- `queueMicrotask(pump)` is like `launch(Dispatchers.Unconfined)` at the end of the current step: it runs `pump` right after the current synchronous code finishes, once `pending` has the new request.
- `adds.find((a) => a.sandbox)` is Kotlin's `firstOrNull { it.sandbox != null }`.

## Try it yourself

1. Start two tickets in two different repos and watch both lanes move at once. Then set `MAX_PARALLEL=1` and do it again.
2. In a build, ask the agent to run `cat ~/.ssh/known_hosts`. What happens, and what does the agent do next?
3. Make a check fail on purpose and ask the fix run to "just delete the failing assertion". Which card do you get?
