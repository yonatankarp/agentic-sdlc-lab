import { $, api, el, report, stylesheet } from "../../core/dom.js";
import { select } from "../../core/drawer.js";
import { chosenModels } from "../../core/models.js";
import { state } from "../../core/state.js";

stylesheet("/css/features/tickets.css");

// The new-ticket dialog: intent forms (GitHub's issue-form schema, from the lab or the target repo) and Create.
// A form file is repo content, so its text is set as text too. The browser's checks (required) are a
// convenience: the server checks every answer against the form again.

let forms = [];
let formId = null; // null: Blank, free text
let formErrors = []; // the repo's forms that couldn't be read: a note for whoever maintains them, not an error for you
let appendix = ""; // text a feature put after the form's answers (a prefill); dropped when you pick another form

export function renderPicker() {
  const choices = [...forms.map((f) => [f.id, f.name, f.description]), [null, "Blank", "Free text, no form"]];
  const chosen = choices.find(([id]) => id === formId);
  $("pick").replaceChildren(
    el("span", { className: "segmented" }, ...choices.map(([id, name]) =>
      el("button", {
        type: "button",
        ariaPressed: String(id === formId),
        onclick: () => {
          formId = id;
          appendix = "";
          renderPicker();
          renderFields();
        },
      }, name),
    )),
    el("span", { className: "muted" }, chosen?.[2] ?? ""),
    formErrors.length
      ? el("span", { className: "form-note", tabIndex: 0, role: "note", title: formErrors.join("\n"), ariaLabel: `Intent forms that couldn't be read: ${formErrors.join("; ")}` },
          `${formErrors.length} form${formErrors.length === 1 ? "" : "s"} couldn't be read`)
      : "",
  );
}

export function renderFields() {
  const form = forms.find((f) => f.id === formId);
  $("fields").replaceChildren(
    ...(form ? form.body.map(fieldEl) : [el("textarea", { name: "prompt", required: true, placeholder: "What do you want?", ariaLabel: "Intent" })]),
  );
}

function fieldEl(f) {
  const a = f.attributes;
  if (f.type === "markdown") return el("div", { className: "note muted" }, a.value);
  const required = f.validations?.required === true;
  const name = `f-${f.id}`;
  const help = a.description ? el("span", { className: "muted", id: `${name}-help` }, a.description) : null;
  if (f.type === "checkboxes") {
    return el("fieldset", {}, el("legend", {}, a.label, required ? " *" : null), help,
      ...a.options.map((o) => el("label", { className: "opt" }, el("input", { type: "checkbox", name, value: o.label, required: o.required === true }), " ", o.label, o.required ? " *" : null)));
  }
  let input;
  if (f.type === "dropdown") {
    input = el("select", { name, required, multiple: a.multiple === true },
      a.multiple ? null : el("option", { value: "" }, required ? "Choose…" : "—"),
      ...a.options.map((o, i) => el("option", { value: o, selected: i === a.default }, o)));
  } else {
    input = el(f.type, { name, required, placeholder: a.placeholder ?? "", value: a.value ?? "", className: a.render ? "code" : "" });
  }
  // Label and help linked by id, not by wrapping: a wrapping label would add a dropdown's options to its name.
  input.id = name;
  if (help) input.setAttribute("aria-describedby", help.id);
  return el("div", { className: "field" }, el("label", { className: "field-label", htmlFor: name }, a.label, required ? " *" : null), help, input);
}

function answers(f, form) {
  const out = {};
  for (const field of form.body) {
    if (field.type === "markdown") continue;
    const name = `f-${field.id}`; // ids are letters, digits, - and _: safe in a selector
    if (field.type === "checkboxes") out[field.id] = [...f.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => i.value);
    else if (field.type === "dropdown" && field.attributes.multiple) out[field.id] = [...f.elements[name].selectedOptions].map((o) => o.value);
    else out[field.id] = f.elements[name].value;
  }
  return out;
}

// A repo can bring its own intent forms (docs/agentic/templates), so they follow the chosen repo.
/** What features add to the dialog, sent by name: footer checkboxes (gates: Spec first), and fields marked data-option (issues: the issue). */
const options = (f) => ({
  ...Object.fromEntries([...f.querySelectorAll(".dialog-foot input[type=checkbox]")].map((i) => [i.name, i.checked])),
  ...Object.fromEntries([...f.querySelectorAll("[data-option]")].filter((i) => i.value).map((i) => [i.name, i.value])),
});

export async function loadForms() {
  const repo = $("new").repo.value;
  if (!repo) return;
  const { forms: list, errors } = await api("GET", `/api/intent-forms?repo=${encodeURIComponent(repo)}`);
  forms = list;
  formErrors = errors;
  if (!forms.some((f) => f.id === formId)) formId = (forms.find((f) => f.id === "feature") ?? forms[0])?.id ?? null;
  renderPicker();
  renderFields();
}

// What you typed stays when you close the dialog; a ticket created resets it.
const dialog = $("new-dialog");
$("new-open").onclick = () => {
  dialog.showModal();
  $("fields").querySelector("input, textarea, select")?.focus(); // the first thing you write, not ✕
};
$("new-close").onclick = () => dialog.close();
// A click on the backdrop (the form fills the dialog). A block body: an on-handler that returns false cancels the
// click, and every click inside the dialog would lose its default (Create ticket wouldn't submit).
dialog.onclick = (e) => {
  if (e.target === dialog) dialog.close();
};

$("new").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  const form = forms.find((x) => x.id === formId);
  const intent = form ? { form: form.id, answers: answers(f, form), ...(appendix && { appendix }) } : { prompt: f.prompt.value };
  try {
    const t = await api("POST", "/api/tickets", { repo: f.repo.value, title: f.title.value, models: chosenModels(f), ...options(f), ...intent });
    f.reset();
    appendix = "";
    f.repo.value = localStorage.getItem("repo") ?? ""; // the next ticket likely goes to the same repo
    renderFields(); // back to the form's own defaults
    state.tickets.set(t.id, t);
    dialog.close();
    await select(t.id);
  } catch (err) {
    report(err);
  }
};

// A feature can fill the dialog (issues: an issue you picked) with a "prefill" event on the form. Sections, as
// "### Label" parts of an issue filed through a GitHub issue form, go into the form whose fields have those labels;
// anything else is free text in Blank.
$("new").addEventListener("prefill", ({ detail }) => {
  const f = $("new");
  const key = (s) => s.trim().toLowerCase();
  const fieldsOf = (form) => form.body.filter((x) => x.type !== "markdown");
  const form = detail.sections?.length
    ? forms.find((x) => detail.sections.every((s) => fieldsOf(x).some((y) => key(y.attributes.label) === key(s.label))))
    : null;
  formId = form?.id ?? null;
  appendix = form ? detail.appendix ?? "" : "";
  renderPicker();
  renderFields();
  f.title.value = detail.title;
  if (!form) return void (f.prompt.value = detail.prompt);
  for (const field of fieldsOf(form)) {
    const value = detail.sections.find((s) => key(s.label) === key(field.attributes.label))?.text ?? "";
    const name = `f-${field.id}`;
    if (field.type === "checkboxes") {
      const checked = new Set([...value.matchAll(/^- \[[xX]\] (.+)$/gm)].map((m) => m[1].trim()));
      for (const box of f.querySelectorAll(`input[name="${name}"]`)) box.checked = checked.has(box.value);
    } else if (field.type === "dropdown") {
      const picked = value.split(",").map((v) => v.trim());
      for (const o of f.elements[name].options) o.selected = !!o.value && picked.includes(o.value);
    } else {
      // shortcut: a `render` field arrives fenced from GitHub and is fenced again by the server; strip it if that shows up
      f.elements[name].value = value;
    }
  }
});
