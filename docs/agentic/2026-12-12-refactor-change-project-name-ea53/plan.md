# Plan: [Refactor] Change project name

| | |
|---|---|
| Ticket | `t-mxkcanly-ea53` |
| State | approved |
| Checks | `npm run check && npm test` |
| Versions | 1 |

## Plan

## Goal
Rename the product to **SDLCopilot** (slug `sdlcopilot`) in everything users see and everything the tool writes, change the token header and the default data folder, and restructure the docs:
- a user-facing README with badges and four screenshots generated from demo data;
- a user guide;
- a developer doc;
- an upgrade note;
- the old step docs kept as design notes.

A new docs test keeps all of this true over time.

## Changes

### 1. Product constants
**New file `src/core/product.ts`:**
```ts
/** The product's name as people read it, and its machine form (package, data folder, git author). */
export const PRODUCT_NAME = "SDLCopilot";
export const PRODUCT_SLUG = "sdlcopilot";
```
It lives in core, and any feature may import it. The architecture test allows feature → core imports.

### 2. Source renames
These are string changes only. Import `PRODUCT_NAME`/`PRODUCT_SLUG` where noted.
- **`src/app.ts`**
  - Add `export function defaultDataDir(home: string = os.homedir()): string { return path.join(home, \`.${PRODUCT_SLUG}\`); }`.
  - Line 58 becomes `const dataDir = env.DATA_DIR ?? defaultDataDir();`.
  - Line 136 becomes `` `${PRODUCT_NAME}: open this link once, your browser keeps the token:` ``.
  - Line 144 becomes `` `${PRODUCT_NAME} on http://localhost:${PORT} (lost the token? delete ${tokenFile} and restart)` ``.
  - Leave `lab.db`, `token-hash`, `worktrees`, `repos` and `context` unchanged (R9).
- **`src/core/git.ts`** lines 10–11 become `` `user.name=${PRODUCT_SLUG}` `` and `` `user.email=${PRODUCT_SLUG}@localhost` ``. Leave `lab-no-hooks` unchanged.
- **`src/core/web/guard.ts`** line 41 becomes `headers["x-sdlcopilot-token"]`. There is no fallback to `x-lab-token`.
- **`src/features/artifacts/artifacts.ts`** line 79: the commit message becomes `` `${PRODUCT_SLUG}: ${milestone} (${t.id})` ``.
- **`src/features/ship/ship.ts`**
  - Line 63: "Written by agents in agentic-sdlc-lab" becomes `Written by agents in ${PRODUCT_NAME}`.
  - Line 71: "Opened by agentic-sdlc-lab" becomes `Opened by ${PRODUCT_NAME}`.
  - Keep the rest of the text unchanged.
- **`src/features/issues/index.ts`**
  - Line 71: the label description becomes `` `Set by ${PRODUCT_NAME}` ``.
  - Line 131: "in agentic-sdlc-lab" becomes `in ${PRODUCT_NAME}`.
  - Label names are unchanged.
- **`src/features/context/skills.ts`** line 59: the description becomes `` `The ticket's repository's skills, copied by ${PRODUCT_NAME}` ``.
- **`src/features/checks/sandbox.ts`** line 301: "Written by the lab at startup" becomes `Written by ${PRODUCT_NAME} at startup`.
- **`src/features/tickets/repos.ts`** line 80: "the folders the lab may use" becomes `the folders ${PRODUCT_NAME} may use`.
- **`public/index.html`**: `<title>SDLCopilot</title>` and `<h1>SDLCopilot</h1>`.
- **`public/js/core/dom.js`** line 28: the header key becomes `"X-SDLCopilot-Token"`. The localStorage key `token` is unchanged.
- **`package.json`**
  - `"name": "sdlcopilot"`.
  - `"description": "A local kanban board that takes a ticket from intent to pull request with Claude agents, with your approval at each gate"`.
  - Add the script `"screenshots": "playwright test -c playwright.screenshots.config.ts"`.
- **`package-lock.json`**: set the top-level `"name"` and `packages[""].name` to `sdlcopilot`. Edit these by hand; do not run `npm install`.
- **`playwright.config.ts`**: `dirOf` becomes `` path.join(os.tmpdir(), `sdlcopilot-e2e-${name}`) ``.
- **`test/e2e/lab.spec.ts`** line 8 and **`test/e2e/real-sdk.spec.ts`** line 9: the dirs become `"sdlcopilot-e2e-lab"` and `"sdlcopilot-e2e-real-sdk"`.

### 3. Update existing tests
- **`test/core/guard.test.ts`**
  - Replace `"x-lab-token"` with `"x-sdlcopilot-token"` in the existing asserts.
  - Add `assert.ok(!ok({ "x-lab-token": token }, "/api/tickets"), "the old header is not accepted");`.
  - Rename the tmp prefix to `"sdlcopilot-token-"`.
- **`test/features/artifacts/artifacts.test.ts`**
  - Line 72 expects `"sdlcopilot <sdlcopilot@localhost>|sdlcopilot: done (t-mxir07j1-650a)"`.
  - Line 99 expects `"sdlcopilot|sdlcopilot: done (…)\nagent|tidy docs\nsdlcopilot|sdlcopilot: plan approved (…)"`, with the same ids as today.
- **`test/features/ship/ship.test.ts`**
  - Line 215: the regex becomes `/^Closes octo\/repo#12\n\n---\nOpened by SDLCopilot/`.
  - In the existing local-merge test (the one that asserts the merge commit), add `assert.match(git(repo, "log", "-1", "--format=%B"), /Written by agents in SDLCopilot \(ticket /)`. Use whichever repo/git helper that test already uses.
- **`test/features/issues/issues.test.ts`**: in the existing test that checks the start comment and the `label create` call, add:
  - an assert that the `issue comment` body contains `"in SDLCopilot (ticket"`;
  - an assert that the `label create` args contain `"Set by SDLCopilot"`.
- **`test/e2e/lab.spec.ts`**: add `test("the page is titled SDLCopilot", …)`. It does `page.goto("/#token=…")` the same way `openDialog` does, then checks `await expect(page).toHaveTitle("SDLCopilot")` and `await expect(page.getByRole("heading", { level: 1 })).toHaveText("SDLCopilot")`.

### 4. New test `test/core/app.test.ts`
This covers the startup messages and the data folder. Two tests:
- **`defaultDataDir is ~/.sdlcopilot`**
  - `assert.equal(defaultDataDir("/h"), path.join("/h", ".sdlcopilot"))`.
  - `assert.equal(defaultDataDir(), path.join(os.homedir(), ".sdlcopilot"))`.
- **`first start prints the token link, a restart names SDLCopilot and keeps the token`**
  - Setup:
    - `dir = fs.mkdtempSync(path.join(os.tmpdir(), "sdlcopilot-app-"))`;
    - `env = { DATA_DIR: path.join(dir, "data"), REPO_ROOTS: path.join(dir, "repos"), PORT: "0", PR_POLL_MIN: "60" }`;
    - `fs.mkdirSync(env.REPO_ROOTS)`.
  - Replace `console.log` with a collector, and restore it in `finally`.
  - Call `startServer({ env, query: (() => (async function* () {})()) as QueryFn, gh: async () => "", runCheck: async () => ({ exitCode: 0, output: "", timedOut: false, durationMs: 0 }) })`.
  - Assert:
    - the returned `token` is a string;
    - a logged line equals `"SDLCopilot: open this link once, your browser keeps the token:"`;
    - a line contains `#token=${token}`.
  - Then `server.close()` and `server.closeAllConnections()`.
  - Start again with the same env. Assert:
    - `token` is `undefined`;
    - a line starts with `"SDLCopilot on http://localhost:"` and contains `"lost the token?"`;
    - no logged line contains `"lab"` case-insensitively, except `"lab.db"`. The simplest form: no line matches `/agentic|SDLC lab/i`.
  - Close the server again.

### 5. Move the old docs (`git mv`, content unchanged)
- `docs/steps/*.md` move to `docs/design-notes/steps/*.md`.
- `docs/lessons/03-agent-loop.md` moves to `docs/design-notes/lessons/03-agent-loop.md`.
- Fix only the relative links broken by the extra folder level. Every `../../X` that pointed at the repo root (src/, test/, README.md, public/, evals/, templates/) becomes `../../../X`. Links between steps (`03-verify.md`) and `../lessons/…` / `../steps/…` still work. The docs test (step 10) lists any link still broken; fix exactly those.

### 6. New `docs/design-notes/README.md`
- Title: "Design notes: how SDLCopilot was built".
- A paragraph: "SDLCopilot was previously called **Agentic SDLC Lab** and was built one step at a time as a learning reference; these write-ups keep that history, so the old name appears in them."
- The roadmap table, copied verbatim from today's README lines 13–34, with links rewritten to `steps/…`. Keep step 08 with an empty status. Keep the playbook paragraph (line 36).
- A "Lessons" list with `[Lesson 3: how the runner drives the agent](lessons/03-agent-loop.md)`, using the same description as today's README.

### 7. New `docs/guide/` (user guide, plain Markdown, no Kotlin, no build-history story)
Write every page from the current code and today's README. Where a step doc disagrees with the code, follow the code. Each page has these sections:
- "What it does";
- "When it happens";
- "What you see and do";
- "Settings", which lists the env vars that apply or says "None".

A page may end with an optional "How this was designed: [step NN](../design-notes/steps/…)" line.

Files and their contents:
- **`README.md`**: the index, a bulleted list linking each page below, in this order.
- **`getting-started.md`**:
  - requirements: Node 24+ and git;
  - the macOS/Linux/Windows sandbox prerequisites, copied from today's README line 40;
  - auth: the `claude` login or `ANTHROPIC_API_KEY`;
  - `git clone https://github.com/yonatankarp/sdlcopilot.git && cd sdlcopilot && npm install && npm start`;
  - the token link;
  - `OPEN_BROWSER=1`;
  - picking a repo.
- **`configuration.md`**: the full env var table from today's README lines 50–66, with every row kept. `DATA_DIR` defaults to `~/.sdlcopilot`.
- **`board.md`**: columns, status pills and progress, the drawer (Conversation, Changes and Debug tabs, the pinned decision), the New ticket dialog, and the repository filter.
- **`repositories.md`**: `REPO_ROOTS` (3 levels down), adding a GitHub repo (cloned into the data folder, fetched before each ticket), `TARGET_REPO`, and a branch plus worktree per ticket, with your checkout never touched.
- **`intent-forms.md`**: the built-in Feature and Bug forms (GitHub issue-form YAML), the Blank option, and a repo's own forms in `docs/agentic/templates/*.yml`, which replace or add to the built-ins.
- **`github-issues.md`**: picking an open issue; the body and the comments by OWNER/MEMBER/COLLABORATOR are read via `gh`; the start comment; the labels `agent: needs you` / `agent: stopped` / `agent: pr open`; the PR closes the issue.
- **`gates.md`**: spec (what and why, acceptance criteria) then plan (how, plus the check command); Approve, or Request changes with feedback; skipping the spec.
- **`models.md`**: the strong/balanced/fast tiers, the `MODEL_*` settings, `TIER_*` per phase with effort levels, per-ticket overrides in the form, the build running in a fresh session, and the last fix round on the plan's model.
- **`checks.md`**:
  - the approved check command runs in Anthropic's sandbox after each build;
  - `VERIFY_ALLOWED_DOMAINS` (none means no network), including the Gradle host list copied from `design-notes/steps/03-verify.md`;
  - `MAX_FIX_ROUNDS`, `CHECK_TIMEOUT_MIN`.
- **`review.md`**: a fresh-context reviewer, `review.md`, blocking findings sent back to the build, `MAX_REVIEW_ROUNDS`, and fix runs that change a file matching `TEST_PATTERNS` ask you first.
- **`shipping.md`**: the Changes diff, an automatic PR for GitHub repos, the Merge button for other repos, `PR_POLL_MIN`, and worktree removal after merge or close.
- **`audit-trail.md`**: `docs/agentic/<date>-<slug>-<id>/` holds intent, spec, plan, checks, review and approvals; it is committed by the server as `sdlcopilot` at each milestone; agents must ask before writing there.
- **`repo-context.md`**: CLAUDE.md with its @imports and the repo's skills, read at the ticket's start commit; the repo's settings are not used; skills can't grant tools that skip approval.
- **`debug.md`**: tokens, cost and time per run, the status timeline, tool calls with results and how each was allowed, commands and skills.
- **`security.md`**:
  - the token (printed once, only its hash stored, the `X-SDLCopilot-Token` header, localhost only);
  - permission prompts;
  - worktree isolation;
  - the sandbox can't read your home or the data folder, and has no network unless allowed;
  - the `MAX_TURNS` and `MAX_BUDGET_USD` caps.
- **`evals.md`**: `npm run eval -- --models fast/low,balanced/medium --budget 1`; hidden tests, pass rate, cost, turns and time; real API calls; results in `evals/results/`.
- **`troubleshooting.md`**: a lost token (delete `<DATA_DIR>/token-hash` and restart), missing sandbox prerequisites (the server says what is missing and doesn't start), and the Ubuntu apparmor sysctl.
- **`upgrading.md`**, titled "Upgrading from Agentic SDLC Lab". It contains every point of R19:
  - the default data folder is now `~/.sdlcopilot`; `~/.agentic-sdlc-lab` is never read, moved or deleted;
  - to keep old tickets, run `DATA_DIR=~/.agentic-sdlc-lab npm start`;
  - API scripts must send `X-SDLCopilot-Token` instead of `X-Lab-Token`;
  - audit commits are now authored `sdlcopilot <sdlcopilot@localhost>` with the prefix `sdlcopilot:`;
  - `docs/agentic/` in your repos is unchanged.

### 8. New `docs/development.md`
- The "Layout" block from today's README lines 75–92, with `test/lab.ts` kept as is.
- The commands `npm test`, `npm run e2e` (with `npx playwright install chromium` once), and `npm run check`.
- A "Screenshots" section:
  - run `npm run screenshots` (fake agent, demo repo, no API or GitHub, a temp data folder);
  - it overwrites `docs/images/*.png`;
  - rerun it when the board, dialog, drawer or diff view changes.
- The architecture rule: the core never names a feature; enforced by `test/core/architecture.test.ts`.
- A link to `design-notes/README.md`.

### 9. Screenshots
- **New `playwright.screenshots.config.ts`**:
  - `testDir: "test/e2e"`, `testMatch: "screenshots.spec.ts"`, `workers: 1`;
  - `use: { baseURL: "http://localhost:3497", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "light" }`;
  - one `webServer`: `command: "node test/e2e/serve.ts"`, `url: "http://localhost:3497/"`, `env: { E2E_DIR: path.join(os.tmpdir(), "sdlcopilot-screenshots"), E2E_PORT: "3497" }`, `reuseExistingServer: false`.

  `npm run e2e` doesn't pick up this spec, because both projects in `playwright.config.ts` have their own `testMatch`.
- **New `test/e2e/screenshots.spec.ts`**: one test, `"README screenshots"`, with `test.setTimeout(120_000)`.
  - `const dir = path.join(os.tmpdir(), "sdlcopilot-screenshots")` and `const out = (n: string) => path.join(process.cwd(), "docs/images", n)`.
  - Add an `openDialog(page)` helper, copied from `lab.spec.ts` but using this `dir`.
  - Add a `noPrivate(page)` helper. It asserts that `page.locator("body")` does not contain `os.homedir()` and does not contain `"#token="`.
  - Steps:
    1. Ticket "Fix add() subtracting": Blank form, Intent "add(2, 3) returns -1; it should return 5.", Create. Then click "Approve and plan" and "Approve and build", and wait until the card contains "PR open" (timeout 20 s).
    2. Ticket "Add a sub() helper": Blank, Intent "Export sub(a, b) next to add(). [asks]", Create. Click "Approve and plan", then "Approve and build". Wait for the card to show "Needs you" (or the `Approve` button for its request). Leave it waiting.
    3. Ticket "Validate add() arguments": Blank, Intent "Throw a TypeError when an argument is not a number.", Create. Wait for the "Approve and plan" button and leave it at spec review.
    4. Press `Escape` to close the drawer and wait for the drawer to be hidden. Call `noPrivate`, then `page.screenshot({ path: out("board.png") })`.
    5. Open the dialog with `openDialog`, click "Feature", fill Title with "Paginate the users endpoint". `noPrivate`, then `page.getByRole("dialog", { name: "New ticket" }).screenshot({ path: out("new-ticket.png") })`. Press `Escape`.
    6. Click the card "Validate add() arguments" and wait for "Approve and plan" to be visible. `noPrivate`, then `page.screenshot({ path: out("approval.png") })`.
    7. Click the card "Fix add() subtracting", click the text "Changes", and wait for `#d-diff pre` to contain `a + b`. `noPrivate`, then `page.screenshot({ path: out("review-ship.png") })`.
- **New `docs/images/`**: `board.png`, `new-ticket.png`, `approval.png` and `review-ship.png`. The builder generates them by running `npm run screenshots` (Chromium must be installed) and commits them.

### 10. New `README.md` (replace the whole file)
Use exactly these headings, in this order:
1. `# SDLCopilot`
   - Badges on one line:
     - `[![test](https://github.com/yonatankarp/sdlcopilot/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/yonatankarp/sdlcopilot/actions/workflows/test.yml)`
     - `![Node 24+](https://img.shields.io/badge/node-24%2B-339933?logo=node.js&logoColor=white)`
     - `![macOS | Linux | Windows (alpha)](https://img.shields.io/badge/platforms-macOS%20%7C%20Linux%20%7C%20Windows%20%28alpha%29-lightgrey)`
     - `[![Built with the Claude Agent SDK](https://img.shields.io/badge/built%20with-Claude%20Agent%20SDK-D97757)](https://code.claude.com/docs/en/agent-sdk/overview)`
   - A 2–3 sentence description: a local kanban board where Claude agents take each ticket through intent → spec → plan → build → checks → review → ship, and you approve at the gates.
   - `![The board: tickets in Needs you, Running and Done columns with status pills](docs/images/board.png)`
2. `## Requirements`: Node 24+, git, the OSes, the sandbox prerequisites per OS (the README line 40 content), and auth.
3. `## Install and first start`: clone, `npm install`, `npm start`, the token link printed once, `REPO_ROOTS`.
4. `## Your first ticket`, with numbered steps and the three images:
   - New ticket, with `![The new-ticket dialog: repository, intent form and models per phase](docs/images/new-ticket.png)`;
   - approve the spec and then the plan, with `![A spec waiting for approval in the ticket drawer](docs/images/approval.png)`;
   - build and checks run, review, then ship, with `![A reviewed ticket's changes, with its pull request](docs/images/review-ship.png)`.
5. `## Common settings`: a short table of `REPO_ROOTS`, `DATA_DIR` (`~/.sdlcopilot`), `PORT`, `MAX_BUDGET_USD` and `VERIFY_ALLOWED_DOMAINS`, plus a link to `docs/guide/configuration.md`.
6. `## Documentation`: links to `docs/guide/README.md` (user guide), `docs/guide/upgrading.md` (Upgrading from Agentic SDLC Lab), `docs/development.md` (developer docs) and `docs/design-notes/README.md` (design notes).

The README has no roadmap, no layout, and no `npm test`, `npm run e2e` or `npm run check`. The link text "Upgrading from Agentic SDLC Lab" is the only old name in it. The docs test (step 11) allows exactly that phrase in README.md.

### 11. New `test/docs/docs.test.ts` (runs in `npm test`)
Helpers:
- `const root = process.cwd()`.
- `files()` returns `git ls-files --cached --others --exclude-standard` (via execFileSync), split on lines, minus deleted paths (keep those where `fs.existsSync`).
- `md()` returns the files ending in `.md`.
- `read(f)`.

Build the old names so this file doesn't match itself: `const OLD = [["agentic","sdlc","lab"].join("-"), ["agentic","sdlc","lab"].join(" "), ["agentic","lab"].join("-")]`.

Tests:
- **`relative links in Markdown point at existing files`**:
  - For every md file, scan `/\]\(([^)\s]+)\)/g`.
  - Skip targets starting with `http`, `mailto:` or `#`.
  - Strip `#…`, resolve against the file's directory, and assert that it exists.
  - Collect all failures and assert that the list is empty, so the message lists them all. (AC21)
- **`the old name appears only in the design notes, the upgrade note, eval results and audit trails`**:
  - For every text file (skip `.png`, and skip `package-lock.json`, which is checked separately), lowercased, check whether it contains any `OLD` entry.
  - Allowed paths: those starting with `docs/design-notes/`, `docs/agentic/` or `evals/results/`, and `docs/guide/upgrading.md`.
  - `README.md` is allowed only if, after removing the phrase "Upgrading from Agentic SDLC Lab", it no longer matches.
  - Assert the violator list is empty.
  - Also assert that `package-lock.json`'s `name` and `packages[""].name` are `sdlcopilot`. (AC11, AC10)
- **`package.json is named sdlcopilot`**. (AC10)
- **`README: sections in order, badges, screenshots, no developer content`**:
  - The `^## ` headings equal `["Requirements","Install and first start","Your first ticket","Common settings","Documentation"]`, and the first line is `# SDLCopilot`.
  - The README contains each of the four badge image URLs above and no `license`/`coverage`/`npm/v` badge (`/img\.shields\.io\/(npm|github\/license|codecov|coveralls)/` absent).
  - Each of `docs/images/board.png`, `new-ticket.png`, `approval.png` and `review-ship.png` is referenced as `![<non-empty alt>](docs/images/<name>)`, and the file exists with size > 0.
  - `board.png` appears before `## Install and first start`.
  - The README does not contain `npm test`, `npm run e2e`, `npm run check`, `| Step |` or `src/core/`.
  - It links `docs/guide/README.md`, `docs/development.md` and `docs/design-notes/README.md`. (AC12–AC14)
- **`the user guide covers every topic`**:
  - `docs/guide/README.md` links each of the 18 page files listed in step 7.
  - `configuration.md` mentions every env var name parsed from the table in this test's own constant list: `REPO_ROOTS, TARGET_REPO, DATA_DIR, PORT, OPEN_BROWSER, MAX_TURNS, MAX_BUDGET_USD, VERIFY_ALLOWED_DOMAINS, CHECK_TIMEOUT_MIN, MAX_FIX_ROUNDS, TIER_SPEC, TIER_PLAN, TIER_BUILD, TIER_REVIEW, PR_POLL_MIN, MAX_REVIEW_ROUNDS, TEST_PATTERNS, MODEL_STRONG, MODEL_BALANCED, MODEL_FAST`, and contains `~/.sdlcopilot`.
  - `checks.md` contains `VERIFY_ALLOWED_DOMAINS` and `repo.maven.apache.org`.
  - No guide file matches `/kotlin/i`. (AC17–AC19)
- **`the upgrade note covers the rename`**: `upgrading.md` contains `~/.sdlcopilot`, `DATA_DIR=~/.agentic-sdlc-lab` (built from parts), `X-SDLCopilot-Token`, `sdlcopilot <sdlcopilot@localhost>` and `docs/agentic/`. (AC23)
- **`design notes keep every step and lesson`**:
  - A constant list of the 20 step file names from today's `docs/steps/`, plus `lessons/03-agent-loop.md`, all exist under `docs/design-notes/`.
  - `docs/steps` and `docs/lessons` no longer exist.
  - The index contains `| Step |`, a row starting `| 08 |`, and the former name. (AC20)
- **`developer doc has layout, commands and screenshots`**: `docs/development.md` contains `src/core/`, `npm test`, `npm run e2e`, `npx playwright install chromium`, `npm run check` and `npm run screenshots`. (AC22)

## Verification
- `npm run check && npm test` is the checkCommand. It covers type-checking, all unit tests, and the new `test/core/app.test.ts` and `test/docs/docs.test.ts`.
- Run locally by the builder, since they need Chromium:
  - `npm run e2e`, which covers the existing flows plus the title test;
  - `npm run screenshots`, which produces the images. Open the four PNGs and confirm they show the intended views.

| AC | Proof |
|---|---|
| AC1, AC2 | `app.test.ts` (both tests). Old folder untouched: `defaultDataDir` never references it, and the docs test bans the old name in `src/`. |
| AC3 | `app.test.ts` restart test (same `DATA_DIR`: no new token, same db), plus R9 unchanged file names. |
| AC4 | `lab.spec.ts` "the page is titled SDLCopilot" |
| AC5 | `guard.test.ts` (new header ok, old header rejected, empty or none rejected) |
| AC6 | `artifacts.test.ts` updated author and subject; the existing assert that only `docs/agentic/…` changed |
| AC7 | `ship.test.ts`: PR body regex and the new local-merge body assert |
| AC8 | `issues.test.ts` new comment and label-description asserts; label names unchanged in the existing asserts |
| AC9 | Existing `intent.test.ts` and e2e form tests (`docs/agentic/templates` unchanged) |
| AC10, AC11 | `docs.test.ts` package and old-name tests |
| AC12–AC14 | `docs.test.ts` README test. Rendering logged-out on GitHub: reviewer opens the PR's README view. |
| AC15 | `noPrivate()` asserts in `screenshots.spec.ts`; reviewer looks at the four PNGs |
| AC16 | `npm run screenshots` uses serve.ts (fake agent and gh, `GH_TOKEN` poisoned, tmp `DATA_DIR`/`REPO_ROOTS`, no API key needed) |
| AC17–AC19 | `docs.test.ts` guide test |
| AC20 | `docs.test.ts` design-notes test; `git diff -M --stat` shows the moves as renames with only link edits |
| AC21 | `docs.test.ts` link test |
| AC22 | `docs.test.ts` developer-doc test |
| AC23 | `docs.test.ts` upgrade-note test |
| AC24 | checkCommand plus the local `npm run e2e` |

## Risks and open questions
- **Screenshots need Chromium and must be generated by the builder** (`npm run screenshots`). The check sandbox can't run Playwright, so the checkCommand only verifies that the PNGs exist and are referenced. If the builder can't run Chromium, the images must be produced locally before merge.
- **Fake-agent selectors in `screenshots.spec.ts`** (the "Needs you" wait for the `[asks]` ticket) follow `lab.spec.ts`. If a label differs, the builder should match `lab.spec.ts`'s current text and keep the shot list unchanged.
- **Temp paths.** On macOS, `os.tmpdir()` is under `/var/folders`, so demo paths in the drawer don't contain `/Users/…`. If `TMPDIR` points inside the home folder, `noPrivate` fails rather than leaking the path.
- **Repo URL.** The CI badge and the clone URL assume the GitHub repo is renamed to `yonatankarp/sdlcopilot`; this is the spec's open question. Until it is renamed, GitHub redirects the old URL for clones, but the Actions badge URL may not render.
- **The README mentions the old name once**, in the "Upgrading from Agentic SDLC Lab" link text (R12 asks for it). AC11's manual grep will show that one match; the docs test allows exactly that phrase.
- **`package-lock.json` is hand-edited** for the two `name` fields only.
- **`test/lab.ts`, `createLab` and the like keep the word "lab"** (a non-goal), as do comments such as "The lab claims…" in the workflow.
