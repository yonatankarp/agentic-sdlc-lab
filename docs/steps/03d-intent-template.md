# Step 03d: the intent template

A new ticket no longer starts from a blank box. The prompt box opens with the playbook's `intent.md` sections:

```
## Problem
## Proposed outcome
## Affected users and systems
## Constraints
## Open questions
```

Fill in what you know and leave the rest empty. Empty sections are dropped, and what's left is your intent: stored as you wrote it, committed as `intent.md`, and handed to the spec stage.

| Piece | Where |
|---|---|
| The built-in template, the repo override, dropping empty sections | `src/artifacts.ts`: `INTENT_TEMPLATE`, `intentTemplate`, `dropEmptySections` |
| `GET /api/intent-template`; create drops empty sections and refuses an empty intent | `src/server.ts` |
| The prefilled box (back to the template after each ticket) | `public/app.js`, `public/index.html` |
| The spec respects the intent's constraints and answers its open questions (asking you), carrying only those you leave open | `src/phases.ts`: `specPrompt` |

## Where it comes from

The playbook's Stage 1 (Plan) shows an example `intent.md` with these five sections, under a title and author line. It doesn't give a formal template. It says the organization agrees on one, encoded as a skill that a lead signs off on. In the playbook, Claude writes the intent after brainstorming with the originator, and the product owner approves it.

## Decisions

You chose: **you fill the template** (no extra agent run; the spec stage already does the questioning), and a template that is **built in but overridable per repo**.

Mine:

- **The override is read from the repo's `HEAD`**, at `docs/agentic/templates/intent.md`: `git show HEAD:<path>`, not the file on disk. A template is a team agreement, so it counts once it's committed, not while someone is editing it. An agent can't change it either: it works on its own branch, and edits under `docs/agentic/` ask you anyway.
- **Empty sections are dropped on the server**, not in the browser, so curl and old tabs get the same rule. An untouched template is then empty, and the server answers 400 "Describe what you want". Free text without any headings still works.
- **Lines inside code fences are never headings.** Otherwise a shell comment (`# install`) in a pasted snippet could be taken for an empty section and dropped. There's a test for it.
- **The title, when you leave it empty**, is the first line that isn't a heading, so tickets aren't all titled "## Problem".
- **The intent feeds the spec.** The spec prompt now says: keep within the intent's constraints, and answer each of its open questions, asking you when it can't; only one you leave open is carried into the spec's own Open questions. That is the playbook's Design-stage check.

In Kotlin terms, `dropEmptySections` is a small pure function over `List<String>` with one bit of state (inside a fence or not). That's why it's tested on its own, with no server.

## Tried for real

Haiku, on the scratch repo. I filled Problem, Constraints and one Open question in the browser and left the other two sections empty:

- `intent.md` on the branch had only the three filled sections, and the title came from the Problem line.
- The spec run asked the intent's open question ("Should add() accept more than two numbers?") as a question card.
- My click missed the option and the card sent an empty answer. The spec then carried the question into its own Open questions, saying it wasn't answered, instead of guessing.
- Both constraints became requirements: R2, nothing else in `math.js` changes; R3, no new dependencies.
- After creating, the box went back to the template. An untouched template was refused with a 400.

## What it doesn't do

- **Draft the intent for you.** That's the playbook's way: brainstorm, then Claude writes it. Here you write it, and the spec stage asks the questions.
- **Record an author or approval status.** It's one user. The commit date and the ticket stand in for them.
- **Stop a question card being sent with nothing chosen**, as happened above. That behavior is older than this step.

## Exercise

1. Commit a template with a section of your own (say, `## Risk class` with low / medium / high) to your target repo, and check the box picks it up after a page reload. Then: should a high risk class make "Spec first" mandatory? Where would that rule live?
2. Make "Send answers" on a question card disabled until every question has an option or text.
