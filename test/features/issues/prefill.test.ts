import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../../../src/core/store.ts";
import { formSections } from "../../../src/features/issues/github.ts";
import { issues } from "../../../src/features/issues/index.ts";
import { prefillFrom, unfence, type PrefillForm } from "../../../src/features/issues/prefill.ts";
import { parseForm } from "../../../src/features/tickets/intent.ts";
import { makeLab } from "../../lab.ts";

const bug = parseForm("bug", fs.readFileSync("templates/intent/bug.yml", "utf8"));
const feature = parseForm("feature", fs.readFileSync("templates/intent/feature.yml", "utf8"));

const bodyWith = (logs: string) =>
  `### What happens\n\nadd(2, 3) returns -1.\n\n### What should happen\n\nadd(2, 3) returns 5.\n\n### Steps to reproduce\n\n_No response_\n\n### Error output\n\n${logs}\n\n### How often\n\nAlways\n\n### Constraints\n\n\`\`\`\nKeep the signature.\n\`\`\``;
const BUG_BODY = bodyWith("```text\nTypeError: x is undefined\n```");

test("unfence: GitHub's ```text fence comes off", () => {
  assert.equal(unfence("```text\nTypeError: x is undefined\n```"), "TypeError: x is undefined");
  assert.equal(unfence("```\na\n\nb\n```"), "a\n\nb");
  assert.equal(unfence("\n```text\nx\n```\n"), "x");
});

test("unfence: backticks inside stay", () => {
  assert.equal(unfence("```shell\necho ```hi```\n```"), "echo ```hi```");
  assert.equal(unfence("````\n```js\na()\n```\n````"), "```js\na()\n```");
});

test("unfence: anything but one whole block is left as is", () => {
  for (const s of ["plain text", "see below\n```\nx\n```", "```text\nno close", "```\na\n```\nb\n```", "```\na\n```\n\n```\nb\n```", "````\nx\n```", "```"]) {
    assert.equal(unfence(s), s);
  }
});

test("unfence: an empty block is empty", () => {
  assert.equal(unfence("```text\n```"), "");
});

test("prefillFrom: a Bug-form issue fills the Bug form, Error output without GitHub's fence", () => {
  assert.deepEqual(prefillFrom([feature, bug], formSections(BUG_BODY)), {
    form: "bug",
    answers: {
      actual: "add(2, 3) returns -1.", expected: "add(2, 3) returns 5.", steps: "", logs: "TypeError: x is undefined",
      frequency: ["Always"], constraints: "```\nKeep the signature.\n```",
    },
  });
});

test("prefillFrom: only render fields lose a fence, and only a whole one", () => {
  const logs = (s: string) => prefillFrom([bug], formSections(bodyWith(s)))!.answers.logs;
  assert.equal(logs("see below\n```\nx\n```"), "see below\n```\nx\n```");
  assert.equal(logs("```text\n```"), "");
});

test("prefillFrom: labels match case and spaces aside; checkboxes and dropdowns keep only known options", () => {
  const f = {
    id: "f",
    body: [
      { type: "markdown", attributes: {} },
      { type: "input", id: "where", attributes: { label: "Where" } },
      { type: "dropdown", id: "areas", attributes: { label: "Areas", options: ["api", "ui"] } },
      { type: "checkboxes", id: "terms", attributes: { label: "Checks", options: [{ label: "Tested" }, { label: "Read" }] } },
    ],
  } as PrefillForm;
  assert.deepEqual(
    prefillFrom([f], [{ label: " where ", text: "home" }, { label: "AREAS", text: "ui, api, db" }, { label: "Checks", text: "- [X] Read\n- [ ] Tested\n- [x] Other" }]),
    { form: "f", answers: { where: "home", areas: ["api", "ui"], terms: ["Read"] } },
  );
  const only = prefillFrom([f], [{ label: "Where", text: "x" }])!;
  assert.deepEqual(only.answers.areas, []);
  assert.deepEqual(only.answers.terms, []);
});

test("prefillFrom: no sections, or no form with every label, is no prefill", () => {
  assert.equal(prefillFrom([bug], null), null);
  assert.equal(prefillFrom([bug], []), null);
  assert.equal(prefillFrom([bug], [{ label: "Unknown", text: "x" }]), null);
  assert.equal(prefillFrom([], formSections(BUG_BODY)), null);
});

test("route: an issue form's issue comes back as the matched form's answers; a plain issue as the request", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "issues-prefill-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["config", "remote.origin.url", "https://github.com/octo/demo.git"], { cwd: dir });
    let body = BUG_BODY;
    const gh = async () => JSON.stringify({ number: 5, title: "Fix", url: "u", body, author: { login: "ana" }, labels: [], comments: [] });
    const lab = makeLab({
      store: openStore(":memory:"), events: new EventEmitter(),
      more: [() => ({ name: "tickets", api: { forms: () => [bug] } }), issues({ gh, allowed: (r) => r === dir })],
    });
    const route = lab.routes().find((r) => typeof r.path !== "string" && r.path.test("/api/issues/5"))!;
    const ctx = { url: new URL(`http://x/api/issues/5?repo=${encodeURIComponent(dir)}`), params: ["5"] } as never;
    let res = (await route.handle(ctx)) as any;
    assert.equal(res.prefill.form, "bug");
    assert.equal(res.prefill.answers.logs, "TypeError: x is undefined");
    assert.equal(typeof res.appendix, "string");
    assert.equal("sections" in res, false);
    body = "Just text";
    res = (await route.handle(ctx)) as any;
    assert.equal(res.prefill, undefined);
    assert.equal(res.appendix, undefined);
    assert.match(res.request, /Just text/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
