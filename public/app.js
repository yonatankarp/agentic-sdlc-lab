// Everything the agent produces is untrusted (it can echo repo files, web pages, prompt injections),
// and this page can approve shell commands. So agent text is set via textContent, never as HTML, with one
// exception: md() renders Markdown through DOMPurify, which keeps only formatting tags and https links.

const COLUMNS = [
  ["Queued", ["queued"]],
  ["Running", ["running", "checking", "reviewing", "shipping"]],
  ["Needs you", ["needs_input", "spec_review", "plan_review", "checks_failed", "review_failed", "ship_failed"]],
  ["Done", ["done", "pr_open", "merged"]],
  ["Stopped", ["failed", "interrupted", "cancelled", "pr_closed"]],
];
const CLOSED = ["done", "failed", "interrupted", "cancelled", "shipping", "pr_open", "merged", "pr_closed"]; // nothing to cancel
// Nothing running and a worktree to work in: a follow-up message can start a new run (on pr_open, it updates the PR).
const FINISHED = ["done", "failed", "interrupted", "cancelled", "checks_failed", "review_failed", "ship_failed", "pr_open"];
const SHIPPABLE = ["done", "ship_failed"];
const github = new Map(); // ticket id → its repo's origin is on GitHub (Ship opens a PR; otherwise it merges locally)
// Only GitHub PR links become links: the URL comes from gh, but the page treats anything stored as untrusted.
const prLink = (url, text = url) => (/^https:\/\/github\.com\//.test(url ?? "") ? el("a", { href: url, target: "_blank", rel: "noopener" }, text) : null);

const tickets = new Map();
let selectedId = null;
let items = [];
let live = null; // { kind, text } streaming text for the selected ticket
let timeline = []; // the selected ticket's statuses: [{ status, ts }]
let tab = "chat"; // or "debug"
const HIDDEN = ["tool_result", "run"]; // recorded for the Debug tab only

// ---- Markdown: marked makes HTML, DOMPurify keeps formatting only ----
// No images (one could load a URL that carries data out; the CSP blocks them too), no raw HTML elements beyond
// formatting, links only to https and opened in a new tab. Returned as DOM nodes, never assigned as innerHTML.
const MD = {
  ALLOWED_TAGS: ["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "del", "code", "pre", "blockquote", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "a"],
  ALLOWED_ATTR: ["href", "title", "start", "align"],
  ALLOWED_URI_REGEXP: /^https:\/\//i,
  RETURN_DOM_FRAGMENT: true,
};
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") Object.assign(node, { target: "_blank", rel: "noopener noreferrer" });
});
const md = (text) => el("div", { className: "md" }, DOMPurify.sanitize(marked.parse(text ?? "", { gfm: true, async: false }), MD));

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c != null) node.append(c instanceof Node ? c : String(c));
  return node;
}

// The server prints http://localhost:PORT/#token=…; keep the token and drop it from the address bar.
// localStorage is per origin (port included), so a dev server an agent starts on another port can't read it.
const fromLink = new URLSearchParams(location.hash.slice(1)).get("token");
if (fromLink) {
  localStorage.setItem("token", fromLink);
  history.replaceState(null, "", location.pathname);
}
const TOKEN = localStorage.getItem("token") ?? "";

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { "X-Lab-Token": TOKEN, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const report = (err) => alert(err.message);
const money = (n) => `$${(n || 0).toFixed(2)}`;
const needsYou = (t) => COLUMNS[2][1].includes(t.status);

// ---- board ----

function renderBoard() {
  const board = $("board");
  board.replaceChildren();
  const only = $("repo-filter").value; // "": every repo
  const sorted = [...tickets.values()].filter((t) => !only || t.repo === only).sort((a, b) => b.createdAt - a.createdAt);
  for (const [name, statuses] of COLUMNS) {
    const col = el("section", { className: "column" }, el("h2", {}, name));
    for (const t of sorted.filter((t) => statuses.includes(t.status))) {
      const card = el(
        "div",
        { className: `card${t.id === selectedId ? " selected" : ""}`, tabIndex: 0, role: "button" },
        el("div", { className: "title" }, t.title),
        el("div", { className: `sub${needsYou(t) ? " needs" : ""}` }, `${repoName(t.repo)} · ${t.models[t.phase].tier} · ${t.phase} · ${t.status} · ${money(t.costUsd)}`),
      );
      card.onclick = () => select(t.id);
      card.onkeydown = (e) => e.key === "Enter" && select(t.id);
      col.append(card);
    }
    board.append(col);
  }
}

async function loadTickets() {
  const data = await api("GET", "/api/tickets");
  tickets.clear();
  for (const t of data.tickets) tickets.set(t.id, t);
  renderBoard();
}

// ---- drawer ----

async function select(id) {
  selectedId = id;
  live = null;
  const data = await api("GET", `/api/tickets/${id}`);
  tickets.set(id, data.ticket);
  github.set(id, data.github);
  timeline = data.timeline;
  items = data.items;
  $("d-diff").open = false;
  $("drawer").hidden = false;
  renderBoard();
  renderHead();
  renderItems();
}

function renderHead() {
  const t = tickets.get(selectedId);
  if (!t) return;
  $("d-title").textContent = t.title;
  $("d-sub").textContent = `${t.repo} · ${t.phase} · ${t.status} · ${t.models[t.phase].tier} (${t.models[t.phase].model}) · ${t.branch} · ${money(t.costUsd)}`;
  $("d-cancel").hidden = CLOSED.includes(t.status);
  $("d-pr").replaceChildren(...[prLink(t.prUrl, "Pull request ↗")].filter(Boolean));
  const ship = $("d-ship");
  ship.hidden = !SHIPPABLE.includes(t.status);
  ship.textContent = github.get(t.id) ? (t.status === "ship_failed" ? "Retry pull request" : "Open pull request") : `Merge into ${t.baseBranch ?? "its branch"}`;
  const finished = FINISHED.includes(t.status);
  for (const c of $("followup").elements) c.disabled = !finished;
}

function renderItems() {
  const box = $("items");
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  // The plan card repeats the agent's last message, so that message is not shown twice.
  if (tab === "debug") return renderDebug();
  const chat = items.filter((it) => !HIDDEN.includes(it.kind));
  const shown = chat.filter((it, i) => !(it.kind === "assistant" && ["spec", "plan"].includes(chat[i + 1]?.kind) && chat[i + 1].text === it.text));
  box.replaceChildren(...shown.map(renderItem));
  if (live) box.append(el("div", { className: `item ${live.kind} live` }, live.text));
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

function renderItem(it) {
  if (it.kind === "tool") {
    return el("div", { className: "item tool" }, it.text, el("details", {}, el("summary", {}, "input"), el("pre", {}, JSON.stringify(it.meta.input, null, 2))));
  }
  if (it.kind === "request") return renderRequest(it);
  if (it.kind === "spec" || it.kind === "plan") return renderDoc(it);
  if (it.kind === "check") return renderCheck(it);
  if (it.kind === "review") return renderReview(it);
  if (it.kind === "ship") return el("div", { className: "item ship" }, it.text, ...(it.meta.url ? [" ", prLink(it.meta.url) ?? it.meta.url] : []));
  const ran = it.meta.model ? ` · ${it.meta.tier} (${it.meta.effort}), ${it.meta.model}` : "";
  const suffix = it.kind === "result" || it.kind === "error" ? `\n\n${money(it.meta.costUsd)} · ${it.meta.turns ?? "?"} turns${ran}` : "";
  if (it.kind === "assistant" || it.kind === "thinking") return el("div", { className: `item ${it.kind}` }, md(it.text));
  return el("div", { className: `item ${it.kind}` }, it.text + suffix);
}

// The spec (what and why) and the plan (how) get the same review card; only the plan carries the checks.
function renderDoc(it) {
  const isPlan = it.kind === "plan";
  const { state, feedback } = it.meta;
  const box = el("div", { className: `item ${it.kind}` }, el("strong", {}, isPlan ? "Plan" : "Spec"), ` (${state.replace("_", " ")})\n\n`, md(it.text));
  if (feedback) box.append(`\n\nReviewer: ${feedback}`);
  const command = it.meta.checkCommand ?? "";
  if (state !== "pending" || tickets.get(it.ticketId)?.status !== `${it.kind}_review`) {
    if (isPlan) box.append("\n\n", el("strong", {}, "Checks: "), command ? el("code", {}, command) : "none");
    return box;
  }
  // The agent proposed it; you approve it, as is or edited. It runs without asking, in the sandbox.
  const cmd = isPlan && el("input", { className: "cmd", value: command, placeholder: "No checks", ariaLabel: "Check command" });
  const note = el("textarea", { placeholder: "Feedback (required to request changes, optional note when approving)", ariaLabel: `${isPlan ? "Plan" : "Spec"} feedback` });
  const approve = el("button", { className: "primary", type: "button" }, isPlan ? "Approve and build" : "Approve and plan");
  const revise = el("button", { type: "button" }, "Request changes");
  const send = (approve) =>
    api("POST", `/api/tickets/${it.ticketId}/${it.kind}`, { approve, feedback: note.value, ...(cmd && { checkCommand: cmd.value }) }).catch(report);
  approve.onclick = () => send(true);
  revise.onclick = () => send(false);
  if (cmd) box.append(el("label", { className: "cmd-label" }, el("strong", {}, "Checks"), " run after every build, sandboxed (empty: none)", cmd));
  box.append(note, el("div", { className: "actions" }, approve, revise));
  return box;
}

function renderCheck(it) {
  const { command, passed, exitCode, timedOut, durationMs, fixRound } = it.meta;
  const verdict = passed ? "Checks passed" : timedOut ? "Checks timed out" : `Checks failed (exit ${exitCode ?? "?"})`;
  const after = fixRound ? ` · after fix ${fixRound}` : "";
  return el(
    "div",
    { className: `item check ${passed ? "pass" : "fail"}` },
    el("strong", {}, verdict),
    ` · ${(durationMs / 1000).toFixed(1)}s${after}\n`,
    el("code", {}, command),
    el("details", { open: !passed }, el("summary", {}, "output"), el("pre", {}, it.text || "(no output)")),
  );
}

// The reviewer's findings: blocking ones went back to the build (or, past the last round, wait for you).
function renderReview(it) {
  const { round, blocking, costUsd, turns, tier, effort, model } = it.meta;
  const verdict = blocking ? `Review ${round}: ${blocking} blocking` : `Review ${round}: passed`;
  return el(
    "div",
    { className: `item check ${blocking ? "fail" : "pass"}` },
    el("strong", {}, verdict),
    md(it.text),
    `${money(costUsd)} · ${turns ?? "?"} turns · ${tier} (${effort}), ${model}`,
  );
}

function renderRequest(it) {
  const { tool, input, state } = it.meta;
  const box = el("div", { className: "item request" });
  const isQuestion = tool === "AskUserQuestion";
  box.append(el("strong", {}, isQuestion ? "Question" : `Approve ${tool}?`), ` (${state})\n`);
  if (it.meta.why) box.append(`${it.meta.why}.\n`);

  if (!isQuestion) {
    box.append(el("pre", {}, tool === "Bash" ? input.command : JSON.stringify(input, null, 2)));
    if (state === "pending") {
      const approve = el("button", { className: "primary", type: "button" }, "Approve");
      const deny = el("button", { type: "button" }, "Deny");
      approve.onclick = () => api("POST", `/api/requests/${it.id}`, { allow: true }).catch(report);
      deny.onclick = () => api("POST", `/api/requests/${it.id}`, { allow: false }).catch(report);
      box.append(el("div", { className: "actions" }, approve, deny));
    }
    return box;
  }

  const questions = Array.isArray(input.questions) ? input.questions : [];
  if (state !== "pending") {
    for (const q of questions) box.append(`${q.question}\n→ ${it.meta.answers?.[q.question] ?? "(no answer)"}\n`);
    return box;
  }
  const form = el("form");
  questions.forEach((q, i) => {
    const set = el("fieldset", {}, el("legend", {}, q.question));
    for (const o of q.options || []) {
      set.append(el("label", { className: "opt" }, el("input", { type: "radio", name: `q${i}`, value: o.label }), ` ${o.label}`, o.description ? el("span", { className: "muted" }, ` — ${o.description}`) : null));
    }
    set.append(el("input", { name: `other${i}`, placeholder: "Other (overrides the choice)", ariaLabel: `Other answer for: ${q.question}` }));
    form.append(set);
  });
  const decline = el("button", { type: "button" }, "Decline");
  decline.onclick = () => api("POST", `/api/requests/${it.id}`, { allow: false, message: "The user declined to answer." }).catch(report);
  form.append(el("div", { className: "actions" }, el("button", { className: "primary", type: "submit" }, "Send answers"), decline));
  form.onsubmit = (e) => {
    e.preventDefault();
    const answers = {};
    questions.forEach((q, i) => {
      const other = form.elements[`other${i}`].value.trim();
      const picked = form.querySelector(`input[name="q${i}"]:checked`)?.value;
      if (other || picked) answers[q.question] = other || picked;
    });
    api("POST", `/api/requests/${it.id}`, { allow: true, answers }).catch(report);
  };
  box.append(form);
  return box;
}

// ---- live updates ----

function connect() {
  const es = new EventSource(`/api/events?token=${encodeURIComponent(TOKEN)}`);
  let reconnecting = false;
  es.onerror = () => (reconnecting = true);
  es.onopen = () => {
    if (!reconnecting) return;
    reconnecting = false; // events were missed while disconnected: reload everything
    loadTickets().then(() => selectedId && select(selectedId)).catch(console.error);
  };
  es.addEventListener("ticket", (e) => {
    const t = JSON.parse(e.data);
    tickets.set(t.id, t);
    renderBoard();
    if (t.id === selectedId && timeline.at(-1)?.status !== t.status) timeline.push({ status: t.status, ts: Date.now() });
    if (t.id === selectedId) {
      renderHead();
      renderItems();
    }
  });
  es.addEventListener("item", (e) => {
    const it = JSON.parse(e.data);
    if (it.ticketId !== selectedId) return;
    const i = items.findIndex((x) => x.id === it.id);
    if (i >= 0) items[i] = it;
    else items.push(it);
    if (it.kind !== "user" && it.kind !== "request") live = null; // the completed block replaces the streamed text
    renderItems();
  });
  es.addEventListener("delta", (e) => {
    const d = JSON.parse(e.data);
    if (d.ticketId !== selectedId) return;
    if (!live || live.kind !== d.kind) live = { kind: d.kind, text: "" };
    live.text += d.text;
    renderItems();
  });
}

// ---- intent forms: GitHub's issue-form schema, from the lab or the target repo ----
// A form file is repo content, so its text is set as text too. The browser's checks (required) are a
// convenience: the server checks every answer against the form again.

let forms = [];
let formId = null; // null: Blank, free text

function renderPicker() {
  const choices = [...forms.map((f) => [f.id, f.name, f.description]), [null, "Blank", "Free text, no form"]];
  const chosen = choices.find(([id]) => id === formId);
  $("pick").replaceChildren(
    ...choices.map(([id, name]) =>
      el("button", {
        type: "button",
        ariaPressed: String(id === formId),
        onclick: () => {
          formId = id;
          renderPicker();
          renderFields();
        },
      }, name),
    ),
    el("span", { className: "muted" }, chosen?.[2] ?? ""),
  );
}

function renderFields() {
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

// ---- forms ----

$("new").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  const form = forms.find((x) => x.id === formId);
  const intent = form ? { form: form.id, answers: answers(f, form) } : { prompt: f.prompt.value };
  try {
    // Not loaded yet (no selects): send none, the server uses its defaults.
    const models = f.elements["tier-build"] && Object.fromEntries(PHASES.map((p) => [p, { tier: f.elements[`tier-${p}`].value, effort: f.elements[`effort-${p}`].value }]));
    const t = await api("POST", "/api/tickets", { repo: f.repo.value, title: f.title.value, models, specFirst: f.specFirst.checked, ...intent });
    f.reset();
    f.repo.value = localStorage.getItem("repo") ?? ""; // the next ticket likely goes to the same repo
    renderFields(); // back to the form's own defaults
    tickets.set(t.id, t);
    await select(t.id);
  } catch (err) {
    report(err);
  }
};

$("followup").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api("POST", `/api/tickets/${selectedId}/messages`, { prompt: f.prompt.value });
    f.reset();
  } catch (err) {
    report(err);
  }
};

$("d-cancel").onclick = () => api("POST", `/api/tickets/${selectedId}/cancel`).catch(report);
$("d-ship").onclick = async () => {
  const t = tickets.get(selectedId);
  if (!github.get(t.id) && !confirm(`Merge ${t.branch} into ${t.baseBranch} in ${t.repo}? This changes your checkout.`)) return;
  $("d-ship").disabled = true;
  try {
    tickets.set(t.id, await api("POST", `/api/tickets/${t.id}/ship`));
    renderHead();
  } catch (err) {
    report(err);
  } finally {
    $("d-ship").disabled = false;
  }
};

// ---- tabs: the conversation, or what happened underneath ----
for (const [name, other] of [["chat", "debug"], ["debug", "chat"]]) {
  $(`tab-${name}`).onclick = () => {
    tab = name;
    $(`tab-${name}`).ariaSelected = "true";
    $(`tab-${other}`).ariaSelected = "false";
    $(name).hidden = false;
    $(other).hidden = true;
    renderItems();
  };
}

// ---- Debug: runs, timeline, tool calls, commands and skills, from items the runner recorded ----
const secs = (ms) => (ms == null ? "" : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);
const kilo = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? 0));
const clock = (ts) => new Date(ts).toLocaleTimeString();
const row = (cells, head = false) => el("tr", {}, ...cells.map((c) => el(head ? "th" : "td", {}, c)));
const table = (head, rows) => el("table", {}, el("thead", {}, row(head, true)), el("tbody", {}, ...rows.map((r) => row(r))));
const list = (values) => (values?.length ? el("span", { className: "chips" }, ...values.map((v) => el("span", {}, v))) : "none");

function renderDebug() {
  const box = $("debug");
  const runs = items.filter((it) => it.kind === "run");
  const results = new Map(items.filter((it) => it.kind === "tool_result").map((it) => [it.meta.toolUseId, it]));
  const calls = items.filter((it) => it.kind === "tool");
  const checks = items.filter((it) => it.kind === "check");
  const cost = runs.reduce((s, r) => s + (r.meta.costUsd ?? 0), 0);
  const tokens = (k) => runs.reduce((s, r) => s + (r.meta.tokens?.[k] ?? 0), 0);
  const counts = Object.entries(calls.reduce((m, c) => ((m[c.meta.tool] = (m[c.meta.tool] ?? 0) + 1), m), {})).map(([t, n]) => `${t} × ${n}`);
  const span = timeline.length > 1 ? timeline.at(-1).ts - timeline[0].ts : 0;

  box.replaceChildren(
    el("h3", {}, "Summary"),
    `${runs.length} agent run${runs.length === 1 ? "" : "s"} · ${money(cost)} · tokens ${kilo(tokens("input"))} in, ${kilo(tokens("output"))} out, ${kilo(tokens("cacheRead"))} cache read · ${calls.length} tool calls · ${secs(span)} from first to last status`,

    el("h3", {}, "Runs"),
    runs.length
      ? table(["Run", "Model", "Turns", "Tokens in / out / cache", "Cost", "Time"], runs.map((r) => {
          const m = r.meta;
          const t = m.tokens;
          const setup = el("details", {}, el("summary", {}, m.run), el("div", {}, "Session: ", el("code", {}, m.sessionId ?? "?"), m.fresh ? " (new)" : " (resumed)"),
            el("div", {}, "Tools: ", list(m.tools)), el("div", {}, "Skills: ", list(m.skills)), el("div", {}, "Slash commands: ", list(m.slashCommands)), el("div", {}, "MCP servers: ", list(m.mcpServers)));
          return [setup, `${m.tier} (${m.effort}), ${m.model}`, m.turns ?? "running", t ? `${kilo(t.input)} / ${kilo(t.output)} / ${kilo(t.cacheRead + t.cacheWrite)}` : "", m.costUsd == null ? "" : money(m.costUsd), secs(m.durationMs)];
        }))
      : "No agent runs recorded (tickets from before step 06 have none).",

    el("h3", {}, "Timeline"),
    table(["Status", "At", "For"], timeline.map((s, i) => [s.status.replace("_", " "), clock(s.ts), i < timeline.length - 1 ? secs(timeline[i + 1].ts - s.ts) : "now"])),

    el("h3", {}, `Tool calls (${calls.length})`),
    list(counts),
    calls.length
      ? table(["At", "Call", "How it was allowed", "Took", "Result"], calls.map((c) => {
          const r = results.get(c.meta.toolUseId);
          const result = r ? el("details", {}, el("summary", { className: r.meta.isError ? "err" : "" }, r.meta.isError ? "error" : "ok"), el("pre", {}, r.text || "(empty)")) : c.meta.toolUseId ? "no result yet" : "not recorded (before step 06)";
          const call = el("details", {}, el("summary", {}, c.text), el("pre", {}, JSON.stringify(c.meta.input, null, 2)));
          return [clock(c.ts), call, r?.meta.decision ?? "", r ? secs(r.ts - c.ts) : "", result];
        }))
      : "",

    el("h3", {}, "Commands run"),
    calls.some((c) => c.meta.tool === "Bash") || checks.length
      ? el("ul", {}, ...calls.filter((c) => c.meta.tool === "Bash").map((c) => el("li", {}, el("code", {}, c.meta.input.command), " (agent)")),
          ...checks.map((c) => el("li", {}, el("code", {}, c.meta.command), ` (checks, exit ${c.meta.exitCode ?? "?"})`)))
      : "none",

    el("h3", {}, "Skills used"),
    list(calls.filter((c) => c.meta.tool === "Skill").map((c) => c.meta.input.skill ?? c.text)),
  );
}

// ---- the change: loaded when opened (a diff can be large), coloured by line ----
$("d-diff").ontoggle = async () => {
  const box = $("d-diff").querySelector("pre");
  if (!$("d-diff").open) return;
  box.textContent = "Loading…";
  try {
    const { diff } = await api("GET", `/api/tickets/${selectedId}/diff`);
    box.replaceChildren(...(diff ? diff.split("\n").map((l) => el("span", { className: /^\+(?!\+\+)/.test(l) ? "add" : /^-(?!--)/.test(l) ? "del" : /^@@/.test(l) ? "hunk" : "" }, l + "\n")) : ["No changes."]));
  } catch (err) {
    box.textContent = err.message;
  }
};
$("d-close").onclick = () => {
  selectedId = null;
  $("drawer").hidden = true;
  renderBoard();
};

// ---- models: a tier and effort per phase, preset to the server's defaults (reset goes back to them) ----

const PHASES = ["spec", "plan", "build", "review"];
function renderModels({ tiers, efforts, defaults }) {
  const pick = (name, label, values, current) =>
    el("select", { name, ariaLabel: label }, ...values.map((v) => el("option", { value: v, defaultSelected: v === current, selected: v === current }, v)));
  $("model-rows").replaceChildren(...PHASES.flatMap((p) => [
    el("span", {}, p[0].toUpperCase() + p.slice(1)),
    pick(`tier-${p}`, `${p} tier`, tiers, defaults[p].tier),
    pick(`effort-${p}`, `${p} effort`, efforts, defaults[p].effort),
  ]));
  $("models").querySelector("summary").textContent = `Models: ${PHASES.map((p) => `${p} ${defaults[p].tier}`).join(", ")}`;
}

// ---- repositories: found in REPO_ROOTS on the server, or cloned from GitHub; each ticket names its own ----

let repos = [];
const repoName = (p) => repos.find((r) => r.path === p)?.name ?? p.split(/[\\/]/).pop();

function renderRepos(selected) {
  const f = $("new");
  const opt = (r) => el("option", { value: r.path, title: r.path }, r.source === "github" ? `${r.name} (GitHub)` : r.name);
  f.repo.replaceChildren(el("option", { value: "", disabled: true }, repos.length ? "Choose a repository" : "No repositories yet"), ...repos.map(opt));
  f.repo.value = repos.some((r) => r.path === selected) ? selected : "";
  const filter = $("repo-filter");
  const shown = filter.value;
  filter.replaceChildren(el("option", { value: "" }, "All repositories"), ...repos.map(opt));
  filter.value = shown;
}

async function loadRepos() {
  const { repos: list, selected, roots } = await api("GET", "/api/repos");
  repos = list;
  renderRepos(localStorage.getItem("repo") ?? selected);
  $("repo-hint").textContent = repos.length ? "" : `No git repositories in ${roots.join(", ") || "REPO_ROOTS"}: add one from GitHub, or set REPO_ROOTS.`;
  await loadForms();
}

// A repo can bring its own intent forms (docs/agentic/templates), so they follow the chosen repo.
async function loadForms() {
  const repo = $("new").repo.value;
  if (!repo) return;
  const { forms: list, errors } = await api("GET", `/api/intent-forms?repo=${encodeURIComponent(repo)}`);
  forms = list;
  if (!forms.some((f) => f.id === formId)) formId = (forms.find((f) => f.id === "feature") ?? forms[0])?.id ?? null;
  renderPicker();
  renderFields();
  $("form-errors").hidden = !errors.length;
  $("form-errors").textContent = errors.length ? `Some intent forms couldn't be read: ${errors.join("; ")}` : "";
}

$("new").repo.onchange = () => {
  localStorage.setItem("repo", $("new").repo.value);
  loadForms().catch(report);
};

$("clone").onclick = async () => {
  const input = $("new").github;
  const button = $("clone");
  button.disabled = true;
  button.textContent = "Cloning…";
  try {
    const repo = await api("POST", "/api/repos", { github: input.value });
    input.value = "";
    localStorage.setItem("repo", repo.path);
    await loadRepos();
  } catch (err) {
    report(err);
  } finally {
    button.disabled = false;
    button.textContent = "Add from GitHub";
  }
};

$("repo-filter").onchange = () => renderBoard();

connect();
loadTickets().catch(report);
api("GET", "/api/models").then(renderModels).catch(report);
renderPicker();
renderFields();
loadRepos().catch(report);
