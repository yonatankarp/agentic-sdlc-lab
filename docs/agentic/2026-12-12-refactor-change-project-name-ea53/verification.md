# Verification: [Refactor] Change project name

| # | Time | Round | Result | Exit | Duration |
|---|---|---|---|---|---|
| 1 | 2026-12-12 14:00:21 UTC | build | passed | 0 | 5.4s |
| 2 | 2026-12-12 14:04:04 UTC | build | passed | 0 | 5.4s |

## Run 1

Command: `npm run check && npm test`

End of the output:

```

> sdlcopilot@0.1.0 check
> tsc


> sdlcopilot@0.1.0 test
> node --test "test/**/*.test.ts"

✔ defaultDataDir is ~/.sdlcopilot (0.404167ms)
✔ first start prints the token link, a restart names SDLCopilot and keeps the token (13.667625ms)
✔ server: the core imports no feature; a feature imports only the core and itself (4.261125ms)
✔ page: the same rule for public/js (1.013041ms)
✔ parseGitHub: owner/name or a github.com link; nothing else is cloned (0.735083ms)
✔ same-origin browser and curl are allowed (0.414583ms)
✔ other websites and DNS rebinding are blocked (0.072458ms)
✔ the token is made once, only its hash is saved, and the API needs it (2.729709ms)
✔ no features: a ticket is a build run that ends done, and only the core's statuses exist (3.171208ms)
Feature broken, runStart: Error: boom
    at Object.runStart (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/test/core/lab.test.ts:89:149)
    at hook (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:63:68)
    at run (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:163:7)
    at pump (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:92:39)
    at Object.enqueue (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:88:5)
    at TestContext.<anonymous> (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/test/core/lab.test.ts:95:7)
    at Test.runInAsyncScope (node:async_hooks:226:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    at Test.postRun (node:internal/test_runner/test:1542:19)
Feature broken: session: Error: boom
    at Object.session (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/test/core/lab.test.ts:123:82)
    at file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:167:70
    at Array.flatMap (<anonymous>)
    at run (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:167:29)
    at pump (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:92:39)
    at Object.enqueue (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:88:5)
    at runOnce (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/test/core/lab.test.ts:111:9)
    at TestContext.<anonymous> (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/test/core/lab.test.ts:124:23)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
✔ a feature from outside the core: its phase, status, fields, route and hooks, in order (2.858208ms)
✔ a phase no installed feature runs fails its ticket (never a build with write tools); the queue goes on (1.3025ms)
✔ session additions: features' instructions, skills and tools reach the SDK; none leaves the options as they were (3.434125ms)
✔ settings: built-in defaults, TIER_<PHASE>=tier[:effort], MODEL_<TIER>=any model name; a typo is an error (0.910917ms)
✔ a ticket names tiers; the model each stands for is fixed when the ticket is created (0.1885ms)
✔ older tickets: their one model everywhere, tier guessed from its name (0.07425ms)
✔ paths inside the worktree are inside (0.579084ms)
✔ escapes are outside (0.298291ms)
✔ decide: file tools in the worktree run, everything else asks (0.218042ms)
✔ decide: only the exact safe git commands skip the prompt (0.075292ms)
✔ decide: anything under .git asks, because it controls what git runs (0.234958ms)
✔ Bash waits for approval, then the run completes and is stored (3.757583ms)
✔ AskUserQuestion answers are keyed by the question text (1.238958ms)
✔ cancel settles a pending request and marks the ticket cancelled (0.958ms)
✔ a run that throws is marked failed with the error (0.735375ms)
✔ an error result followed by the SDK's throw shows one error, not two (33.446333ms)
✔ resume passes the stored session id (1.12425ms)
✔ restart marks unfinished tickets and open requests as interrupted (0.884625ms)
✔ a resumed session's run cost is its own, not the session's running total (1.297584ms)
✔ a step-01 database is migrated in place: old tickets become build phase (6.700042ms)
✔ a feature's own tables: its migrations run once each, in order, tracked per feature (0.793292ms)
✔ ticket names: a readable slug of the title plus the end of the id, for the branch and the folder (259.978416ms)
✔ reviewDiff: the ticket's change, committed or not, new files included, the audit trail left out (641.908292ms)
✔ relative links in Markdown point at existing files (26.517584ms)
✔ the old name appears only in the design notes, the upgrade note, eval results and audit trails (60.476125ms)
✔ package.json is named sdlcopilot (0.16025ms)
✔ README: sections in order, badges, screenshots, no developer content (0.555917ms)
✔ the user guide covers every topic (47.380375ms)
✔ the upgrade note covers the rename (0.120292ms)
✔ design notes keep every step and lesson (0.192959ms)
✔ developer doc has layout, commands and screenshots (0.085042ms)
✔ the tasks load, each with a request, a plan, its code and hidden tests (8.167084ms)
✔ parseChoice: tier/effort, checked (1.896625ms)
✔ a build passes only if the hidden tests pass; the agent never saw them (691.02425ms)
✔ the budget: no new build starts once it is spent (559.715583ms)
✔ evalQuery: Bash only in the SDK's sandbox, and nobody to ask: what the core wouldn't allow is denied (0.573292ms)
✔ intent, plan, verification and approvals are rendered from the database and committed (450.337042ms)
✔ only the artifacts are committed; the agent's code stays as it is (391.991458ms)
✔ nothing new: no commit; a tampered file is restored, and the history shows it (489.644834ms)
✔ the server's commit runs no hooks, even ones the agent could write (205.036792ms)
✔ the agent can read the audit artifacts but writing them asks (the artifacts feature's rule, then the core's) (0.70525ms)
✔ artifacts are recorded when the plan is approved and when the ticket stops, not on every run (20.052ms)
✔ a failure to record shows as an error card and doesn't stop the ticket (1.891458ms)
✔ no agreed command: the build finishes without checks (4.228875ms)
✔ failing checks go back to the agent, which fixes them in the same session (2.227ms)
✔ only the last fix round escalates to the plan model (3.762333ms)
✔ after maxFixRounds failed fixes the ticket waits for you; a message starts a fresh round (2.645708ms)
✔ a timed-out check counts as failed (5.24875ms)
✔ cancelling while checks run stops them and cancels the ticket (1.0815ms)
✔ each OS gets the policy it can enforce: per command, or (Windows) granted at start (0.926458ms)
✔ parentFolders: every folder above the grants, once, drive root left out (0.107625ms)
﹣ a check runs in the worktree and reports exit code and output (0.047417ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-52850-0.sock

﹣ reads: worktree and toolchains yes, the rest of home no (0.038834ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-52850-0.sock

﹣ writes: worktree and check home yes, elsewhere no (0.0365ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-52850-0.sock

﹣ network: loopback for the check's own processes yes, outside no (0.038125ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-52850-0.sock

﹣ no Unix sockets in home (Docker's lives there), even with network on (0.13475ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-52850-0.sock

﹣ a check that runs too long is killed, with what it started (0.447042ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-52850-0.sock

﹣ cancelling the ticket kills the check (0.1975ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-52850-0.sock

﹣ checks get a private HOME and none of your other env vars (0.202667ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-52850-0.sock

﹣ the lab's data folder stays unreadable even outside home: lab.db, other tickets' worktrees (0.098917ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-52850-0.sock

✔ toolchainDirs: the top folder in home of each PATH entry, never home itself (1.037166ms)
﹣ Ctrl+C and kill still stop a process that started the sandbox (0.051291ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-52850-0.sock

✔ changesTest: test folders and the usual test names, case-sensitive; only Edit and Write (2.920417ms)
✔ importPath: relative to the importing file, never outside the repo (0.475417ms)
✔ instructions: CLAUDE.md files and their imports at the base commit; mentions in code, e-mails and escapes are not imports (393.170084ms)
✔ a skill copy keeps only its description and its folder's name: allowed-tools would skip your approval (5.384208ms)
✔ skills: copied from the base commit as a plugin with their files; a skill added later, or none, gives nothing (519.9845ms)
✔ the Debug tab's record: one run item (setup, then stats), tool results with how each call was allowed (5.886625ms)
✔ plan phase: read-only tools, and the final message becomes a plan waiting for review (15.144833ms)
✔ approving the plan starts the build in a new session, from the plan, on the build model (6.773583ms)
✔ requesting changes re-runs planning with the feedback, still read-only (7.454459ms)
✔ cancelling while a plan waits closes the plan (1.070833ms)
✔ planning returns structured output: the plan and a proposed check command (0.930042ms)
✔ approving saves the command as edited; the build is checked and passes (1.488875ms)
✔ approving without a command field keeps the proposed one; an empty one turns checks off (14.559833ms)
✔ spec first: spec → changes → approved spec → plan (same session) → approved plan → build (new session) (6.041708ms)
✔ cancelling a spec waiting for review (1.261375ms)
✔ the request: the issue's body, and only the comments of people with write access (0.660542ms)
✔ getIssue reads what gh returns, with each comment's role (0.413ms)
✔ routes: only for repos the lab offers; a repo not on GitHub gets no picker (67.646041ms)
✔ an issue-form issue's sections; this repo's issue templates are the built-in forms (0.536958ms)
✔ from a form: the appendix has the comments and where they came from, not the body (0.147833ms)
✔ the issue's label: the step, or that it needs you or stopped; none once merged (0.111458ms)
✔ review.md: each round with its verdict and who reviewed (203.108375ms)
✔ a passing build is reviewed in a new session, read-only, on the review tier; no blocking findings: done (4.97525ms)
✔ blocking findings go back to the build's session; a fix may change a test only with your approval; then it waits (4.391875ms)
✔ a build that changed nothing isn't reviewed; a reviewer without a findings list stops the ticket for you (2.297917ms)
✔ a done GitHub ticket ships on its own: commit, push (hooks off), PR against the branch it started from (1209.475333ms)
✔ never a forced push: if the PR branch moved on GitHub, the ticket waits in ship_failed with git's reason (734.571041ms)
✔ nothing ships on its own without a change, without GitHub, or once the ticket moved on (380.19275ms)
✔ a merged or closed PR removes the worktree, unless a follow-up started meanwhile (422.776541ms)
✔ Ship on a local repo merges into the branch it started from, only into a clean checkout on that branch (573.446125ms)
✔ a merge conflict leaves your checkout as it was (353.668167ms)
✔ a restart cuts a push off: the ticket can ship again without a new agent run (199.505292ms)
✔ a ticket from an issue: the PR closes it, and the issue hears when the ticket starts and when the PR opens (485.715834ms)
✔ the built-in forms: Feature (the playbook's intent sections) and Bug (128.988708ms)
✔ a repo's committed forms replace built-ins by name and add their own; broken ones are reported (381.050625ms)
✔ a form is checked when it's read: GitHub's schema, nothing half-used (2.646792ms)
✔ answers become Markdown, one heading per answered field, the way GitHub writes an issue (0.889958ms)
✔ the server's check of the answers: what the browser would also stop, and what only a crafted request sends (0.563792ms)
✔ findRepos: git repos a few levels down; not inside one, not in node_modules or hidden folders, not worktrees (706.493541ms)
✔ repoRoots: ~ is your home; folders that don't exist are left out (0.231959ms)
✔ resolveRepo: only repos in the roots, the clones or TARGET_REPO, with a commit (300.83525ms)
✔ cloneGitHub refuses anything that isn't a GitHub repo before running anything (0.487125ms)
✔ a clone: branch from GitHub's default branch, fetched first; the review diff is measured from there (353.3255ms)
ℹ tests 114
ℹ suites 0
ℹ pass 104
ℹ fail 0
ℹ cancelled 0
ℹ skipped 10
ℹ todo 0
ℹ duration_ms 4948.211
```

## Run 2

Command: `npm run check && npm test`

End of the output:

```

> sdlcopilot@0.1.0 check
> tsc


> sdlcopilot@0.1.0 test
> node --test "test/**/*.test.ts"

✔ defaultDataDir is ~/.sdlcopilot (0.480125ms)
✔ first start prints the token link, a restart names SDLCopilot and keeps the token (14.854875ms)
✔ server: the core imports no feature; a feature imports only the core and itself (17.964917ms)
✔ page: the same rule for public/js (2.780292ms)
✔ parseGitHub: owner/name or a github.com link; nothing else is cloned (0.764417ms)
✔ same-origin browser and curl are allowed (0.405ms)
✔ other websites and DNS rebinding are blocked (0.074416ms)
✔ the token is made once, only its hash is saved, and the API needs it (1.781291ms)
✔ no features: a ticket is a build run that ends done, and only the core's statuses exist (32.238875ms)
Feature broken, runStart: Error: boom
    at Object.runStart (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/test/core/lab.test.ts:89:149)
    at hook (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:63:68)
    at run (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:163:7)
    at pump (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:92:39)
    at Object.enqueue (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:88:5)
    at TestContext.<anonymous> (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/test/core/lab.test.ts:95:7)
    at Test.runInAsyncScope (node:async_hooks:226:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    at Test.postRun (node:internal/test_runner/test:1542:19)
Feature broken: session: Error: boom
    at Object.session (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/test/core/lab.test.ts:123:82)
    at file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:167:70
    at Array.flatMap (<anonymous>)
    at run (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:167:29)
    at pump (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:92:39)
    at Object.enqueue (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/src/core/runner.ts:88:5)
    at runOnce (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/test/core/lab.test.ts:111:9)
    at TestContext.<anonymous> (file:///Users/yonatankarp-rudin/.agentic-sdlc-lab/worktrees/t-mxkcanly-ea53/test/core/lab.test.ts:124:23)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
✔ a feature from outside the core: its phase, status, fields, route and hooks, in order (28.439666ms)
✔ a phase no installed feature runs fails its ticket (never a build with write tools); the queue goes on (3.974459ms)
✔ session additions: features' instructions, skills and tools reach the SDK; none leaves the options as they were (4.935458ms)
✔ settings: built-in defaults, TIER_<PHASE>=tier[:effort], MODEL_<TIER>=any model name; a typo is an error (0.876125ms)
✔ a ticket names tiers; the model each stands for is fixed when the ticket is created (0.182458ms)
✔ older tickets: their one model everywhere, tier guessed from its name (0.074875ms)
✔ paths inside the worktree are inside (1.663959ms)
✔ escapes are outside (0.856ms)
✔ decide: file tools in the worktree run, everything else asks (3.343583ms)
✔ decide: only the exact safe git commands skip the prompt (0.087208ms)
✔ decide: anything under .git asks, because it controls what git runs (1.439917ms)
✔ Bash waits for approval, then the run completes and is stored (16.804459ms)
✔ AskUserQuestion answers are keyed by the question text (1.262583ms)
✔ cancel settles a pending request and marks the ticket cancelled (0.933416ms)
✔ a run that throws is marked failed with the error (0.726333ms)
✔ an error result followed by the SDK's throw shows one error, not two (2.40725ms)
✔ resume passes the stored session id (0.939583ms)
✔ restart marks unfinished tickets and open requests as interrupted (0.8305ms)
✔ a resumed session's run cost is its own, not the session's running total (1.25225ms)
✔ a step-01 database is migrated in place: old tickets become build phase (10.428542ms)
✔ a feature's own tables: its migrations run once each, in order, tracked per feature (2.646291ms)
✔ ticket names: a readable slug of the title plus the end of the id, for the branch and the folder (192.902084ms)
✔ reviewDiff: the ticket's change, committed or not, new files included, the audit trail left out (603.666541ms)
✔ relative links in Markdown point at existing files (125.0685ms)
✔ the old name appears only in the design notes, the upgrade note, eval results and audit trails (48.976458ms)
✔ package.json is named sdlcopilot (0.104042ms)
✔ README: sections in order, badges, screenshots, no developer content (0.575625ms)
✔ the user guide covers every topic (33.88875ms)
✔ the upgrade note covers the rename (0.13475ms)
✔ design notes keep every step and lesson (0.205042ms)
✔ developer doc has layout, commands and screenshots (0.0975ms)
✔ the tasks load, each with a request, a plan, its code and hidden tests (7.987459ms)
✔ parseChoice: tier/effort, checked (1.351417ms)
✔ a build passes only if the hidden tests pass; the agent never saw them (659.95475ms)
✔ the budget: no new build starts once it is spent (536.672ms)
✔ evalQuery: Bash only in the SDK's sandbox, and nobody to ask: what the core wouldn't allow is denied (0.468667ms)
✔ intent, plan, verification and approvals are rendered from the database and committed (363.826584ms)
✔ only the artifacts are committed; the agent's code stays as it is (390.428833ms)
✔ nothing new: no commit; a tampered file is restored, and the history shows it (537.741708ms)
✔ the server's commit runs no hooks, even ones the agent could write (188.868708ms)
✔ the agent can read the audit artifacts but writing them asks (the artifacts feature's rule, then the core's) (0.706ms)
✔ artifacts are recorded when the plan is approved and when the ticket stops, not on every run (5.788917ms)
✔ a failure to record shows as an error card and doesn't stop the ticket (29.95ms)
✔ no agreed command: the build finishes without checks (2.818375ms)
✔ failing checks go back to the agent, which fixes them in the same session (31.891541ms)
✔ only the last fix round escalates to the plan model (7.825208ms)
✔ after maxFixRounds failed fixes the ticket waits for you; a message starts a fresh round (2.657125ms)
✔ a timed-out check counts as failed (1.140708ms)
✔ cancelling while checks run stops them and cancels the ticket (0.947041ms)
✔ each OS gets the policy it can enforce: per command, or (Windows) granted at start (3.723459ms)
✔ parentFolders: every folder above the grants, once, drive root left out (0.162875ms)
﹣ a check runs in the worktree and reports exit code and output (0.056375ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-19761-0.sock

﹣ reads: worktree and toolchains yes, the rest of home no (0.04175ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-19761-0.sock

﹣ writes: worktree and check home yes, elsewhere no (0.039916ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-19761-0.sock

﹣ network: loopback for the check's own processes yes, outside no (1.516458ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-19761-0.sock

﹣ no Unix sockets in home (Docker's lives there), even with network on (0.078916ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-19761-0.sock

﹣ a check that runs too long is killed, with what it started (0.043875ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-19761-0.sock

﹣ cancelling the ticket kills the check (0.045542ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-19761-0.sock

﹣ checks get a private HOME and none of your other env vars (0.07825ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-19761-0.sock

﹣ the lab's data folder stays unreadable even outside home: lab.db, other tickets' worktrees (0.045791ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-19761-0.sock

✔ toolchainDirs: the top folder in home of each PATH entry, never home itself (0.248458ms)
﹣ Ctrl+C and kill still stop a process that started the sandbox (0.039667ms) # no sandbox here: The check sandbox can't start:
- listen EPERM: operation not permitted /tmp/claude/srt-mux-19761-0.sock

✔ changesTest: test folders and the usual test names, case-sensitive; only Edit and Write (1.2255ms)
✔ importPath: relative to the importing file, never outside the repo (0.4325ms)
✔ instructions: CLAUDE.md files and their imports at the base commit; mentions in code, e-mails and escapes are not imports (501.57975ms)
✔ a skill copy keeps only its description and its folder's name: allowed-tools would skip your approval (5.545167ms)
✔ skills: copied from the base commit as a plugin with their files; a skill added later, or none, gives nothing (457.390875ms)
✔ the Debug tab's record: one run item (setup, then stats), tool results with how each call was allowed (7.973834ms)
✔ plan phase: read-only tools, and the final message becomes a plan waiting for review (7.557709ms)
✔ approving the plan starts the build in a new session, from the plan, on the build model (10.082625ms)
✔ requesting changes re-runs planning with the feedback, still read-only (1.439333ms)
✔ cancelling while a plan waits closes the plan (1.0085ms)
✔ planning returns structured output: the plan and a proposed check command (0.889958ms)
✔ approving saves the command as edited; the build is checked and passes (1.450792ms)
✔ approving without a command field keeps the proposed one; an empty one turns checks off (2.552334ms)
✔ spec first: spec → changes → approved spec → plan (same session) → approved plan → build (new session) (4.295834ms)
✔ cancelling a spec waiting for review (1.033708ms)
✔ the request: the issue's body, and only the comments of people with write access (5.90975ms)
✔ getIssue reads what gh returns, with each comment's role (0.429791ms)
✔ routes: only for repos the lab offers; a repo not on GitHub gets no picker (6.975125ms)
✔ an issue-form issue's sections; this repo's issue templates are the built-in forms (0.499209ms)
✔ from a form: the appendix has the comments and where they came from, not the body (0.141458ms)
✔ the issue's label: the step, or that it needs you or stopped; none once merged (0.1035ms)
✔ review.md: each round with its verdict and who reviewed (163.211042ms)
✔ a passing build is reviewed in a new session, read-only, on the review tier; no blocking findings: done (8.334959ms)
✔ blocking findings go back to the build's session; a fix may change a test only with your approval; then it waits (4.460084ms)
✔ a build that changed nothing isn't reviewed; a reviewer without a findings list stops the ticket for you (2.241291ms)
✔ a done GitHub ticket ships on its own: commit, push (hooks off), PR against the branch it started from (1199.318208ms)
✔ never a forced push: if the PR branch moved on GitHub, the ticket waits in ship_failed with git's reason (712.643166ms)
✔ nothing ships on its own without a change, without GitHub, or once the ticket moved on (352.362375ms)
✔ a merged or closed PR removes the worktree, unless a follow-up started meanwhile (425.1635ms)
✔ Ship on a local repo merges into the branch it started from, only into a clean checkout on that branch (588.645791ms)
✔ a merge conflict leaves your checkout as it was (340.246167ms)
✔ a restart cuts a push off: the ticket can ship again without a new agent run (184.769417ms)
✔ a ticket from an issue: the PR closes it, and the issue hears when the ticket starts and when the PR opens (467.196042ms)
✔ the built-in forms: Feature (the playbook's intent sections) and Bug (133.779417ms)
✔ a repo's committed forms replace built-ins by name and add their own; broken ones are reported (350.029125ms)
✔ a form is checked when it's read: GitHub's schema, nothing half-used (1.166958ms)
✔ answers become Markdown, one heading per answered field, the way GitHub writes an issue (0.323833ms)
✔ the server's check of the answers: what the browser would also stop, and what only a crafted request sends (0.309458ms)
✔ findRepos: git repos a few levels down; not inside one, not in node_modules or hidden folders, not worktrees (690.399167ms)
✔ repoRoots: ~ is your home; folders that don't exist are left out (0.248958ms)
✔ resolveRepo: only repos in the roots, the clones or TARGET_REPO, with a commit (318.068875ms)
✔ cloneGitHub refuses anything that isn't a GitHub repo before running anything (0.444917ms)
✔ a clone: branch from GitHub's default branch, fetched first; the review diff is measured from there (283.583459ms)
ℹ tests 114
ℹ suites 0
ℹ pass 104
ℹ fail 0
ℹ cancelled 0
ℹ skipped 10
ℹ todo 0
ℹ duration_ms 4979.462791
```
