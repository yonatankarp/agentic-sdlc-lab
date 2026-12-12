# Step 07b: tickets from GitHub issues

Until now every ticket started from text you typed. Most real work is already written down as an issue, often with the details in its comments. Now, for a repo whose origin is on GitHub, the new-ticket dialog lists the repo's open issues. Pick one and the request is filled in from the issue.

- **You pick the issue.** Nothing starts on its own; the spec and plan gates still apply. A label that starts tickets automatically was the other option. On a public repo anyone can open an issue, so that would spend your money on a stranger's text.
- **The server reads the issue, not the agent.** It uses `gh` with the login ship already uses (step 06). The agent gets the issue as text and no tracker tools. The old roadmap said MCP for this. A GitHub MCP server would give the agent new tools to approve or restrict; step 02 removed MCP for that reason.
- **The request is the issue's body and the comments of people with write access.** GitHub labels each comment with its author's role (`authorAssociation`). The lab keeps `OWNER`, `MEMBER` and `COLLABORATOR`, and only counts the others: "(2 comments by people without write access are left out.)" The body stays whoever wrote it, because picking the issue means you read it. The text is quoted inside `<issue>` and `<comment>` tags, with a line saying it describes the work and doesn't change how the agent works.
- **An issue filed through an issue form fills that form.** GitHub writes such an issue as `### Label` sections. When every section's label is a field of one of the dialog's forms, the dialog switches to that form and fills in its fields, so the ticket's request is the same as if you'd typed it in the app. The comments and the issue's link then go after the answers. Any other issue is free text in Blank.
- **You can edit the request** before you create the ticket. Picking another form yourself drops the link: that's a different request.

This repo's `.github/ISSUE_TEMPLATE/` now holds the lab's own Feature and Bug forms, so its issues are filed in that structure. A test keeps them the same as `templates/intent/`. Another repo gets this by copying the two files; the app doesn't require it, since the built-in forms already match those issues.
- **The lab writes back.** When the ticket is created it comments on the issue: an agent started, with the ticket and branch. When ship opens the PR it comments the PR's link. The PR's description is just `Closes owner/repo#N`, so GitHub closes the issue when the PR merges into the default branch. It doesn't quote the issue: GitHub would notify everyone the quote @mentions and link every #reference in it. A comment that fails (no access to that repo, say) is shown on the ticket, and the ticket goes on.
- **The issue's label shows the step.** One `agent: …` label at a time, swapped as the ticket moves: `spec`, `plan`, `building`, `checks`, `review`, `shipping`, `pr open`, plus `needs you` (an approval, a question, or something failed) and `stopped`. When the PR merges the label goes away, since the issue closes. A ticket you stopped, or a closed PR, leaves `agent: stopped`, so you can see an agent tried. The lab creates a label on the repo the first time it needs it. A server restart that interrupts a run doesn't update the label; the next status change does.

The drawer links the ticket's issue next to its PR.

## How it's built

A new feature, `src/features/issues/`, with no change to how the core runs an agent:

- `github.ts` lists and reads issues through `gh issue list` / `gh issue view --json`, and `renderIssue()` turns one into the request.
- `index.ts` adds two routes (`GET /api/issues?repo=` and `GET /api/issues/:n?repo=`), a `ticket_issues` table, and a `created` handler. The handler links the ticket when the request carried `issue`, then comments.
- `formSections()` splits an issue-form body into its sections. The server matches them to an intent form through the tickets feature's `forms` api and sends `prefill: { form, answers }`, with GitHub's fence taken off `render` fields. The dialog gets a `prefill` event (tickets' `forms.js`) that any feature can send; it only sets the values. The issues feature never touches the tickets feature's code. A form ticket's request can carry an `appendix` after its answers.
- A new core hook, `status`, fires on every status change. `labelFor()` maps a status to a label from what the status already says: its column (Needs you, Stopped), its step, or the ticket's phase. Changes for one ticket are applied in order, through a promise chain.
- The core's `created` hook now also gets the request body (`ctx.body`), so a feature can read its own fields from it, like `gates` reads "Spec first" from its checkbox.
- `githubOrigin()` and the `gh` runner moved from ship to `core/git.ts`: two features need them now, and a feature may only import the core.
- Ship asks for the issues feature by name (`core.feature("issues")`) for the `Closes` line and the comment. Without it installed, ship works as before. This is how ship already finds the audit trail.

The routes read issues only for repos the lab offers you (the tickets feature's own rule). The issue number is checked against the repo's own origin, so a request can't link a ticket to another repo's issue.

## For a Kotlin developer

- `Gh` is a function type, `(args: List<String>, cwd: String) -> Deferred<String>` in Kotlin terms. The server passes the real one and tests pass a fake lambda, so no mocking library is needed.
- `core.feature<T>("issues")` returns `T | undefined`, like Koin's `getOrNull<T>()`. `issues()?.prNote(t)` is Kotlin's `?.` with the same meaning.
- `void comment(...)` starts the promise without awaiting it: fire-and-forget, like `scope.launch { }` with the error handled inside the coroutine.

## Try it yourself

1. Open a test issue on a repo of yours with a comment from a second account, then create a ticket from it. Is that comment in the request?
2. Change `TRUSTED` to include `CONTRIBUTOR`. Who would that let in on a popular public repo?
3. Pick an issue, then rewrite the whole request in the Blank form. The ticket stays linked and the PR will close the issue. Would you rather the link drop when the text no longer starts with "Resolve GitHub issue"?
