# Step 06c: feature slices

Nothing new to see. The lab behaves exactly as before. What changed is where the code lives.

**The problem.** Before this step, nearly every step changed the same five files: `public/app.js`, `public/index.html`, `src/agent.ts`, `src/server.ts` and `src/store.ts`. Those files were sorted by *layer* (all routes in one, all UI in one), so every feature had a piece in each of them. A file that changes for every reason has no single responsibility: that's the SRP smell.

**The fix: sort by feature.** Each feature now owns a file per layer, and the files that remain shared only wire features together.

| Layer | Before | After |
|---|---|---|
| Statuses | lists in the store, runner, server and UI | `src/statuses.ts`: one table (column, follow-up allowed, cancellable, shippable, recorded, what a restart turns it into); the UI reads it from `GET /api/statuses` |
| HTTP | one `route()` function in `server.ts` with every endpoint | `src/http.ts` (router, `reply`, `found`, `or`, `readJson`) and `src/routes/*.ts`, one per feature; `server.ts` is the composition root |
| Runner | `agent.ts` ran the SDK session *and* decided what came next | `agent.ts` keeps the session, permissions, cost and items; `src/flow/` holds what happens around a run: `verify.ts` (checks loop), `review.ts` (review loop), `gates.ts` (spec and plan approval), `recorder.ts` (the Debug tab's record) |
| UI | `public/app.js`, 590 lines, CSS inside `index.html` | `public/js/*.js` ES modules and `public/css/*.css`, one per feature |

## The pieces, in Kotlin terms

**A feature is a value.** `src/http.ts`:

```ts
interface Route { method: string; path: string | RegExp; handle: (ctx: Ctx) => unknown }
interface Feature { routes: Route[]; detail?: (ticket: Ticket) => Record<string, unknown> }
```

Each `src/routes/x.ts` exports a function that takes its dependencies and returns a `Feature`. It's what you'd write in Ktor as `fun Route.shipping(store: Store, shipper: Shipper) { get("/diff") { … } }`, except the routes are plain data that `router()` matches in order. A handler *returns* its answer (`200` JSON); `reply(201, body)` picks another status; throwing `HttpError(409, "…")` is the error path. `found(x, "No such ticket")` is Kotlin's `x ?: throw NotFound(…)`. `or(400, fn)` turns any error `fn` throws into a 400, like wrapping in `runCatching { }.getOrElse { throw BadRequest(it.message) }`.

**Features add to a ticket's detail.** `GET /api/tickets/:id` belongs to the tickets feature, but ship adds `github` and debug adds `timeline`. Instead of the tickets route knowing them, it takes a list of `detail` functions and merges what they return. That's dependency inversion: the tickets feature depends on "something that adds fields", not on ship or debug.

**The runner lends a `Core`.** `src/flow/*` get a small interface (`store`, `addItem`, `setStatus`, `record`, `enqueue`) instead of reaching into the runner. In Kotlin you'd pass an interface the runner implements; here it's an object literal that satisfies the `Core` interface (TypeScript types are structural, so no `implements` is needed). `createRunner(deps)` has the same API as before, and the agent tests didn't change.

**UI modules share one state object.** An ES module can't reassign another module's exported `let` (imports are read-only bindings, like a `val` you see from outside). So shared mutable state lives in one exported object, `state.js`, whose fields modules change. Think of it as a singleton `object State { var selectedId: String? = null … }`.

**Registries where two or more features plug in.** The drawer doesn't know about specs, checks, ship or debug. Features call:

- `registerItem(kind, render)`: a card for an item kind (`null` = recorded but not shown in the conversation);
- `registerTab(id, label, render)`: a tab next to Conversation (Debug);
- `registerHead(render)`: buttons in the drawer's head (Ship, the PR link).

`main.js` imports each feature once for its side effect: `import "./ship.js";`. That's the closest thing to a Kotlin `ServiceLoader` or Spring picking up `@Component`s, minus the magic: the list is explicit.

Small events cover what isn't worth a registry: the drawer fires `select` (ship closes the diff) and `ticket` (debug extends its timeline).

## What a new feature still touches

(Step 06f shrinks this list: see [06f](06f-features.md).)

Not zero. These lines are the wiring, and they change on purpose:

- `src/server.ts`: one line in `features` (and wiring, if the feature needs new parts);
- `public/js/main.js`: one `import`, and `index.html` one `<link>` if it has CSS;
- `src/store.ts`: a migration, the `Ticket` type and its row mapping, if it stores something new on a ticket (a table of its own can live in the feature);
- `src/statuses.ts`: a row, if it adds a status.

Everything else is the feature's own files. Step 05 (ship), done this way, would have been `src/ship.ts`, `src/routes/ship.ts`, `public/js/ship.js`, `public/css/ship.css`, plus those wiring lines.

## How we know nothing changed

- **The API.** Before touching anything, a script called every endpoint on `main` (good requests and bad ones: 400, 401, 403, 404, 409, 410) and saved status codes and bodies. After each layer, the same script ran against the branch and the outputs were diffed. They are identical, except that `GET /` is smaller because the CSS moved to its own files.
- **The runner.** The agent tests weren't touched while `agent.ts` was split; all 82 tests pass.
- **The UI.** Checked in the browser: board columns, the new-ticket form and its intent forms, models, repos, the drawer, Markdown, the Debug tab, the diff, and no console errors from the modules.

One thing the browser check turned up: a scratch ticket holding injection test payloads (`<img onerror=…>`) logs two CSP errors when opened, on `main` too. They are not an attack getting through. Chrome reports an inline handler as soon as it *parses* one, even into an inert document that never runs it, and DOMPurify parses agent text in exactly such a document. What reaches the page has no `on…` attributes.

## Try it yourself

1. Add a "Copy branch name" button to the drawer head without editing `drawer.js`: a new `public/js/copy.js` with `registerHead(…)`, plus its import in `main.js`.
2. Add `GET /api/tickets/:id/cost` (the sum of the runs' `costUsd`) as its own feature in `src/routes/`. Which files did you touch?
3. Why does `state.js` export an object rather than `export let selectedId`? Try the `let` version and read the error.
