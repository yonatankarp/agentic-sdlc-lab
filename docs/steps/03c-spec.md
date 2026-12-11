# Step 03c: spec, requirements before the plan

Step 02 put a plan in front of you before any code. This step puts a **spec** in front of the plan. They are different documents, answering different questions:

| | `spec.md`: requirement level | `plan.md`: implementation level |
|---|---|---|
| Answers | **what** and **why**: the behavior wanted, for whom | **how**: which files change, and in what way |
| Contains | problem, requirements (R1, R2…), acceptance criteria (AC1, AC2…), non-goals, open questions | goal, changes per file, verification, risks, the check command |
| Signed off by | the product side (in the playbook, the product owner) | the engineer |
| Changes when | the requirement changes | the approach changes; the spec stays put |

With one person in both roles it is still two decisions. Approving *what* is settling the scope. Approving *how* is judging the approach. Mixing them means you end up reviewing scope through file diffs.

The flow, as you described it:

```
intent   your short prompt: what you want              (intent.md)
  ↓
spec     the agent asks, you answer, it writes the     (spec.md)
         requirements; you approve or send back
  ↓
plan     the same session plans how, mapping each      (plan.md)
         acceptance criterion to a test or check
  ↓
build → checks → done                                  (verification.md)
```

| Piece | Where |
|---|---|
| The `spec` phase (read-only tools), its prompt and output schema | `src/phases.ts`: `specPrompt`, `SPEC_SCHEMA`, `planFromSpecPrompt` |
| One review gate for both documents | `src/agent.ts`: `review(kind, …)`, `reviewSpec`, `reviewPlan` |
| `POST /api/tickets/:id/spec`, and `specFirst` on create | `src/server.ts` |
| The "Spec first" checkbox; one card for spec and plan | `public/index.html`, `public/app.js`: `renderDoc` |
| `spec.md`, committed when you approve it | `src/artifacts.ts`: `renderDoc(…, "spec")` |

## Decisions

You chose: spec as its own stage with its own approval, and optional per ticket, **on by default**. Untick "Spec first" for small fixes where the ticket text already is the requirement; the ticket then starts at the plan, as before.

Mine:

- **The spec settles every "what"; the plan settles every "how".** Together they should leave the build nothing to decide, so it can run on a smaller, cheaper model (choosing a model per phase is a later step). So:
  - The spec prompt asks for *all* behavior decisions, errors and edge cases included, at the requirement level. It leaves out files, functions and libraries: that's not hiding detail, it's putting it where it can be decided, in the plan, after reading the code. It also means you approve requirements without reviewing design, and a rejected plan doesn't reopen them.
  - It asks you (AskUserQuestion) instead of guessing: a guessed requirement gets built exactly as guessed, and a question now is cheaper than a wrong build plus fix rounds. "Open questions" is only for what you chose to leave open.
  - The plan prompt calls the plan the hand-off to the builder: files in order, functions, types and test cases by name, nothing left to choose.

  (You asked why the spec forbade implementation details, when the point is to offload the work. The first version of this prompt only said what to leave out; it now also says what must be complete.)
- **Acceptance criteria are the link between the two documents.** The plan prompt's Verification section now asks which test or check proves each AC. Step 04's reviewer can then check the diff against both: does it do what the spec asked, and is it what the plan said?
- **Same session from spec to build.** Approving the spec resumes the session with a plan prompt, so the planner has the whole requirements conversation, your answers included, in context. It doesn't need to re-read `spec.md`.
- **One gate, two documents.** `review(kind, …)` does both: send back → revise in the same phase; approve spec → phase `plan`; approve plan → phase `build` with the check command. In Kotlin terms it is one function over a small sealed set (`"spec" | "plan"`), where the plan branch also carries the command.
- **`spec_review` is a resting state** like `plan_review`: it survives a restart, and cancelling it marks the spec cancelled.

## Tried for real

Haiku, a scratch repo whose `add()` subtracts:

1. **"add() returns the wrong result. Fix it."** The spec had requirements R1–R3, acceptance criteria AC1–AC5 (including negatives and decimals), non-goals, and one open question about non-numeric inputs. I approved it with a note answering that. The plan's Verification then listed AC1 to AC5, each with the test that proves it. The build added those tests and the checks passed. Four commits on the branch: ticket created → spec approved → plan approved → done. $0.006.
2. **"Add a sub(a, b) function."** The spec run stopped to ask two questions: should it also fix the broken `add`, and how should `sub` treat non-numbers? I answered in the browser ("out of scope", "plain JS behavior"). Both answers showed up as non-goals in the spec. Cancelled at the spec: the branch still has `spec.md` and the Q&A in `approvals.md`.
3. **"Spec first" unticked**: the ticket started in the plan phase.

## What it doesn't do

- **Check the plan against the spec.** The plan is asked to cover every AC; nothing verifies it did. That is step 04's reviewer.
- **Let you edit the spec text directly.** You send feedback and the agent revises, as with the plan.
- **Reopen the spec once the plan exists.** To change requirements after approving, cancel and file a new ticket, or say so in plan feedback (which updates the plan, not `spec.md`).

## Exercise

1. Add a third button to the plan card: "Back to spec". It should mark the plan cancelled, set the phase back to `spec`, and resume with a prompt asking for the revised spec. Which existing pieces of `review()` can you reuse?
2. Question: should approving a spec that still has open questions be allowed? Where would you enforce "Open questions: None": in the prompt, the schema, or the server?
