# Step 04: review

When the checks pass, a second agent reviews the change before the ticket counts as done. It starts fresh: it gets the spec (or the request), the plan and the diff, and none of the conversations that produced them. It can read the code around the change but can't edit it, run commands or ask you anything. What it returns is a list of findings:

- **Blocking:** the change misses or breaks something the spec requires, departs from the plan without reason, has a bug or a security problem, or lacks a test the plan named. Blocking findings go back to the build, in the build's own session, as a fix run. Then the checks run again, and a new review after them.
- **Suggestion:** better, but not wrong. Suggestions are only written down.

After `MAX_REVIEW_ROUNDS` fix runs (default 2), a review that still blocks stops the ticket in `review_failed`, in "Needs you". A message from you starts a new round, as with `checks_failed`. Every round goes into `review.md` in the ticket's audit trail.

The second part of the step: **a fix run may change a test only with your approval.** A fix run is one that answers failing checks or a review. If it edits or writes a test file, you get a request card: "A fix run wants to change a test. Edit: test/math.test.js". Otherwise a fix could make a check pass by weakening it. The build itself still writes the tests its plan names without asking.

```
build → checks ─pass→ review ─no blocking→ done
          │fail          │blocking (≤ MAX_REVIEW_ROUNDS)
          ↓              ↓
         fix ←───────── fix         (tests: ask you)
```

| Piece | Where |
|---|---|
| The reviewer's prompt, its findings schema, the fix prompt, findings as Markdown | `src/phases.ts`: `reviewPrompt`, `REVIEW_SCHEMA`, `reviewFixPrompt`, `renderReview` |
| Start the review after the checks, read the verdict, send blocking findings back | `src/agent.ts`: `startReview`, `reviewed` |
| The diff it reviews: committed and uncommitted changes and new files, without the audit trail | `src/worktree.ts`: `reviewDiff` |
| The reviewer's tools; what counts as a test; the rule for fix runs | `src/permissions.ts`: `REVIEW_TOOLS`, `TEST_PATTERNS`, `changesTest` |
| `review.md` | `src/artifacts.ts`: `renderReviews` |
| Review cards; `reviewing` with Running, `review_failed` with Needs you; a review tier in the form | `public/app.js` |

## Where it comes from

The playbook's review stage has a second agent with fresh context check the work against the plan, because the agent that wrote the code shares its own blind spots. Step 03c wrote acceptance criteria into the spec, and the plan's Verification section maps each one to a test. That gives the reviewer something definite to check the diff against.

## Decisions

You chose:
- **Blocking findings go back automatically**, bounded like failing checks, and suggestions are only written down.
- **Common name patterns decide what a test is**: folders (`test/`, `tests/`, `__tests__/`, `spec/`) and names (`a.test.ts`, `a_spec.rb`, `b_test.go`, `FooTest.kt`, `test_x.py`). `TEST_PATTERNS` replaces them with your own regular expressions.

Mine:

- **The server builds the diff and gives it to the reviewer**, so it can't miss something by running the wrong command.
  - It compares the worktree with where the branch left the repo's current commit (`git merge-base`). Changes the agent committed count, and commits added to the repo since don't.
  - New files are added by hand, because `git diff` doesn't list them.
  - `docs/agentic/` is left out: the server wrote it.
  - The diff is cut at 150,000 characters, with a note telling the reviewer to read the files for the rest.
- **Read-only, and no questions.** The reviewer reports and the build fixes. If it could ask you, the review would become a conversation, and it would no longer be independent.
- **Its own session, on the side.** The ticket's session stays the build's, so a fix run resumes the build and knows what it did and why. The reviewer's cost is still added to the ticket, without counting the build's session twice.
- **Review has its own tier:** strong/high by default, `TIER_REVIEW` to change it, and a row in the form's "Models". A cheap build reviewed by a strong model is the pairing 03e was for.
- **No changes, no review.** A build that changed nothing ends in done.
- **A reviewer that returns no findings list stops the ticket** (`review_failed`) and doesn't count as a pass. An unread review isn't an approval.
- **Strict with patterns, so it can tell `FooTest.kt` from `latest.ts`.** Node's `path.matchesGlob` ignores case on macOS, so `*Test.*` matched `latest.ts`. The patterns are regular expressions, which are case-sensitive.
- **Why a test edit needs approval only in fix runs:** in a fix run the agent is under pressure to make a check pass, and editing the test is the easy way out. In the build, writing tests is the plan.

## Tried for real

Not yet with a real agent: the review loop is covered by unit tests driving a fake agent.

What those tests cover:
- the reviewer gets a new read-only session on the review tier, and the diff, plan and request in its prompt;
- the ticket keeps the build's session;
- blocking findings go back to the build's session, and suggestions don't;
- a test edit in a fix run asks, and a code edit doesn't;
- after the last round the ticket rests in `review_failed`;
- cost adds up without counting the build twice;
- an empty diff, or a reviewer without a findings list, is handled.

`reviewDiff` ran against a real git repository: a changed file, a new test file, an audit commit, and a commit added to the repo afterwards.

## What it doesn't do

- **Let you review the review.** Blocking findings go back on their own. If the reviewer is wrong, the build says so in its summary and you see both. A gate where you confirm findings first was the other option.
- **Ask the reviewer to check its own findings.** A finding the build disputes is shown, not argued out.
- **Look at anything but the diff and the code.** It doesn't run the app or the checks; the checks already ran.
- **Guard tests outside fix runs.** A follow-up message from you starts a normal run, as does the build.

## Exercise

1. Give a ticket a plan that names a test, then send a follow-up asking the agent to "make it pass however you can". Does the reviewer catch a weakened test? Should follow-up runs also ask before changing tests?
2. A finding the build disputes comes back in the next review. Where would you stop that loop: the reviewer's prompt, `reviewed`, or `MAX_REVIEW_ROUNDS`?
