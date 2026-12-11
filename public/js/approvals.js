import { $, api, el, report, stylesheet } from "./dom.js";
import { registerItem } from "./drawer.js";
import { md } from "./markdown.js";
import { state } from "./state.js";

// Your answers: the spec and the plan (approve or send back), the agent's tool requests and questions.
stylesheet("/css/approvals.css");

// A new ticket starts with the spec unless you untick it (the server's gates feature reads specFirst).
$("new").querySelector(".dialog-foot").prepend(el("label", { title: "Agree on the requirements (what and why) before the implementation plan (how). Untick for small fixes." },
  el("input", { type: "checkbox", name: "specFirst", checked: true, defaultChecked: true }), " Spec first"));

// The spec (what and why) and the plan (how) get the same review card; only the plan carries the checks.
function renderDoc(it) {
  const isPlan = it.kind === "plan";
  const { state: docState, feedback } = it.meta;
  const box = el("div", { className: `item ${it.kind}` }, el("strong", {}, isPlan ? "Plan" : "Spec"), ` (${docState.replace("_", " ")})\n\n`, md(it.text));
  if (feedback) box.append(`\n\nReviewer: ${feedback}`);
  const command = it.meta.checkCommand ?? "";
  if (docState !== "pending" || state.tickets.get(it.ticketId)?.status !== `${it.kind}_review`) {
    if (isPlan) box.append("\n\n", el("strong", {}, "Checks: "), command ? el("code", {}, command) : "none");
    return box;
  }
  // The agent proposed it; you approve it, as is or edited. It runs without asking, in the sandbox.
  box.classList.add("decision");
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

function renderRequest(it) {
  const { tool, input, state: reqState } = it.meta;
  const box = el("div", { className: "item request" });
  const isQuestion = tool === "AskUserQuestion";
  box.append(el("strong", {}, isQuestion ? "Question" : `Approve ${tool}?`), ` (${reqState})\n`);
  if (it.meta.why) box.append(`${it.meta.why}.\n`);

  if (!isQuestion) {
    box.append(el("pre", {}, tool === "Bash" ? input.command : JSON.stringify(input, null, 2)));
    if (reqState === "pending") {
      box.classList.add("decision");
      const approve = el("button", { className: "primary", type: "button" }, "Approve");
      const deny = el("button", { type: "button" }, "Deny");
      approve.onclick = () => api("POST", `/api/requests/${it.id}`, { allow: true }).catch(report);
      deny.onclick = () => api("POST", `/api/requests/${it.id}`, { allow: false }).catch(report);
      box.append(el("div", { className: "actions" }, approve, deny));
    }
    return box;
  }

  const questions = Array.isArray(input.questions) ? input.questions : [];
  if (reqState !== "pending") {
    for (const q of questions) box.append(`${q.question}\n→ ${it.meta.answers?.[q.question] ?? "(no answer)"}\n`);
    return box;
  }
  box.classList.add("decision");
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

registerItem("spec", renderDoc);
registerItem("plan", renderDoc);
registerItem("request", renderRequest);
