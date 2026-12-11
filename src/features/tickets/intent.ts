import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { GIT } from "../../core/git.ts";
import { fenced } from "../../core/markdown.ts";

/**
 * Intent forms: GitHub's issue-form schema (https://docs.github.com/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-issue-forms),
 * so a form you'd write for .github/ISSUE_TEMPLATE works here. You fill in fields; the server checks the answers
 * against the form and writes them as intent.md, one heading per answered field, the way GitHub writes an issue body.
 */
export interface Field {
  type: "markdown" | "input" | "textarea" | "dropdown" | "checkboxes";
  id?: string; // every type but markdown
  attributes: {
    label?: string;
    description?: string;
    placeholder?: string;
    value?: string; // markdown: the text shown; input/textarea: prefilled
    render?: string; // textarea: the answer goes in a code block of this language
    options?: string[] | { label: string; required?: boolean }[]; // dropdown: strings; checkboxes: objects
    multiple?: boolean; // dropdown
    default?: number; // dropdown: preselected option index
  };
  validations?: { required?: boolean };
}

export interface IntentForm {
  id: string; // the file name without .yml
  name: string;
  description: string;
  title: string; // GitHub's default-title prefix, e.g. "[Bug]: "
  body: Field[];
}

const BUILT_IN_DIR = path.join(import.meta.dirname, "..", "..", "..", "templates", "intent");
export const FORMS_DIR = "docs/agentic/templates"; // a git path: "/" on every OS
const TYPES = ["markdown", "input", "textarea", "dropdown", "checkboxes"];
const MAX_ANSWER = 20_000;

/** Parses and checks one form. Throws an Error naming what's wrong, so a broken file is reported, not half-used. */
export function parseForm(id: string, yaml: string): IntentForm {
  const doc = parse(yaml) as Record<string, unknown> | null;
  const fail = (why: string): never => {
    throw new Error(`${id}.yml: ${why}`);
  };
  if (!doc || typeof doc !== "object") fail("not a form");
  const { name, description = "", title = "", body } = doc as Record<string, unknown>;
  if (typeof name !== "string" || !name) fail("needs a name");
  if (typeof description !== "string" || typeof title !== "string") fail("description and title must be text");
  if (!Array.isArray(body) || !body.length) fail("needs a body with fields");
  const ids = new Set<string>();
  (body as Field[]).forEach((f, i) => {
    const at = `field ${i + 1}`;
    if (!f || !TYPES.includes(f.type)) fail(`${at}: type must be one of ${TYPES.join(", ")}`);
    const a = f.attributes;
    if (!a || typeof a !== "object") fail(`${at}: needs attributes`);
    if (f.type === "markdown") {
      if (typeof a.value !== "string") fail(`${at}: markdown needs a value`);
      return;
    }
    if (typeof f.id !== "string" || !/^[\w-]+$/.test(f.id)) fail(`${at}: needs an id (letters, digits, - and _)`);
    if (ids.has(f.id!)) fail(`${at}: id "${f.id}" is used twice`);
    ids.add(f.id!);
    if (typeof a.label !== "string" || !a.label) fail(`${at}: needs a label`);
    if (f.type === "dropdown" && !(Array.isArray(a.options) && a.options.length && a.options.every((o) => typeof o === "string")))
      fail(`${at}: a dropdown needs options, as a list of text`);
    if (f.type === "checkboxes" && !(Array.isArray(a.options) && a.options.length && a.options.every((o) => typeof o === "object" && typeof o?.label === "string")))
      fail(`${at}: checkboxes need options, each with a label`);
  });
  if (!ids.size) fail("needs at least one field to fill in");
  return { id, name: name as string, description: description as string, title: title as string, body: body as Field[] };
}

/**
 * The built-in forms, then the repo's committed ones (HEAD: a form is a team agreement, it counts once it's
 * committed). A repo form with a built-in's file name replaces it. Broken files are skipped and reported.
 */
export function loadForms(repo: string): { forms: IntentForm[]; errors: string[] } {
  const byId = new Map<string, IntentForm>();
  const errors: string[] = [];
  const add = (where: string, file: string, read: () => string) => {
    try {
      const f = parseForm(path.basename(file, ".yml"), read());
      byId.set(f.id, f);
    } catch (e) {
      errors.push(`${where}: ${(e as Error).message.replace(/^[^:]*: /, "")}`);
    }
  };
  for (const file of fs.readdirSync(BUILT_IN_DIR).filter((f) => f.endsWith(".yml")).sort())
    add(`built-in ${file}`, file, () => fs.readFileSync(path.join(BUILT_IN_DIR, file), "utf8"));
  const git = (...args: string[]) => execFileSync("git", [...GIT, ...args], { cwd: repo, encoding: "utf8", stdio: "pipe" });
  let files: string[] = [];
  try {
    files = git("ls-tree", "--name-only", "HEAD", `${FORMS_DIR}/`).split("\n").filter((f) => f.endsWith(".yml"));
  } catch {
    // no commit, or no forms folder: built-ins only
  }
  for (const file of files.sort()) add(file, file, () => git("show", `HEAD:${file}`));
  return { forms: [...byId.values()], errors };
}

/**
 * Checks the answers against the form (the browser's checks are a convenience; this is the rule) and writes them
 * as Markdown: a heading per answered field, unanswered optional fields left out. Throws an Error a person can act on.
 */
export function renderAnswers(form: IntentForm, answers: Record<string, unknown>): string {
  const out: string[] = [];
  for (const f of form.body) {
    if (f.type === "markdown") continue;
    const a = f.attributes;
    const raw = answers?.[f.id!];
    const required = f.validations?.required === true;
    const missing = () => new Error(`"${a.label}" is required`);
    let text = "";
    if (f.type === "input" || f.type === "textarea") {
      if (raw !== undefined && typeof raw !== "string") throw new Error(`"${a.label}" must be text`);
      const s = (raw ?? "").trim();
      if (s.length > MAX_ANSWER) throw new Error(`"${a.label}" is longer than ${MAX_ANSWER} characters`);
      text = s && f.type === "textarea" && a.render ? fenced(s) : s;
    } else if (f.type === "dropdown") {
      const picked = raw === undefined || raw === "" ? [] : Array.isArray(raw) ? raw : [raw];
      const options = a.options as string[];
      if (picked.some((p) => !options.includes(p as string))) throw new Error(`"${a.label}": choose from ${options.join(", ")}`);
      if (picked.length > 1 && !a.multiple) throw new Error(`"${a.label}": choose one`);
      text = picked.join(", ");
    } else {
      const options = a.options as { label: string; required?: boolean }[];
      const checked = raw === undefined ? [] : Array.isArray(raw) ? raw : null;
      if (!checked || checked.some((c) => !options.some((o) => o.label === c))) throw new Error(`"${a.label}": unknown option`);
      const notChecked = options.find((o) => o.required && !checked.includes(o.label));
      if (notChecked) throw new Error(`"${a.label}": "${notChecked.label}" must be checked`);
      if (checked.length) text = options.map((o) => `- [${checked.includes(o.label) ? "x" : " "}] ${o.label}`).join("\n");
    }
    if (!text) {
      if (required) throw missing();
      continue;
    }
    out.push(`## ${a.label}\n\n${text}`);
  }
  if (!out.length) throw new Error("Describe what you want: fill in at least one field");
  return out.join("\n\n");
}
