# Plan: Fix: an issue's Error output is fenced twice in the ticket

| | |
|---|---|
| Ticket | `t-mxkcwwdx-5d55` |
| State | approved |
| Checks | `npm run check && npm test` |
| Versions | 2 |

## Plan

## Goal
Move issue-to-form matching and fence removal to the server. GET /api/issues/:n returns `prefill: { form, answers }`, with answers keyed by field id and GitHub's fence removed from `render` textareas only. It returns no prefill when no form matches. The dialog only sets field values from it, so a `render` answer is fenced once, by `renderAnswers`, which doesn't change.

## Changes

### 1. New file `src/features/tickets/feature.ts`: a lab feature named "tickets" so other features can read the forms
Today `tickets` is a route group, not a lab feature, so `core.feature("tickets")` returns undefined. Add:
```ts
import type { FeatureFactory } from "../../core/feature.ts";
import { type IntentForm, loadForms } from "./intent.ts";
import { resolveRepo, type RepoSettings } from "./repos.ts";

/** What other features may ask the tickets feature: the intent forms a repo offers (the dialog's list). */
export const ticketForms = (repos: RepoSettings): FeatureFactory => () => ({
  name: "tickets",
  api: { forms: (repo: string): IntentForm[] => loadForms(resolveRepo(repo, repos)).forms },
});
```
It adds no hooks, routes or migrations.

### 2. `src/app.ts`
Import `ticketForms` from `./features/tickets/feature.ts`. Add `ticketForms(repos),` to the `features` array directly before the `issues({...})` entry, with the comment `// The intent forms, for other features (issues fills one in from an issue form).`

### 3. New file `src/features/issues/prefill.ts`: pure functions
The issues feature must not import the tickets feature (architecture test), so it declares the shape it reads:
```ts
/** The parts of an intent form (the tickets feature's) that a prefill reads. */
export interface PrefillField { type: string; id?: string; attributes: { label?: string; render?: string; options?: unknown[] } }
export interface PrefillForm { id: string; body: PrefillField[] }
export type Answers = Record<string, string | string[]>;
export interface Prefill { form: string; answers: Answers }
```

- `export function unfence(text: string): string` removes GitHub's code fence:
  1. `const t = text.trim(); const lines = t.split("\n");` If `lines.length < 2`, return `text`.
  2. `const open = /^(`{3,})[^`]*$/.exec(lines[0]);` If there's no match, return `text`.
  3. `const n = open[1].length; const closes = (l: string) => { const m = /^ {0,3}(`+)\s*$/.exec(l); return !!m && m[1].length >= n; };`
  4. If `!closes(lines.at(-1)!)`, return `text`.
  5. `const inner = lines.slice(1, -1);` If `inner.some(closes)`, return `text`.
  6. Return `inner.join("\n")`.

- `export function prefillFrom(forms: PrefillForm[], sections: { label: string; text: string }[] | null): Prefill | null` moves the browser's matching here unchanged:
  - If `!sections?.length`, return `null`.
  - `const key = (s = "") => s.trim().toLowerCase(); const fieldsOf = (f: PrefillForm) => f.body.filter((x) => x.type !== "markdown");`
  - `const form = forms.find((f) => sections.every((s) => fieldsOf(f).some((x) => key(x.attributes.label) === key(s.label))));` If there's none, return `null`.
  - For each field `x` of `fieldsOf(form)`, set `value = sections.find((s) => key(s.label) === key(x.attributes.label))?.text ?? ""`, then:
    - `checkboxes`: `const checked = new Set([...value.matchAll(/^- \[[xX]\] (.+)$/gm)].map((m) => m[1].trim()));` then `answers[x.id!] = labels.filter((l) => checked.has(l))`, where `labels` is the option labels (`(o as { label: string }).label`) in option order.
    - `dropdown`: `const picked = value.split(",").map((v) => v.trim());` then `answers[x.id!] = (x.attributes.options as string[]).filter((o) => picked.includes(o))`.
    - `textarea` with `x.attributes.render`: `answers[x.id!] = unfence(value)`.
    - Anything else: `answers[x.id!] = value`.
  - Return `{ form: form.id, answers }`.

### 4. `src/features/issues/index.ts`, the GET `/^\/api\/issues\/(\d+)$/` route
Import `prefillFrom` and `type PrefillForm` from `./prefill.ts`. Replace the body after `getIssue` with:
```ts
// An issue filed through a form comes back as the matching intent form's answers (the tickets feature's forms),
// with the comments after them (appendix). Otherwise the whole issue is the request, in Blank.
const sections = formSections(issue.body);
const forms = sections ? core.feature<{ forms: (repo: string) => PrefillForm[] }>("tickets")?.forms(repo) ?? [] : [];
const prefill = prefillFrom(forms, sections);
return {
  number: issue.number, title: issue.title, url: issue.url, request: renderIssue(name, issue),
  ...(prefill && { prefill, appendix: renderIssue(name, issue, { body: false }) }),
};
```
`sections` is no longer in the response.

### 5. `public/js/features/issues.js` (line 39)
Dispatch `new CustomEvent("prefill", { detail: { title: issue.title, prompt: issue.request, form: issue.prefill?.form, answers: issue.prefill?.answers, appendix: issue.appendix } })`. Update the comment above it to: `// Filed through an issue form: the server's match, filled in. Otherwise free text in Blank.`

### 6. `public/js/features/tickets/forms.js`, the `prefill` listener (lines 134–164)
Replace the listener and its comment with:
```js
// A feature can fill the dialog (issues: an issue you picked) with a "prefill" event on the form: a form's id and its
// answers by field id (the server matched them), or free text in Blank.
$("new").addEventListener("prefill", ({ detail }) => {
  const f = $("new");
  const form = detail.form ? forms.find((x) => x.id === detail.form) : null;
  formId = form?.id ?? null;
  appendix = form ? detail.appendix ?? "" : "";
  renderPicker();
  renderFields();
  f.title.value = detail.title;
  if (!form) return void (f.prompt.value = detail.prompt);
  for (const field of form.body) {
    if (field.type === "markdown") continue;
    const value = detail.answers?.[field.id];
    const name = `f-${field.id}`;
    if (field.type === "checkboxes") {
      for (const box of f.querySelectorAll(`input[name="${name}"]`)) box.checked = (value ?? []).includes(box.value);
    } else if (field.type === "dropdown") {
      for (const o of f.elements[name].options) o.selected = !!o.value && (value ?? []).includes(o.value);
    } else f.elements[name].value = value ?? "";
  }
});
```
This removes the `key`/`fieldsOf` label matching and the `shortcut:` comment. If the server names a form the browser no longer lists, the dialog falls back to Blank with the request.

### 7. `docs/steps/07b-issues.md` (line 23)
Change the sentence to say that the server matches the issue's sections to an intent form, through the tickets feature's `forms` api, and sends `prefill: { form, answers }`, with GitHub's fence taken off `render` fields. The dialog's `prefill` event only sets the values.

### 8. New test `test/features/issues/prefill.test.ts` (node:test, static imports only)
Imports: `unfence`, `prefillFrom` from `src/features/issues/prefill.ts`; `formSections` from `src/features/issues/github.ts`; `parseForm` from `src/features/tickets/intent.ts`; `fs`. Define `const bug = parseForm("bug", fs.readFileSync("templates/intent/bug.yml", "utf8"))` and `const feature = parseForm("feature", fs.readFileSync("templates/intent/feature.yml", "utf8"))`.
- `"unfence: GitHub's ```text fence comes off"`: ``"```text\nTypeError: x is undefined\n```"`` → `"TypeError: x is undefined"`. ``"```\na\n\nb\n```"`` → `"a\n\nb"`. ``"\n```text\nx\n```\n"`` → `"x"`.
- `"unfence: backticks inside stay"`: ``"```shell\necho ```hi```\n```"`` → ``"echo ```hi```"``. ``"````\n```js\na()\n```\n````"`` → ``"```js\na()\n```"``.
- `"unfence: anything but one whole block is left as is"`: each of these returns unchanged (`assert.equal(unfence(s), s)`): `"plain text"`, ``"see below\n```\nx\n```"``, ``"```text\nno close"``, ``"```\na\n```\nb\n```"``, ``"```\na\n```\n\n```\nb\n```"``, ``"````\nx\n```"``, ``"```"``.
- `"unfence: an empty block is empty"`: ``"```text\n```"`` → `""`.
- `"prefillFrom: a Bug-form issue fills the Bug form, Error output without GitHub's fence"`: body ``"### What happens\n\nadd(2, 3) returns -1.\n\n### What should happen\n\nadd(2, 3) returns 5.\n\n### Steps to reproduce\n\n_No response_\n\n### Error output\n\n```text\nTypeError: x is undefined\n```\n\n### How often\n\nAlways\n\n### Constraints\n\n```\nKeep the signature.\n```"``. `prefillFrom([feature, bug], formSections(body))` deep-equals `{ form: "bug", answers: { actual: "add(2, 3) returns -1.", expected: "add(2, 3) returns 5.", steps: "", logs: "TypeError: x is undefined", frequency: ["Always"], constraints: "```\nKeep the signature.\n```" } }`.
- `"prefillFrom: only render fields lose a fence, and only a whole one"`: using the same body with Error output ``"see below\n```\nx\n```"``, `answers.logs` is unchanged. With Error output ``"```text\n```"``, `answers.logs` is `""`.
- `"prefillFrom: labels match case and spaces aside; checkboxes and dropdowns keep only known options"`: inline form `{ id: "f", body: [{ type: "markdown", attributes: {} }, { type: "input", id: "where", attributes: { label: "Where" } }, { type: "dropdown", id: "areas", attributes: { label: "Areas", options: ["api", "ui"] } }, { type: "checkboxes", id: "terms", attributes: { label: "Checks", options: [{ label: "Tested" }, { label: "Read" }] } }] }`. Sections `[{ label: " where ", text: "home" }, { label: "AREAS", text: "ui, api, db" }, { label: "Checks", text: "- [X] Read\n- [ ] Tested\n- [x] Other" }]` → `{ form: "f", answers: { where: "home", areas: ["api", "ui"], terms: ["Read"] } }`. With only `[{ label: "Where", text: "x" }]`, `areas` is `[]` and `terms` is `[]`.
- `"prefillFrom: no sections, or no form with every label, is no prefill"`: `prefillFrom([bug], null)`, `prefillFrom([bug], [])`, `prefillFrom([bug], [{ label: "Unknown", text: "x" }])` and `prefillFrom([], formSections(body))` are all `null`.
- `"route: an issue form's issue comes back as the matched form's answers; a plain issue as the request"`:
  - Make a temp dir (`fs.mkdtempSync(path.join(os.tmpdir(), "issues-prefill-"))`). Run `git init` and `git config remote.origin.url https://github.com/octo/demo.git` in it (`execFileSync("git", [...], { cwd })`).
  - `let body = <the Bug body above>`. The fake `gh` returns `JSON.stringify({ number: 5, title: "Fix", url: "u", body, author: { login: "ana" }, labels: [], comments: [] })`.
  - `makeLab({ store: openStore(":memory:"), events: new EventEmitter(), more: [() => ({ name: "tickets", api: { forms: () => [bug] } }), issues({ gh, allowed: (r) => r === dir })] })`. Find the route the way the existing routes test does.
  - Assert `res.prefill.form === "bug"`, `res.prefill.answers.logs === "TypeError: x is undefined"`, `typeof res.appendix === "string"`, and that `"sections" in res` is false.
  - Then set `body = "Just text"` and assert `res.prefill === undefined`, `res.appendix === undefined`, and `res.request` matches `/Just text/`.
  - Remove the temp dir in a `finally`.

### 9. `test/features/tickets/intent.test.ts`
Add `"renderAnswers: a fence typed into a render field stays, inside one outer block"`, using the existing test form. `renderAnswers(form, { where: "x", logs: "```js\na()\n```", terms: ["I searched for duplicates"] })` includes ``"````\n```js\na()\n```\n````"``. With `logs: "TypeError: x"`, the output includes ``"```\nTypeError: x\n```"`` and has exactly 2 matches of `/^```$/gm`.

### 10. e2e fixture `test/e2e/serve.ts`
Append to `ISSUE.body`: ``"\n\n### Error output\n\n```text\nTypeError: add is broken\n```\n\n### Constraints\n\n```\nKeep the signature.\n```"``.

### 11. e2e `test/e2e/lab.spec.ts`, test `"from an issue: the Bug form is filled, …"`
After the `How often` assertion, add:
- `await expect(dialog.getByLabel("Error output")).toHaveValue("TypeError: add is broken");`
- ``await expect(dialog.getByLabel("Constraints")).toHaveValue("```\nKeep the signature.\n```");``

Replace the Create click with `const [req] = await Promise.all([page.waitForRequest((r) => r.url().endsWith("/api/tickets") && r.method() === "POST"), dialog.getByRole("button", { name: "Create ticket" }).click()]);` followed by `expect(req.postDataJSON().answers.logs).toBe("TypeError: add is broken");`. The rest of the test stays the same.

## Verification
- `npm run check` (tsc strict, which covers the new TS and tests) and `npm test` (all node tests, including the architecture test: issues doesn't import tickets, and tickets/feature.ts imports only the core and tickets).
- `npm run e2e` (Playwright, run by hand) covers the dialog wiring.

Which test proves each acceptance criterion:
- AC1: unit "prefillFrom: a Bug-form issue fills the Bug form…", the route test, and e2e (Error output value is unfenced). The `renderAnswers` test shows one block.
- AC2: e2e `answers.logs` is the plain text, the same as a typed answer, and `renderAnswers` doesn't change.
- AC3: "unfence: backticks inside stay".
- AC4: "unfence: anything but one whole block…" and "prefillFrom: only render fields lose a fence…" (see below).
- AC5, AC6: "unfence: anything but one whole block…".
- AC7: the Bug-form prefillFrom test (`constraints` keeps its fence) and e2e Constraints.
- AC8: "unfence: an empty block is empty", the prefillFrom empty-block case, and `steps: ""` for `_No response_`.
- AC9: the new `renderAnswers` test.
- AC10: the route test's plain issue (no prefill, request text) and the "no prefill" prefillFrom test. The dialog's Blank path is kept in the listener.
- AC11: `grep -n "shortcut:" public/js/features/tickets/forms.js` prints nothing.

## Risks and open questions
- Registering a lab feature named "tickets" (an api only) is new. Tickets is still mainly a route group, so the name now covers both. The reviewer should confirm the name and the file `src/features/tickets/feature.ts`.
- The API changes: `sections` leaves the response of GET /api/issues/:n, and `appendix` is sent only with `prefill`. Only `issues.js` uses it.
- Dropdown answers are always an array, even for single-choice fields. The dialog selects whatever matches, as it does today.
- The check doesn't run e2e (it needs a browser). The dialog changes are proven only by running `npm run e2e` by hand.
- The route unit test runs `git` in a temp dir. `git` must be on PATH in the check sandbox, as the other git-using tests already need.

## Earlier versions

### Version 1: changes requested, 2026-12-12 11:58:05 UTC

Feedback: No dynamic import or type casts in tests: keep testable logic in TypeScript. Move the issue-to-form matching and the fence stripping to the server. The issues feature asks the tickets feature for the repo's forms via core.feature("tickets"), as ship asks for "issues". GET /api/issues/:n returns prefill: { form, answers }, keyed by field id, with GitHub's fence removed from render fields only, or no prefill when no form matches. The dialog's prefill handler only sets field values from it. Unit-test the matching and stripping with node:test in test/features/issues/. The e2e test covers the dialog. Remove the browser-side matching code and the shortcut: comment.

<details><summary>Plan text</summary>

## Goal
When the New ticket dialog is filled in from an issue form, remove GitHub's outer code fence from the text of `render` textareas before it goes into the field. The request then fences it once, the same as text the user types. `renderAnswers` and the server stay as they are, and the `shortcut:` comment goes away.

## Changes

### 1. New file `public/js/features/tickets/unfence.js`
This is a pure module with no imports and no DOM use, so a Node test can import it. It lives in the tickets feature, which keeps the architecture test happy.

Header comment: "GitHub wraps a `render` field of an issue form in a code fence; the dialog takes it off so the server fences it once."

`export function unfence(text)`, a string in and a string out:
1. `const t = text.trim(); const lines = t.split("\n");`. `formSections` has already turned CRLF into LF.
2. If `lines.length < 2`, return `text` unchanged.
3. `const open = /^(`{3,})[^`]*$/.exec(lines[0]);`. This is an opening fence with an optional info string, and the info string has no backticks. If there's no match, return `text`.
4. `const n = open[1].length;` and `const closes = (line) => { const m = /^ {0,3}(`+)\s*$/.exec(line); return !!m && m[1].length >= n; };`
5. If `!closes(lines.at(-1))`, return `text`. This covers an unclosed fence (AC6) and text after the fence (AC4).
6. `const inner = lines.slice(1, -1);`. If `inner.some(closes)`, return `text`, because the first fence closes early and that means more than one block or text in between.
7. Return `inner.join("\n")`. The content is kept exactly, with no trimming inside. A fence with nothing inside gives `""` (AC8).

Text before the fence fails step 3 (AC4). Plain text fails step 3 (AC5). Backticks inside a line, as in `` echo ```hi``` ``, aren't on a line of their own, so step 6 lets them through (AC3).

### 2. `public/js/features/tickets/forms.js`
- Add `import { unfence } from "./unfence.js";` after the existing imports.
- In the `prefill` listener's final `else` branch (around lines 159–162), replace the `shortcut:` comment and the assignment with:
  ```js
  // GitHub fences a `render` field's text; the server fences it again, so it comes in without GitHub's fence
  f.elements[name].value = field.type === "textarea" && field.attributes.render ? unfence(value) : value;
  ```
  Nothing else in the listener changes. Checkboxes, dropdowns, plain inputs and textareas, and the Blank form behave exactly as they do today (R4, R7).

### 3. New test `test/features/tickets/unfence.test.ts`
Import the browser module without tsc needing types for it:
`const { unfence } = (await import(new URL("../../../public/js/features/tickets/unfence.js", import.meta.url).href)) as { unfence: (s: string) => string };`
Use `node:test` and `assert/strict` the way the other tests do. Tests:
- `"unfence: GitHub's ```text fence comes off"`: ``"```text\nTypeError: x is undefined\n```"`` → `"TypeError: x is undefined"`. Also check a multi-line body (`"```\na\n\nb\n```"` → `"a\n\nb"`) and that surrounding whitespace is ignored (``"\n```text\nx\n```\n"`` → `"x"`).
- `"unfence: backticks inside stay"`: ``"```shell\necho ```hi```\n```"`` → ``"echo ```hi```"``. A longer outer fence (``"````\n```js\na()\n```\n````"`` → ``"```js\na()\n```"``).
- `"unfence: anything but one whole block is left as is"`. Each input comes back unchanged (`===` the input):
  - `"plain text"`
  - ``"see below\n```\nx\n```"``
  - ``"```text\nno close"``
  - ``"```\na\n```\nb\n```"``, which is two blocks
  - ``"```\na\n```\n\n```\nb\n```"``
  - ``"````\nx\n```"``, where the closing fence is shorter
  - ``"```"``, a single line
- `"unfence: an empty block is empty"`: ``"```text\n```"`` → `""`.

### 4. `test/features/tickets/intent.test.ts`
Add the test `"renderAnswers: a fence typed into a render field stays, inside one outer block"`. It uses the existing test form (fields `where`, `logs` with `render: text`, `terms` with a required "I searched for duplicates") and calls `renderAnswers(form, { where: "x", logs: "```js\na()\n```", terms: ["I searched for duplicates"] })`. Assert the output includes ``"````\n```js\na()\n```\n````"``. Add a second assertion that `logs: "TypeError: x"` gives exactly one fence: the output includes ``"```\nTypeError: x\n```"`` and has exactly 2 matches of `/^```$/gm`. Don't change `intent.ts`.

### 5. e2e fixture `test/e2e/serve.ts`
In `ISSUE.body`, after the `### How often\n\nAlways` section, append:
``"\n\n### Error output\n\n```text\nTypeError: add is broken\n```\n\n### Constraints\n\n```\nKeep the signature.\n```"``
"Error output" is the Bug form's `render` field, and "Constraints" is a plain textarea, so every section label still matches the built-in Bug form.

### 6. e2e test `test/e2e/lab.spec.ts`, existing test `"from an issue: the Bug form is filled, …"`
After the `How often` assertion, add:
- `await expect(dialog.getByLabel("Error output")).toHaveValue("TypeError: add is broken");` (AC1)
- ``await expect(dialog.getByLabel("Constraints")).toHaveValue("```\nKeep the signature.\n```");`` (AC7)
- Replace the bare Create click with `const [req] = await Promise.all([page.waitForRequest((r) => r.url().endsWith("/api/tickets") && r.method() === "POST"), dialog.getByRole("button", { name: "Create ticket" }).click()]);` then `expect(req.postDataJSON().answers.logs).toBe("TypeError: add is broken");`. The dialog sends exactly what a typed answer would send (AC2).

The rest of the test stays the same.

## Verification
- `npm run check` (tsc) and `npm test` (node unit tests, including the architecture test: `unfence.js` is imported only from inside the tickets feature).
- `npm run e2e` (Playwright, run by hand because it needs a browser) covers the dialog wiring.

Which test proves each acceptance criterion:
- AC1: e2e: Error output value is unfenced. Unit `unfence: GitHub's ```text fence comes off`. One block in the request: the second assertion in the new `renderAnswers` test.
- AC2: e2e `answers.logs` equals the plain text, which is identical to a typed answer. `renderAnswers` doesn't change, so the request is identical.
- AC3: unit `unfence: backticks inside stay`.
- AC4, AC5, AC6: unit `unfence: anything but one whole block is left as is`.
- AC7: e2e Constraints keeps its fence (the `render` check in `forms.js`).
- AC8: unit `unfence: an empty block is empty`. `_No response_` is still handled by `formSections`, and the existing `issues.test.ts` covers it.
- AC9: new `renderAnswers` test (typed fence inside a 4-backtick outer block).
- AC10: Blank path in `forms.js` is untouched. The existing e2e and unit tests stay green.
- AC11: `grep -n "shortcut:" public/js/features/tickets/forms.js` prints nothing.

## Risks and open questions
- The check command doesn't run the e2e tests (Playwright needs a browser that the sandbox may not have). The dialog wiring (steps 2, 5 and 6) is proven only when `npm run e2e` is run by hand.
- The unit test loads the browser module with a dynamic `import()` of a URL string and a type cast. This keeps `tsc --strict` from asking for a declaration file for a `.js` file. No other test does this yet.
- Only backtick fences are recognised, as the spec's Non-goals say. Tilde fences are left as they are.

</details>

