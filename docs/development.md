# Developing SDLCopilot

## Layout

```
src/server.ts       the composition root: settings, and the list of features in the order they run
src/core/           runs tickets and knows no feature: runner (queue, SDK session, cost, requests, cancel), the
                    feature contract, the core's statuses, store, models, permissions, web routes
src/features/       one folder per feature, each with its phases, statuses, routes, columns and hooks:
                    context (the repo's CLAUDE.md and skills), gates (spec, plan), checks (sandbox), review,
                    artifacts (audit trail), ship, debug, tickets (create, repos, intent forms), issues
src/app.ts          the composition root (every feature, the routes); src/server.ts starts it with the real agent
                    (the core names no feature; a feature names only the core and itself: test/core/architecture.test.ts)
public/js/, css/    the board UI, split the same way into core/ and features/ (ES modules, no framework, no build;
                    marked and DOMPurify served from node_modules)
test/               core/ and features/ again; test/lab.ts builds a lab with fakes for them;
                    e2e/: the real server (src/app.ts, fake agent and gh) driven in Chromium by Playwright
evals/              npm run eval: tasks/<name>/ (repo/, hidden/ tests, task.json), the runner, results/
templates/intent/   the built-in intent forms (Feature, Bug)
```

## Architecture rule

The core never names a feature: phases, statuses, permission rules, columns and hooks come from `src/features/*`. A feature names only the core and itself. `test/core/architecture.test.ts` enforces it.

## Commands

```bash
npm test       # unit tests (fake agent, no tokens spent)
npx playwright install chromium   # once
npm run e2e    # end-to-end in Chromium: the page's flows with a fake agent,
               # and one ticket on the real Agent SDK, tools and check sandbox with only the model faked
npm run check  # type-check
```

## Screenshots

The README's four screenshots are in `docs/images/`. Retake them with:

```bash
npm run screenshots
```

It starts the e2e server with its fake agent and a demo repo in a temp data folder: no API calls, no GitHub, nothing of yours is read or changed. It overwrites `docs/images/*.png`. Rerun it, and commit the images, whenever the board, the new-ticket dialog, the drawer or the diff view changes.

## Design notes

How SDLCopilot was built, step by step: [design notes](design-notes/README.md).
