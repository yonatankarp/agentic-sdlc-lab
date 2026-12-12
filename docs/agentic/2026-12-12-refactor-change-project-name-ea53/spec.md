# Spec: [Refactor] Change project name

| | |
|---|---|
| Ticket | `t-mxkcanly-ea53` |
| State | approved |
| Versions | 2 |

## Spec

## Problem
The project began as a learning case study called "Agentic SDLC Lab" and is now a tool its owner actually uses. Its name, README and docs still read like a course. The README is a build log with a roadmap, and the only docs are step-by-step write-ups of how it was built. Someone who wants to install and use it has no user-facing guide, no picture of what it looks like, and sees "lab" branding everywhere, including in the commits, pull requests and issue comments it writes to other repos. This ticket renames the product to **SDLCopilot** and reorganizes the docs around using it. The build history is kept as design notes.

## Requirements

### Name
- **R1** — The display name is **SDLCopilot**, spelled exactly like that. Its lowercase slug is **sdlcopilot**. The slug is used where a machine-friendly form is needed: the package name, the data folder and the git author.
- **R2** — Everything a user sees while running the tool says SDLCopilot instead of "Agentic SDLC Lab", "agentic-sdlc-lab", "agentic-lab" or "the lab". This covers:
  - the browser tab title and the board header;
  - the startup messages: the first-start token-link line and the normal "running on http://localhost:…" line;
  - error messages shown in the UI that mention the tool, for example the error for a repo outside the allowed folders.
- **R3** — The package is named `sdlcopilot`.
- **R4** — What the tool writes to repositories and to GitHub uses the new name:
  - Audit-trail commits have the author `sdlcopilot <sdlcopilot@localhost>` and the message `sdlcopilot: <milestone> (<ticket id>)`.
  - Ship commits (local merge) and pull-request bodies say they were written or opened by SDLCopilot. Apart from the name, their wording and content are unchanged.
  - The comment posted on a GitHub issue when a ticket starts from it names SDLCopilot.
  - The GitHub labels the tool creates have the description "Set by SDLCopilot". The label names (`agent: needs you`, `agent: stopped`, `agent: pr open`) are unchanged.
  - The description of the skills plugin built from a repo's skills names SDLCopilot.
  - The comment at the top of the Gradle properties file written for the check sandbox names SDLCopilot.
- **R5** — The API token header is renamed to `X-SDLCopilot-Token`. The page and the server both use it, and the old `X-Lab-Token` header is no longer accepted. Token behavior is otherwise unchanged: the same one-time link, the browser keeps the token, and requests without a valid token are rejected.
- **R6** — The folder in each target repo for the audit trail and custom intent forms stays `docs/agentic/` (including `docs/agentic/templates/`). Repos already have files there, and those must keep working without changes.

### Data folder
- **R7** — When `DATA_DIR` is not set, the default data folder is `~/.sdlcopilot`.
- **R8** — There is no migration. The old `~/.agentic-sdlc-lab` folder is never read, moved, modified or deleted. A fresh `~/.sdlcopilot` starts with no tickets and no GitHub clones, and prints a new token link, like any first start.
- **R9** — A user who wants their old tickets can set `DATA_DIR=~/.agentic-sdlc-lab`. That folder then works as before: same database, worktrees, clones and token. File and folder names inside the data folder stay the same so this works. The upgrade note (R19) documents it.

### README (for users)
- **R10** — The README is written for someone who wants to install and use SDLCopilot, not for someone learning how it was built. It contains, in this order:
  1. The name, a row of badges (R11), and a short description of what the tool does: a local kanban board that takes a ticket through intent → spec → plan → build → checks → review → ship with Claude agents, with your approval at the gates. Below the description comes the board screenshot (R12).
  2. Requirements: Node 24+, git, the supported OSes with Windows marked alpha, each platform's sandbox prerequisites, and Claude authentication.
  3. Install and first start, including the one-time token link.
  4. A short "your first ticket" walkthrough, illustrated with the other screenshots (R12).
  5. The most common settings, with a link to the full configuration reference.
  6. Links to the user guide, the developer docs and the design notes.
- **R11** — The README starts with badges that state true facts about the project:
  - the status of the `test` CI workflow on `main`, linking to that workflow's runs;
  - the required Node version (24+);
  - the supported platforms: macOS, Linux, and Windows (alpha);
  - "built with the Claude Agent SDK", linking to the SDK's docs.

  There are no badges for things the project doesn't have: no license badge (there is no license file), no npm version, no coverage. Badges display without the reader needing an account or token.
- **R12** — The README includes four screenshots of the real UI, each with alt text that describes what it shows:
  1. **The board**, near the top: tickets in several columns with their status pills.
  2. **The new-ticket dialog**: an intent form, the repo picker and the per-phase model choices.
  3. **A spec or plan waiting for approval**: the ticket drawer with the document and the approve/revise decision.
  4. **Review and ship**: the diff view of a reviewed ticket with its ship action (pull request or merge).

  Images 2–4 sit in the walkthrough, next to the step they illustrate.
- **R13** — The screenshots show demo data only: demo repositories and tickets, with no real repo names, home-folder paths, usernames, tokens or token links. They are committed to the repo as image files, so the README shows them on GitHub without any external hosting.
- **R14** — One documented command retakes all four screenshots from the current UI and overwrites the committed images. It uses a fake agent and demo repos, makes no paid API calls, needs no GitHub access, and never reads or changes the user's real data folder or repos. The developer doc (R18) documents the command. Retaking the screenshots with an unchanged UI and demo data gives equivalent images: the same views and the same content.
- **R15** — The README no longer contains the step roadmap table, the source layout, or the test, e2e and type-check commands. The roadmap moves to the design notes; the layout and commands move to the developer docs.

### User guide
- **R16** — There is a user guide: Markdown docs for users, reachable from the README, with an index page listing its pages. Each page says what the feature does, when it happens in a ticket's life, what the user sees and does, and which settings affect it. Each page makes sense without the design notes. The guide covers at least:
  - **Getting started:** install, per-OS sandbox prerequisites, authentication, first start and the token, picking a repo.
  - **Configuration:** every environment variable in today's README table, with the same defaults and meanings. The one change is the `DATA_DIR` default, now `~/.sdlcopilot`.
  - **The board:** columns, status pills, the ticket drawer, the new-ticket dialog, filtering by repository.
  - **Repositories:** local repos under `REPO_ROOTS`, GitHub repos cloned on request, `TARGET_REPO`.
  - **Intent forms:** the built-in Feature and Bug forms, and how a repo provides its own under `docs/agentic/templates/`.
  - **Starting from a GitHub issue:** what is read, whose comments count, and what the tool posts back (a comment and labels).
  - **Spec and plan gates:** what you review, approve, and ask to revise.
  - **Models and effort:** tiers, per-phase defaults, per-ticket overrides, and escalation on the last fix round.
  - **Checks:** the approved check command, the sandbox, network access via `VERIFY_ALLOWED_DOMAINS` (including the Gradle host list that is in the step 03 doc today), fix rounds, timeouts.
  - **Review:** the reviewer agent, blocking findings, review rounds, and the rule that fix runs must ask before editing tests.
  - **Shipping:** the diff view, pull requests for GitHub repos, local merge for other repos, worktree cleanup after merge or close.
  - **The audit trail:** what is committed under `docs/agentic/` on the ticket's branch, and when.
  - **Repo context:** how the repo's CLAUDE.md (with its imports) and skills are used, and what is deliberately not used: the repo's settings, and skills that would grant tools that skip approval.
  - **Debug tab:** tokens, cost, time, the timeline, tool calls.
  - **Security model:** what the token protects, permission prompts, worktree isolation, what the check sandbox can and cannot reach.
  - **Evals:** what `npm run eval` measures, running it with models and a budget, and the fact that it makes real API calls.
  - **Troubleshooting:** at least a lost token (what to delete, then restart) and missing sandbox prerequisites.
- **R17** — The user guide matches today's behavior; where the old step docs disagree with the code, it follows the code. It contains no Kotlin comparisons and no "why we built it this way" story. That stays in the design notes. User-guide pages may reuse the README screenshots but don't have to.

### Developer docs
- **R18** — A developer doc, linked from the README, is for people who change SDLCopilot. It contains:
  - the source layout section from today's README, updated for the new name;
  - how to run the unit tests, the end-to-end tests (including the one-time Chromium install) and the type check;
  - how to retake the README screenshots (R14), and a reminder to do so when a pictured view changes;
  - the architecture rule that the core never names a feature;
  - a link to the design notes.

### Upgrade note
- **R19** — An "Upgrading from Agentic SDLC Lab" note states:
  - the new default data folder, and that the old one is left untouched;
  - how to keep old tickets with `DATA_DIR`;
  - that the token header changed, which matters only to scripts calling the API;
  - that the audit-commit author and message prefix changed;
  - that `docs/agentic/` in repos is unchanged.

  The old names may appear in this note.

### Design notes (the old docs, kept)
- **R20** — The existing step write-ups (`docs/steps/*`) and lessons (`docs/lessons/*`) are kept, with unchanged content, in one section labelled as design notes: how SDLCopilot was built, step by step. Its index page:
  - contains the roadmap table from today's README, including the unfinished step 08;
  - lists the lessons;
  - says the project was previously called "Agentic SDLC Lab", so the old name in these documents is expected.
- **R21** — After the move, every link works:
  - between design-note pages;
  - from the design notes to code or other docs;
  - from the README, user guide and developer docs to the design notes.

  No link points to a path that no longer exists.

### Scope of the rename
- **R22** — The old names ("Agentic SDLC Lab", "agentic-sdlc-lab", "agentic-lab") appear in the repository only in:
  - the design notes;
  - the upgrade note;
  - committed eval results;
  - this repo's own `docs/agentic/` audit trail from past tickets.

  Internal code identifiers and code comments that use the word "lab" (function, type or test-helper names, for example) are outside this rule. See Non-goals.
- **R23** — The existing unit and end-to-end tests pass. Tests that assert the old author, message prefix, header or name are updated to the new values. Apart from the renames above, behavior is unchanged.

## Acceptance criteria
- **AC1** — Given a fresh start with `DATA_DIR` unset, when the server starts, then it creates `~/.sdlcopilot` and prints a first-start line naming SDLCopilot with a `http://localhost:3457/#token=…` link. `~/.agentic-sdlc-lab` is not created, read or changed, whether or not it exists.
- **AC2** — Given a second start on the same data folder, then the startup line reads "SDLCopilot on http://localhost:3457 …" and still includes the lost-token hint.
- **AC3** — Given `DATA_DIR=~/.agentic-sdlc-lab` with an existing database, when the server starts, then the existing tickets appear on the board and the existing browser token still works.
- **AC4** — When the board is opened, then the browser tab title is "SDLCopilot" and the header shows "SDLCopilot".
- **AC5** — Given a valid token:
  - a request to `/api/tickets` with `X-SDLCopilot-Token: <token>` succeeds;
  - the same request with `X-Lab-Token: <token>` is rejected as unauthorized;
  - a request with no token is rejected.
- **AC6** — When a ticket records an audit milestone, then the commit on its branch has the author `sdlcopilot <sdlcopilot@localhost>` and the subject `sdlcopilot: <milestone> (<ticket id>)`, and it changes only files under `docs/agentic/<ticket folder>/`.
- **AC7** — When a ticket ships:
  - for a local repo, the merge commit body says it was written by agents in SDLCopilot;
  - for a GitHub repo, the PR body says it was opened by SDLCopilot.

  Both still point to the `docs/agentic/…/` folder.
- **AC8** — Given a ticket started from a GitHub issue:
  - the comment posted on the issue names SDLCopilot;
  - a label the tool creates has the description "Set by SDLCopilot";
  - label names are unchanged.
- **AC9** — Given a repo with `docs/agentic/templates/feature.yml`, when that repo is picked in the new-ticket dialog, then its form is offered, as before the rename.
- **AC10** — `package.json` has the name `sdlcopilot`.
- **AC11** — A case-insensitive search of the repository for `agentic-sdlc-lab`, `agentic sdlc lab` and `agentic-lab` finds matches only in:
  - the design notes;
  - the upgrade note (including its `DATA_DIR` example);
  - `evals/results/`;
  - this repo's own `docs/agentic/` audit folders.
- **AC12** — The README:
  - contains the sections in the order given in R10;
  - contains no roadmap table, no source layout, and no `npm test`, `npm run e2e` or `npm run check` commands;
  - links to the user-guide index, the developer doc and the design-notes index.
- **AC13** — The README starts with exactly these badges: CI `test` status on `main` (linking to the workflow's runs), Node 24+, platforms (macOS, Linux, Windows alpha), and Claude Agent SDK (linking to its docs). Each badge renders on GitHub when logged out. There is no license, npm-version or coverage badge.
- **AC14** — The README shows four images that resolve to files committed in the repo:
  - the board (above the install section);
  - the new-ticket dialog;
  - a spec or plan awaiting approval;
  - the review/diff view with its ship action.

  Each has non-empty alt text describing it, and each renders when the README is viewed on GitHub.
- **AC15** — Inspecting the four images shows only demo repo names and demo tickets. There is no `/Users/…` or `/home/…` path, no real GitHub username or repo other than the demo ones, and no token or `#token=` link.
- **AC16** — Given a machine without `ANTHROPIC_API_KEY`, without a Claude login and without network access to GitHub, when the documented screenshot command runs, then it finishes successfully and overwrites the four committed images with the current UI. Afterwards the user's `~/.sdlcopilot` (and any `DATA_DIR`) and their repos are unchanged.
- **AC17** — The user-guide index links to a page (or section) for each topic in R16. The configuration page lists every environment variable from today's README table with the same default, except `DATA_DIR`, which shows `~/.sdlcopilot`.
- **AC18** — The checks page lists `VERIFY_ALLOWED_DOMAINS`, says that no hosts means no network, and includes the Gradle host list that step 03 documents today.
- **AC19** — The user guide contains no Kotlin comparisons. Understanding a feature never requires following a link into the design notes; optional "how this was designed" links are allowed.
- **AC20** — Every file that was in `docs/steps/` and `docs/lessons/` still exists under the design-notes section, with unchanged content apart from link fixes. The design-notes index contains the roadmap table (with step 08 marked not done) and the note about the former name.
- **AC21** — A link check over all Markdown files in the repo finds no relative link (including image links) to a missing file.
- **AC22** — The developer doc contains:
  - the layout section;
  - the commands `npm test`, `npm run e2e` (with the Chromium install line) and `npm run check`;
  - the screenshot command.
- **AC23** — The upgrade note covers each point in R19.
- **AC24** — `npm test`, `npm run e2e` and `npm run check` pass.

## Non-goals
- A documentation website (issue item 4), such as GitHub Pages. That is a later ticket. The user guide here is plain Markdown in the repo. Screenshots are required only in the README.
- Adding a license file or license badge.
- Retaking screenshots automatically in CI, or failing CI when they are out of date.
- Renaming the GitHub repository itself. The owner does that in GitHub settings.
- Migrating or moving data from `~/.agentic-sdlc-lab`, or deleting it.
- Renaming the `docs/agentic/` folder convention in target repos.
- Renaming internal code identifiers, file names or code comments that use "lab". Examples: the runner's function and type names, the test helper, the database file name inside the data folder, and git's internal no-hooks folder name.
- Rewriting the content of the existing step write-ups and lessons beyond fixing links broken by the move.
- Changing any behavior other than the names, the header and the default data folder listed above, including the GitHub label names.
- Rewriting committed eval results or past audit trails.

## Open questions
- What is the repository URL after the rename? This spec assumes the GitHub repo will be renamed to `yonatankarp/sdlcopilot`, so the install instructions and the CI badge use `https://github.com/yonatankarp/sdlcopilot`. GitHub redirects the old URL after a rename. If the repo gets a different name, or isn't renamed, the README and badge should use that URL instead.

## Earlier versions

### Version 1: changes requested, 2026-12-12 11:54:25 UTC

Feedback: The README file should include screenshots and badges if any applicable

<details><summary>Spec text</summary>

## Problem
The project started as a learning case study called "Agentic SDLC Lab". It is now a tool its owner actually uses, but its name, README and docs still present it as a course: the README is a build log with a roadmap, and the only docs are step-by-step write-ups of how it was built. Someone who wants to install and use it has no user-facing guide. They also see "lab" branding everywhere, including the commits, pull requests and issue comments it writes to other repos. This ticket renames the product to **SDLCopilot** and reorganizes the docs around using it. The build history is kept as design notes.

## Requirements

### Name
- **R1** — The product's display name is **SDLCopilot**, spelled exactly that way. The lowercase slug is **sdlcopilot**. It is used wherever a machine-friendly form is needed: package name, data folder, git author.
- **R2** — Everything a user sees while running the tool says SDLCopilot instead of "Agentic SDLC Lab", "agentic-sdlc-lab", "agentic-lab" or "the lab". This covers:
  - the browser tab title and the board's header;
  - the startup messages: the first-start token link line, and the normal "running on http://localhost:…" line;
  - error messages shown in the UI that mention the tool, for example the error for a repo outside the allowed folders.
- **R3** — The package is named `sdlcopilot`.
- **R4** — Everything the tool writes to repositories or GitHub uses the new name:
  - Audit-trail commits have the author `sdlcopilot <sdlcopilot@localhost>` and the message `sdlcopilot: <milestone> (<ticket id>)`.
  - Ship commits (local merge) and pull request bodies say they were written or opened by SDLCopilot. Apart from the name, the wording and content stay the same.
  - The comment posted on a GitHub issue when a ticket starts from it says SDLCopilot.
  - The description of the GitHub labels the tool creates says "Set by SDLCopilot". The label names (`agent: needs you`, `agent: stopped`, `agent: pr open`) do not change.
  - The description of the skills plugin built from a repo's skills says SDLCopilot.
  - The comment at the top of the Gradle properties file written for the check sandbox says SDLCopilot.
- **R5** — The API token header is renamed to `X-SDLCopilot-Token`. The page and the server use the new header, and the old `X-Lab-Token` header is no longer accepted. The token still works exactly as before: the same one-time link, the browser keeps it, and requests without a valid token are rejected.
- **R6** — The folder inside each target repo where the audit trail and custom intent forms live stays `docs/agentic/` (including `docs/agentic/templates/`). Repos already have files there, and they must keep working without changes.

### Data folder
- **R7** — When `DATA_DIR` is not set, the default data folder is `~/.sdlcopilot`.
- **R8** — There is no migration. The old `~/.agentic-sdlc-lab` folder is never read, moved, modified or deleted. A fresh `~/.sdlcopilot` starts with no tickets and no GitHub clones, and the first start prints a new token link, as on any first start.
- **R9** — A user who wants to keep their old tickets can set `DATA_DIR=~/.agentic-sdlc-lab`. That folder then works as it did before the rename: same database, worktrees, clones and token. The upgrade note (R16) documents this. Inside the data folder, the file and folder names stay the same, so pointing `DATA_DIR` at the old folder works.

### README (for users)
- **R10** — The README is written for someone who wants to install and use SDLCopilot, not for someone learning how it was built. It contains, in this order:
  1. the name and a short description of what it does: a local kanban board that takes a ticket through intent → spec → plan → build → checks → review → ship with Claude agents, and you approve at the gates;
  2. the requirements: Node 24+, git, the supported OSes with Windows marked as alpha, the platform's sandbox prerequisites, and Claude authentication;
  3. install and first start, including the one-time token link;
  4. a short "your first ticket" walkthrough;
  5. the most common settings, with a link to the full configuration reference;
  6. links to the user guide, the developer docs and the design notes.
- **R11** — The README no longer contains the step roadmap table, the source code layout, or the test, e2e and type-check commands. These move to the design notes (roadmap) and the developer docs (layout and commands).
- **R12** — The README includes the "upgrade from Agentic SDLC Lab" note described in R16, or links to it.

### User guide
- **R13** — There is a user guide: a set of docs written for users, reachable from the README, with an index page that lists its pages. Each page covers what the feature does, when it happens in a ticket's life, what the user sees and does, and the settings that affect it. A page never depends on the design notes to make sense. It covers at least:
  - **Getting started:** install, the per-OS prerequisites for the check sandbox, authentication, first start and the token, and picking a repo.
  - **Configuration:** every environment variable in today's README table, with the same defaults and meanings. The only change is the `DATA_DIR` default, now `~/.sdlcopilot`.
  - **The board:** columns, status pills, the ticket drawer, the new-ticket dialog, and filtering by repository.
  - **Repositories:** local repos under `REPO_ROOTS`, GitHub repos cloned on request, and `TARGET_REPO`.
  - **Intent forms:** the built-in Feature and Bug forms, and how a repo provides its own under `docs/agentic/templates/`.
  - **Starting from a GitHub issue:** what is read, whose comments count, and what the tool posts back (comment and labels).
  - **Spec and plan gates:** what you review and approve, and how to ask for revisions.
  - **Models and effort:** the tiers, the per-phase defaults, overriding them per ticket, and the escalation on the last fix round.
  - **Checks:** the approved check command, the sandbox, network access via `VERIFY_ALLOWED_DOMAINS` (including the Gradle host list now in the step 03 doc), fix rounds, and timeouts.
  - **Review:** the reviewer agent, blocking findings, review rounds, and the rule that a fix run must ask before editing tests.
  - **Shipping:** the diff view, a pull request for GitHub repos, a local merge for other repos, and worktree cleanup after merge or close.
  - **The audit trail:** what is committed under `docs/agentic/` on the ticket's branch, and when.
  - **Repo context:** how the repo's CLAUDE.md (with imports) and skills are used, and what is deliberately not used (the repo's settings, and skills that would grant tools that skip approval).
  - **Debug tab:** tokens, cost, time, the timeline, and tool calls.
  - **Security model:** what the token protects, the permission prompts, worktree isolation, and what the check sandbox can and cannot reach.
  - **Evals:** what `npm run eval` measures, how to run it with models and a budget, and that it makes real API calls.
  - **Troubleshooting:** at least a lost token (what to delete and restart) and missing sandbox prerequisites.
- **R14** — The user guide matches today's behavior. Where the old step docs and the current code disagree, the guide follows the code. It contains no Kotlin comparisons and no "why we built it this way" narrative; that stays in the design notes.

### Developer docs
- **R15** — There is a developer doc, linked from the README, for people who change SDLCopilot. It contains:
  - the source layout section from today's README, updated for the new name;
  - how to run the unit tests, the end-to-end tests (including the one-time Chromium install) and the type-check;
  - the architecture rule that the core never names a feature;
  - a link to the design notes.

### Upgrade note
- **R16** — An "Upgrading from Agentic SDLC Lab" note states:
  - the new default data folder, and that the old one is left untouched;
  - how to keep old tickets with `DATA_DIR`;
  - that the token header changed, which only matters to scripts that call the API;
  - that the audit-commit author and message prefix changed;
  - that `docs/agentic/` in repos is unchanged.

  The old names may appear in this note.

### Design notes (the old docs, kept)
- **R17** — The existing step write-ups (`docs/steps/*`) and lessons (`docs/lessons/*`) are kept, with their content unchanged, in one section labelled as design notes: how SDLCopilot was built, step by step. The section has an index page that:
  - contains the roadmap table from today's README, including the unfinished step 08;
  - lists the lessons;
  - says that the project was previously called "Agentic SDLC Lab", so the old name in these documents is expected.
- **R18** — After the move, every link works: links between design-note pages, links from the design notes to code or other docs, and links from the README, user guide and developer docs to the design notes. No link points at a path that no longer exists.

### Scope of the rename
- **R19** — The old names ("Agentic SDLC Lab", "agentic-sdlc-lab", "agentic-lab") can appear only in:
  - the design notes;
  - the upgrade note;
  - committed eval results;
  - this repo's own `docs/agentic/` audit trail from past tickets.

  They appear nowhere else in the repository. Internal code identifiers and code comments that use the word "lab" (for example function, type or test-helper names) are outside this rule (see Non-goals).
- **R20** — The existing unit and end-to-end tests pass after the change. Tests that assert on the old author, message prefix, header or name are updated to the new values. Apart from the renames listed above, behavior does not change.

## Acceptance criteria
- **AC1** — Given a fresh start with `DATA_DIR` unset, when the server starts, then it creates `~/.sdlcopilot` and prints a first-start line naming SDLCopilot with a `http://localhost:3457/#token=…` link. `~/.agentic-sdlc-lab` is not created, read or changed, whether it exists or not.
- **AC2** — Given a second start of the same data folder, then the startup line reads "SDLCopilot on http://localhost:3457 …" and still includes the lost-token hint.
- **AC3** — Given `DATA_DIR=~/.agentic-sdlc-lab` and an existing database there, when the server starts, then the existing tickets appear on the board and the existing browser token still works.
- **AC4** — When the board is opened, then the browser tab title is "SDLCopilot" and the header shows "SDLCopilot".
- **AC5** — Given a valid token:
  - a request to `/api/tickets` with header `X-SDLCopilot-Token: <token>` succeeds;
  - the same request with `X-Lab-Token: <token>` is rejected as unauthorized;
  - a request with no token is rejected.
- **AC6** — When a ticket records an audit milestone, then the commit on its branch has the author `sdlcopilot <sdlcopilot@localhost>`, the subject `sdlcopilot: <milestone> (<ticket id>)`, and changes only files under `docs/agentic/<ticket folder>/`.
- **AC7** — When a ticket is shipped:
  - for a local repo, the merge commit body says it was written by agents in SDLCopilot;
  - for a GitHub repo, the PR body says it was opened by SDLCopilot.

  In both cases, the text still points to the `docs/agentic/…/` folder.
- **AC8** — Given a ticket started from a GitHub issue:
  - the comment posted on the issue names SDLCopilot;
  - a label the tool creates has the description "Set by SDLCopilot";
  - the label names are unchanged.
- **AC9** — Given a repo with a custom form at `docs/agentic/templates/feature.yml`, when that repo is picked in the new-ticket dialog, then its form is offered, as it was before the rename.
- **AC10** — `package.json` has the name `sdlcopilot`.
- **AC11** — A case-insensitive search of the repository for `agentic-sdlc-lab`, `agentic sdlc lab` and `agentic-lab` finds matches only in:
  - the design notes;
  - the upgrade note;
  - `evals/results/`;
  - this repo's own `docs/agentic/` audit folders;
  - (for the data-folder path) the `DATA_DIR` example in the upgrade note.
- **AC12** — The README contains these sections in the order given in R10. It contains no roadmap table, no source layout, and no `npm test`, `npm run e2e` or `npm run check` commands. It links to the user guide index, the developer doc and the design notes index.
- **AC13** — The user guide index links to a page (or section) for each topic in R13. The configuration page lists every environment variable from today's README table with the same default, except `DATA_DIR`, which shows `~/.sdlcopilot`.
- **AC14** — The checks page lists `VERIFY_ALLOWED_DOMAINS`, explains that no hosts means no network, and includes the Gradle host list that step 03 documents today.
- **AC15** — The user guide contains no Kotlin comparisons and no links that a reader has to follow into the design notes to understand a feature. Optional "how this was designed" links are allowed.
- **AC16** — Every file that was in `docs/steps/` and `docs/lessons/` still exists, with the same content apart from link fixes, under the design notes section. The design notes index contains the roadmap table, including step 08 marked not done, and the note about the former name.
- **AC17** — A link check over all Markdown files in the repo finds no relative link to a missing file.
- **AC18** — The developer doc contains the layout section and the `npm test`, `npm run e2e` (with the Chromium install line) and `npm run check` commands.
- **AC19** — The upgrade note covers each point in R16.
- **AC20** — `npm test`, `npm run e2e` and `npm run check` pass.

## Non-goals
- A documentation website (issue item 4), such as GitHub Pages with screenshots and images. This is a later ticket. The user guide here is plain Markdown in the repo, with no screenshots required.
- Renaming the GitHub repository itself. The owner does that in GitHub settings.
- Migrating or moving data from `~/.agentic-sdlc-lab`, or deleting it.
- Renaming the `docs/agentic/` folder convention in target repos.
- Renaming internal code identifiers, file names or code comments that use "lab", such as the runner's function and type names, the test helper, the database file name inside the data folder, and git's internal no-hooks folder name.
- Rewriting or editing the content of the existing step write-ups and lessons, beyond fixing links broken by the move.
- Changing any behavior other than the names, header and default data folder listed above, including the GitHub label names.
- Rewriting committed eval results or past audit trails.

## Open questions
- What URL should the README use for cloning? This spec assumes the GitHub repo will be renamed to `yonatankarp/sdlcopilot`, so the install instructions use `https://github.com/yonatankarp/sdlcopilot`. GitHub redirects the old URL after a rename. If the repo gets a different name, or isn't renamed, the README should use that URL instead.

</details>

