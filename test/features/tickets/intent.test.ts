import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FORMS_DIR, loadForms, parseForm, renderAnswers } from "../../../src/features/tickets/intent.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const commit = (repo: string, msg: string) => {
  git(repo, "add", "-A");
  git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", msg);
};

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-forms-"));
  git(dir, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "README.md"), "hi\n");
  commit(dir, "init");
  return dir;
}

const form = parseForm(
  "t",
  `name: Test
title: "Fix: "
body:
  - type: markdown
    attributes: { value: "Thanks for filing this." }
  - type: input
    id: where
    attributes: { label: Where }
    validations: { required: true }
  - type: textarea
    id: logs
    attributes: { label: Logs, render: text }
  - type: dropdown
    id: size
    attributes: { label: Size, options: [Small, Large] }
  - type: dropdown
    id: areas
    attributes: { label: Areas, options: [api, ui], multiple: true }
  - type: checkboxes
    id: terms
    attributes:
      label: Checks
      options:
        - label: I searched for duplicates
          required: true
        - label: I can help
`,
);

test("the built-in forms: Feature (the playbook's intent sections) and Bug", () => {
  const { forms, errors } = loadForms(repo());
  assert.deepEqual(errors, []);
  assert.deepEqual(forms.map((f) => f.id).sort(), ["bug", "feature"]);
  const feature = forms.find((f) => f.id === "feature")!;
  assert.deepEqual(feature.body.map((f) => f.attributes.label), ["Problem", "Proposed outcome", "Affected users and systems", "Constraints", "Open questions"]);
  for (const f of forms) assert.ok(f.body.some((x) => x.validations?.required), `${f.id} has a required field`);
});

test("a repo's committed forms replace built-ins by name and add their own; broken ones are reported", () => {
  const dir = repo();
  fs.mkdirSync(path.join(dir, FORMS_DIR), { recursive: true });
  fs.writeFileSync(path.join(dir, FORMS_DIR, "bug.yml"), "name: Our bug\nbody:\n  - type: input\n    id: what\n    attributes: { label: What }\n");
  fs.writeFileSync(path.join(dir, FORMS_DIR, "chore.yml"), "name: Chore\nbody:\n  - type: textarea\n    id: task\n    attributes: { label: Task }\n");
  fs.writeFileSync(path.join(dir, FORMS_DIR, "broken.yml"), "name: Broken\nbody:\n  - type: input\n    attributes: { label: No id }\n");
  assert.deepEqual(loadForms(dir).forms.map((f) => f.id).sort(), ["bug", "feature"], "uncommitted: doesn't count yet");

  commit(dir, "our forms");
  const { forms, errors } = loadForms(dir);
  assert.deepEqual(forms.map((f) => f.id).sort(), ["bug", "chore", "feature"]);
  assert.equal(forms.find((f) => f.id === "bug")!.name, "Our bug");
  assert.deepEqual(errors, [`${FORMS_DIR}/broken.yml: field 1: needs an id (letters, digits, - and _)`]);
});

test("a form is checked when it's read: GitHub's schema, nothing half-used", () => {
  const bad = (yaml: string, why: RegExp) => assert.throws(() => parseForm("x", yaml), why);
  bad("just text", /not a form/);
  bad("body: []", /needs a name/);
  bad("name: X\nbody: []", /needs a body/);
  bad("name: X\nbody:\n  - type: slider\n    id: a\n    attributes: { label: A }", /type must be one of/);
  bad("name: X\nbody:\n  - type: input\n    id: a\n    attributes: {}", /needs a label/);
  bad("name: X\nbody:\n  - { type: input, id: a, attributes: { label: A } }\n  - { type: input, id: a, attributes: { label: B } }", /used twice/);
  bad("name: X\nbody:\n  - type: dropdown\n    id: a\n    attributes: { label: A }", /dropdown needs options/);
  bad("name: X\nbody:\n  - type: checkboxes\n    id: a\n    attributes: { label: A, options: [yes] }", /checkboxes need options/);
  bad("name: X\nbody:\n  - type: markdown\n    attributes: { value: hi }", /at least one field/);
});

test("answers become Markdown, one heading per answered field, the way GitHub writes an issue", () => {
  const md = renderAnswers(form, { where: " checkout page ", logs: "Error: ```boom```", size: "Large", areas: ["api", "ui"], terms: ["I searched for duplicates"] });
  assert.equal(
    md,
    "## Where\n\ncheckout page\n\n## Logs\n\n````\nError: ```boom```\n````\n\n## Size\n\nLarge\n\n## Areas\n\napi, ui\n\n" +
      "## Checks\n\n- [x] I searched for duplicates\n- [ ] I can help",
  );
  assert.equal(renderAnswers(form, { where: "x", terms: ["I searched for duplicates"] }), "## Where\n\nx\n\n## Checks\n\n- [x] I searched for duplicates\n- [ ] I can help", "unanswered optional fields are left out");
});

test("renderAnswers: a fence typed into a render field stays, inside one outer block", () => {
  const out = renderAnswers(form, { where: "x", logs: "```js\na()\n```", terms: ["I searched for duplicates"] });
  assert.ok(out.includes("````\n```js\na()\n```\n````"));
  const plain = renderAnswers(form, { where: "x", logs: "TypeError: x", terms: ["I searched for duplicates"] });
  assert.ok(plain.includes("```\nTypeError: x\n```"));
  assert.equal(plain.match(/^```$/gm)?.length, 2);
});

test("the server's check of the answers: what the browser would also stop, and what only a crafted request sends", () => {
  const ok = { where: "x", terms: ["I searched for duplicates"] };
  const bad = (answers: Record<string, unknown>, why: RegExp) => assert.throws(() => renderAnswers(form, answers), why);
  bad({ ...ok, where: "  " }, /"Where" is required/);
  bad({ ...ok, terms: [] }, /"I searched for duplicates" must be checked/);
  bad({ ...ok, size: "Huge" }, /choose from Small, Large/);
  bad({ ...ok, size: ["Small", "Large"] }, /choose one/);
  bad({ ...ok, terms: ["I own the repo"] }, /unknown option/);
  bad({ ...ok, where: 42 }, /must be text/);
  bad({ ...ok, logs: "x".repeat(20_001) }, /longer than 20000/);
  const optional = parseForm("o", "name: O\nbody:\n  - type: textarea\n    id: a\n    attributes: { label: A }\n");
  assert.throws(() => renderAnswers(optional, {}), /fill in at least one field/);
  assert.throws(() => renderAnswers(optional, undefined as unknown as Record<string, unknown>), /fill in at least one field/);
});
