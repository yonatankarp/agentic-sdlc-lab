# Step 03b: artifacts, the audit trail

Every ticket now leaves a record in the target repo, on its own branch, next to the code:

```
docs/agentic/2026-12-11-add-sub-function-650a/   on branch agent/add-sub-function-650a
  intent.md        what you asked for, in your words
  plan.md          the approved plan, the agreed checks, your note, every earlier version and its feedback
  verification.md  every check run: time, round, result, exit code, end of the output
  approvals.md     everything the agent asked to do that needed you, and your answer
```

It follows Anthropic's [AI-native SDLC playbook](https://claude.com/resources/articles/the-ai-native-sdlc-playbook), where each stage ends by committing an artifact to version control and the next stage starts by reading it. When the branch merges, the record stays in your history: who asked for what, what was agreed, what was proven, and what the agent was allowed to do.

| Piece | Where |
|---|---|
| Render the four files from the database, commit only that folder | `src/artifacts.ts` |
| Record when a ticket is created, a plan is approved, and a ticket stops | `src/agent.ts`, `record`; `src/server.ts` |
| Agent edits to `docs/agentic/` ask you | `src/permissions.ts` |

## Mapped to the playbook

| Playbook artifact | Here | Committed |
|---|---|---|
| `intent.md`: the problem in the requester's words | your ticket text, verbatim, in the intent template ([step 03d](03d-intent-template.md)) | when the ticket is created |
| `spec.md`: the requirements, what and why | the agreed spec and its revisions ([step 03c](03c-spec.md)) | when you approve it |
| `plan.md`: the approved plan | the plan, plus the agreed check command and the revision history | when you approve it |
| the diff and its tests | `verification.md`: every check run | when the ticket stops |
| agent runs under their own identity | commits by `agentic-sdlc-lab`, not you; `approvals.md` | every commit |
| review findings | `review.md` | step 04 |

## Decisions

You chose: in the target repo on the ticket branch, in `docs/agentic/<date>-<ticket name>/`, committed at milestones, artifacts only.

**Names people can read.** The first version named the folder and the branch after the ticket id, `t-mxir07j1-650a`, which tells a person nothing. You chose the title as a slug plus the end of the id, for both: `add-sub-function-650a` (`ticketName` in `src/worktree.ts`). The slug is lowercase ASCII letters, digits and dashes, cut at a word after 50 characters, so it's a valid branch and folder name on every OS. The 4-character tail keeps two tickets with the same title apart and finds the ticket on the board; a title with no Latin letters becomes `ticket-650a`. The title never changes after creation, so the name is computed when needed, not stored. Tickets made before this keep their `agent/t-…` branch, and their next record starts a folder under the new name.

**The database is the source of truth; the files are a rendering.** The agent can edit any file in its worktree, so an audit record it writes, or could rewrite, proves little. So:

- The server writes every file, from the database, each time it records.
- An agent edit inside `docs/agentic/` goes through the permission gate and asks you. Reading is fine: the planner reads `intent.md` like any other file, which is the playbook's "the next stage reads the artifact".
- If something changes a file anyway (an approved Bash command, or a check, which may write the worktree), the next record overwrites it, and the history shows both commits. The test `a tampered file is restored, and the history shows it` does exactly this.

In Kotlin terms: the database is your aggregate, and the Markdown files are a read model you can rebuild at any time, like a projection in event sourcing.

**Only the artifacts folder is committed.** `git commit -- <folder>` commits those paths and nothing else, even if the agent staged other files. How the agent's code gets committed is step 05's decision.

**When:** when a ticket is created, when you approve its plan, and when it stops (done, failed, cancelled, checks failed). Not after each run: a fix round ends "queued", and its checks show up in the next record. Not while a plan waits for review: the playbook commits the *approved* plan, and earlier versions appear in `plan.md`'s history.

**A failure to record never takes a ticket down.** It becomes an error card ("Could not record the audit artifacts: …") and the ticket carries on.

## The security catch: the server's own commit

The server now runs `git commit` in a worktree the agent controls, outside any sandbox. Git hooks are the danger:

- A repo can set `core.hooksPath` to a folder in the working tree. That's how husky works, and the agent can edit that folder.
- `--no-verify` skips `pre-commit` and `commit-msg`, but **`post-commit` still runs**.

So the server's commits point `core.hooksPath` at a folder that doesn't exist, `.git/lab-no-hooks`, which disables all hooks. It sits inside the repo's `.git`, where the agent's writes ask you and checks can't write, so nobody can create it. The usual `/dev/null` is Unix only: on Windows it names a folder a regular user can create. Every git call also passes `core.fsmonitor=false` (step 01's lesson 2 attack) and `commit.gpgsign=false` (no signing prompt). The test plants `pre-commit`, `commit-msg` and `post-commit` hooks in a husky-style folder and checks that none ran.

## Tried for real

A haiku ticket on a scratch repo ($0.003) left three commits on its branch, all by `agentic-sdlc-lab`: `ticket created`, `plan approved`, `done`. The files matched the database. The agent's `math.js` change stayed uncommitted. The planner had read `intent.md` from its worktree and mentioned it in the plan.

## What it doesn't do

- **Record a plan that's still waiting**, or record every fix run separately. Both show up in the next record.
- **Survive deleting the branch.** The record lives on the branch; if you throw the branch away unmerged, it goes too (the database still has everything).
- **Sign commits.** The lab's commits aren't signed, and they're authored by `agentic-sdlc-lab@localhost`, not you.

## Exercise

Make the record tamper-evident, not just self-healing.

1. When recording, before overwriting, compare each file on disk with what the database renders. If they differ, and the last commit touching it wasn't the lab's, add an item "Audit file changed outside the lab: plan.md" to the ticket.
2. Test it with the tampering scenario from `test/artifacts.test.ts`.
3. Question: is a warning enough, or should a tampered audit file stop the ticket? Think about a check that legitimately regenerates `docs/` (a docs build).
