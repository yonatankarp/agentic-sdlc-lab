# Step 03d: intent forms

A new ticket starts like a new GitHub issue: you pick a form (Feature, Bug, or one your repo adds), fill in its fields, and the server writes your answers as the ticket's `intent.md`, one heading per answered field. "Blank" is still there for free text.

The forms use **GitHub's issue-form schema**, the same YAML you write for `.github/ISSUE_TEMPLATE/*.yml`: `input`, `textarea`, `dropdown`, `checkboxes` and `markdown` fields, with a label, help text, a placeholder and `required`.

```yaml
name: Bug
description: Something doesn't work as it should
title: "Fix: "
body:
  - type: textarea
    id: actual
    attributes:
      label: What happens
      description: What goes wrong, and where.
    validations:
      required: true
  - type: dropdown
    id: frequency
    attributes:
      label: How often
      options: [Always, Sometimes, Once]
```

| Piece | Where |
|---|---|
| Built-in forms: Feature (the playbook's intent sections) and Bug | `templates/intent/*.yml` |
| Read a form and check it; load the built-ins and the repo's; check answers and write Markdown | `src/intent.ts`: `parseForm`, `loadForms`, `renderAnswers` |
| `GET /api/intent-forms`; create with `{form, answers}` or free text `{prompt}` | `src/server.ts` |
| The picker and the fields | `public/app.js`, `public/index.html` |
| The spec respects the intent's constraints and answers its open questions (asking you), carrying only those you leave open | `src/phases.ts`: `specPrompt` |

## Where it comes from

The playbook's Stage 1 (Plan) shows an example `intent.md` with five sections: Problem, Proposed outcome, Affected users and systems, Constraints, Open questions. Those are the built-in Feature form's fields. The playbook says the organization agrees on its template and a lead signs off on it; here that's a form file committed to the repo.

## Decisions

You chose: **you fill the template** (no extra agent run; the spec stage asks the questions), **built in but overridable per repo**, and, in a second round, **GitHub's issue-form YAML** with **several forms and a picker**. The first version of this step was a Markdown template prefilled in one text box, like GitHub's older `.md` issue templates. You pointed at GitHub's issue forms instead: separate fields, help text, required marks.

Mine:

- **A repo's forms live in `docs/agentic/templates/*.yml`, read from its `HEAD`** (`git ls-tree` and `git show`, not the files on disk). A form is a team agreement, so it counts once it's committed. An agent can't change it either: it works on its own branch, and edits under `docs/agentic/` ask you. A file named like a built-in (`bug.yml`) replaces it; any other adds a form.
- **Not `.github/ISSUE_TEMPLATE/`.** Those forms brief outside bug reporters; these brief an agent. Same schema, so copying one over is a file copy.
- **A broken form is skipped and named**, above the board ("Some intent forms couldn't be read: … field 1: needs an id"), so one bad file doesn't take away the others.
- **The server checks every answer against the form**: required fields and checkboxes, dropdown values that must be one of the options, one value unless `multiple`, text only, 20,000 characters at most. The browser's `required` marks are a convenience; a request from curl or an old tab meets the same rules. In Kotlin terms, the form is the schema and `renderAnswers` is the validator that runs at the trust boundary, like a request DTO with Bean Validation, except the schema comes from a file at runtime.
- **The Markdown is GitHub's way of writing an issue body**: `## Label` and the answer. Unanswered optional fields are left out (GitHub writes `_No response_`; for an agent that's noise). A dropdown is its choices joined by commas; checkboxes are a task list; a textarea with `render:` goes in a code block whose fence is longer than any backticks inside.
- **The title**, when you leave it empty, is the form's `title` prefix plus the first answered line: "Fix: add(2, 3) returns -1 in math.js". It also names the branch.
- **Form text is shown as text.** A form comes from the target repo, so its labels and help text are set with `textContent`, like everything else on the page that isn't ours.
- **Labels are linked by id**, with the help text as `aria-describedby`. Wrapping a dropdown in its label would put all its options into its accessible name.
- **One dependency, `yaml`** (no dependencies of its own), because Node has no YAML parser and the point is GitHub's own format.

## Tried for real

The scratch repo with a `chore.yml` form of its own (a note, a required task, a required checkbox) and a `broken.yml` with a field missing its id, both committed:

- The picker showed Bug, Feature, Chore and Blank. The error line named `broken.yml: field 1: needs an id`.
- Requests sent straight to the API, past the browser: an unchecked required checkbox, a dropdown value that isn't an option, an unknown form, the broken form, and an empty Feature were all refused with a message saying which field and why.
- A Bug from the browser, on haiku, cancelled at once ($0.00). Title "Fix: add(2, 3) returns -1 in math.js", branch `agent/fix-add-2-3-returns-1-in-math-js-d09c`, and `intent.md` held exactly the four answered fields, the error output in a code block.

## What it doesn't do

- **Draft the intent for you.** That's the playbook's way: brainstorm, then Claude writes it. Here you fill the form, and the spec stage asks the questions.
- **Support all of GitHub's form schema.** `labels`, `assignees`, `projects` and the `id`-less `validations` of markdown fields are ignored; `type`, `id`, `label`, `description`, `placeholder`, `value`, `render`, `options`, `multiple`, `default` and `required` are used.
- **Choose "Spec first" per form.** A chore form can't untick it for you yet.
- **Stop a question card being sent with nothing chosen.** That behavior is older than this step.

## Exercise

1. Add a `risk` dropdown (low / medium / high) to your repo's `feature.yml`, commit it, and check the form picks it up after a page reload. Then: should "high" make "Spec first" mandatory? Where would that rule live: the form file, `renderAnswers`, or the server?
2. Make "Send answers" on a question card disabled until every question has an option or text.
