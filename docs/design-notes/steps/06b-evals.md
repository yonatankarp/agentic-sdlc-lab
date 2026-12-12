# Step 06b: evals

Which model should build? Does a prompt change help? Until now the answer was a feeling from the last few tickets. An eval answers it with numbers: the same tasks, run the same way, scored by something the agent can't argue with.

```bash
npm run eval -- --models fast/low,balanced/medium --repeat 2 --budget 3
```

It runs the lab's **build** on each task, for each model choice, and prints pass rate, cost, turns and time:

| Model | Passed | Mean cost | Mean turns | Mean time | Skipped |
|---|---|---|---|---|---|
| fast/low (haiku) | 5/5 | $0.004 | 6.2 | 14s | 0 |
| balanced/medium (sonnet) | 5/5 | $0.074 | 5.8 | 14s | 0 |

That's the first run, on 2026-12-12 (`evals/results/2026-12-12-09-01-50.json`): $0.39 for ten builds. **Read it as "the tasks are too easy", not "haiku is as good as sonnet".** Both models passed everything, so this set can't tell them apart. The fast model was 18 times cheaper and as quick, which is worth knowing for small, well-specified builds. An eval set earns its keep when some runs fail: the next tasks should be harder (several files, an existing codebase to read, a plan that leaves something open).

The full results (every run, and the hidden tests' output when one failed) go to `evals/results/<time>.json`. Commit them with a prompt change, and the PR shows what the change did.

**It spends real money.** Every build is a real API call. `--budget` (default $2) stops starting builds once that much is spent, and `--run-budget` (default $0.50) caps each build, like `MAX_BUDGET_USD`. Evals never run in `npm test` or CI.

## What a task is

```
evals/tasks/fix-add/
  task.json   the request and the approved plan
  repo/       the code the agent gets (a fresh git repo per run)
  hidden/     the tests that decide: copied in after the build, never seen by the agent
```

There are five: a bug fix (`fix-add`), three small new functions (`slugify`, `parse-duration`, `lru-cache`) and a change to existing code that must keep its old callers working (`paginate`). Each hidden test checks only what the request says, so a pass means "did what was asked", not "guessed my test".

The build is the lab's own, not an imitation:

- `createLab` from `src/core`: the same session options (no settings, no MCP, the build's tools, turns and budget caps);
- gates' `buildPrompt`, from the request and the plan, as an approved ticket gets it;
- the hidden tests run with the checks feature's `createCheckRunner`: sandboxed, no network, as a ticket's checks.

What is left out, on purpose: the spec and plan phases (each task comes with a plan, so the build is measured alone), agreed checks and their fix rounds, and the review. Evals for those phases can come later, with tasks of their own.

## Nobody at the keyboard

A ticket stops and waits for you whenever the agent wants something the core's rule doesn't allow. An eval has nobody to wait for. The choices were to deny every such request (safe, but then the agent can't run tests, so we'd be measuring a weaker agent than the one you use) or to allow them. Allowing them unsandboxed would run whatever the agent decides on your Mac.

So the eval allows Bash **only inside the SDK's own sandbox**. The SDK's `sandbox` option is built on the same sandbox runtime as step 03's checks:

| Setting | Effect |
|---|---|
| `enabled`, `failIfUnavailable` | Bash runs sandboxed; no sandbox on this machine and the run fails, never runs unsandboxed |
| `autoAllowBashIfSandboxed` | a sandboxed command needs no approval |
| `allowUnsandboxedCommands: false` | the agent can't ask to leave the sandbox |
| `network: { strictAllowlist, allowedDomains: [] }` | no network |
| `filesystem: { denyRead: [home], allowRead: [worktree, toolchains] }` | your home folder is unreadable, except the toolchains (the same list the checks use) |
| `credentials: { preset: "standard" }` | SSH, cloud and Claude sign-in files are hidden as well |

Anything else that would ask you (a file outside the worktree, a question) is denied, with a message telling the agent nobody can approve and to work with what it has.

A probe asked the eval's session to reach the network, write to and read from the home folder, and write in the worktree. Only the last worked: `deny network-outbound example.com:443`, `touch: …/lab-eval-probe: Operation not permitted`, `head: …/.zshrc: Operation not permitted`, `inside`.

The eval adds all this without touching the lab. `createLab` takes the SDK's `query` function as a dependency (tests pass a fake). `evalQuery(query)` wraps it: same options, plus `sandbox` and an unattended `canUseTool`. In Kotlin terms, it's a decorator over an injected interface, the way you'd wrap a `HttpClient` in tests or add retries, and the class using it never knows.

## The layout

```
evals/
  tasks/<name>/   the tasks
  evals.ts        loadTasks, evalQuery, runEvals, summarize
  run.ts          the command line (npm run eval)
  results/        one JSON file per run
test/evals/       the runner with a fake agent: a fix passes, no fix fails, the budget stops, the sandbox is set
```

`evals/` is a composition root, like `src/server.ts`: it wires the core with pieces of features (the build prompt, the check sandbox). The architecture test checks `src/` and `public/js/` only.

## A trap the tests found

The first version of the test said an agent that fixed nothing still passed. The fake hidden-test runner starts `node --test` from inside `npm test`. Node's test runner sets `NODE_TEST_CONTEXT` for its children, and a `node --test` that inherits it reports to the parent run and exits 0, whatever its tests did. The real runner builds the check's environment from scratch (step 03), so only the fake was affected. It now drops that variable. Lesson: a check that can only pass isn't a check; the "no fix fails" test caught it.

## Try it yourself

1. Add a task: a small repo with a bug you've seen in real life, a request and a plan, and a hidden test. Run only it: `npm run eval -- --tasks <name> --models fast/low`.
2. Change one line of `buildPrompt` in `src/features/gates/prompts.ts` (say, ask the agent to always add a test). Run the evals before and after with `--repeat 3`. Did the pass rate move more than the runs differ among themselves?
3. Run with `--keep` and open a worktree from a failed run. Was the task unclear, the plan wrong, or the model not good enough? Which of those would a better eval task fix?
4. Why does the eval deny the agent's questions instead of answering "do what you think is best"? What would that change in what the eval measures?
