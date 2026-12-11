# Step 05: ship

Until now a finished ticket stayed in its worktree. This step gets its work out of the lab:

- **A repo whose `origin` is on GitHub** gets a pull request on its own once the review passes. The server commits the agent's work to the ticket's branch, pushes it and opens the PR with `gh`. A follow-up on an open PR pushes its new commits to the same PR.
- **Any other repo** gets a local merge when you press "Merge into main" (or whichever branch the ticket started from).
- **A merged or closed PR** removes the ticket's worktree. The server asks `gh` every `PR_POLL_MIN` minutes (default 3) and at startup. The branch stays.
- **The drawer shows the change:** "Changes" is the same diff the reviewer reads, coloured by line.

```
done ─(GitHub, a change)→ shipping → pr_open ─merged→ merged
  │                          │          └─closed→ pr_closed
  │                          └─push or gh failed→ ship_failed (Retry)
  └─(local repo, your button)→ merged
```

| Piece | Where |
|---|---|
| Commit, push, PR; local merge; the cleanup poll | `src/ship.ts`: `createShipper` (`afterDone`, `ship`, `poll`) |
| Git as the server runs it: hooks off, its own identity | `src/artifacts.ts`: `labGit` |
| The hand-off after a run ends done and is recorded | `src/agent.ts`: `onDone` |
| `base_branch`, `pr_url` (migration 6); `shipping` becomes `ship_failed` on restart | `src/store.ts` |
| `POST /api/tickets/:id/ship`, `GET /api/tickets/:id/diff`, the poll timer | `src/server.ts` |
| Changes, the Ship button, the PR link, new statuses in the columns | `public/app.js`, `public/index.html` |

## Decisions

Yours:
- **Pull requests open automatically after the review.** GitHub's PR review is where you look at the change.
- **Repos without GitHub merge locally.**
- **The worktree goes when the PR is merged or closed**, so a follow-up can still update an open PR.
- **Agents in CI are a separate step** (05b): they run on GitHub and need their own secrets and permissions.

Mine:

- **A local merge needs your button.** You chose "automatic" for pull requests. A local merge changes your own checkout, possibly while you're editing in it, and nothing comes after it to catch a mistake. A PR has GitHub's review after it.
  - The merge goes into the branch the ticket started from, which is now stored on the ticket.
  - It happens only if your checkout is on that branch, clean, and not in the middle of a merge or rebase. It is a merge commit (`--no-ff`).
  - A conflict runs `merge --abort`, so your checkout is left as it was.
- **Hooks are off for push and merge too.** Step 03b turned them off for the server's commits. A repo can set `core.hooksPath` to a tracked folder (`.githooks`, husky). The agent can edit that folder, so after a merge its files are the hooks in your checkout. The tests check this, and a check without the guard confirmed such a hook really runs.
- **Never a forced push.** If the PR branch moved on GitHub (you applied a suggestion there), the push fails. The ticket waits in `ship_failed` with git's message, and nothing is overwritten.
- **No change, no PR.** A ticket whose only change is its audit trail stays done.
- **Ship status is decided at one moment.** The runner hands over after the "done" audit commit and before the next job starts. The shipper reads the status again and sets `shipping` before it returns. A follow-up queued in between wins, and nothing can start on the ticket while it ships.
- **The cleanup checks again before it deletes.** `gh` takes seconds to answer, and a follow-up can start meanwhile. The status is read again just before `git worktree remove --force`. Otherwise the cleanup could delete a worktree under a running agent.
- **A restart while shipping leaves `ship_failed`, not `interrupted`.** The work is finished, so Retry is enough. A new agent run (a follow-up) would cost money just to push.
- **The PR targets the branch the ticket started from** (`--base`). A ticket branched from a feature branch doesn't get a PR to main full of someone else's commits. Tickets from before this step don't know that branch, so theirs goes to GitHub's default branch.
- **The lab's identity.** Its commits say `agentic-sdlc-lab`, as the audit commits do, so `git log` shows what agents wrote. The push uses your git credentials, and `gh` uses your login.

## Tried for real

- **Unit tests with real git.** A bare repo stands in for GitHub. The repo's `origin` reads `https://github.com/octo/repo`, and `insteadOf` sends pushes to the bare repo. Only `gh` is faked. The tests cover:
  - The PR path: commit, push, `--base main`. A follow-up pushes to the same PR.
  - A push rejected without force.
  - No hook running.
  - Each case where nothing ships.
  - The cleanup, including the race with a follow-up.
  - Local merge: the refusals, the merge, and a conflict that leaves the checkout as it was.
  - A restart while shipping.
- **In the browser:** a scratch ticket's Changes showed the diff in colour, and its button read "Merge into main". Through the API, Ship merged it into the scratch repo and removed the worktree. The drawer then showed `merged`, without the button.

No real PR has been opened on GitHub yet. The first auto-shipped ticket will be its first test.

## What it doesn't do

- **Delete branches.** Locally they stay. On GitHub, deleting them is the merge button's choice.
- **Bring PR review comments back to the agent.** You can paste them into a follow-up, which pushes to the same PR.
- **Merge the PR.** That stays yours on GitHub.
- **Other hosts** (GitLab and others). A repo whose origin isn't on GitHub merges locally.

## Exercise

1. A PR gets a review comment on GitHub. Sketch how the lab could pick it up (`gh pr view --json reviews`, the poll) and start a follow-up. What should stop a comment from a stranger on a public repo from directing your agent?
2. `ship_failed` after a rejected push means someone changed the PR branch. What would a safe "update and retry" do: rebase, merge, or ask the agent?
