import { $, api, el, report, stylesheet } from "../core/dom.js";
import { registerItem } from "../core/drawer.js";
import { md } from "../core/markdown.js";
import { state } from "../core/state.js";

// The spec and the plan: approve, or send back with feedback (the server's gates feature).
stylesheet("/css/features/gates.css");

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
  // Sending it back needs a reason: say so at the box, instead of the server's error.
  revise.onclick = () => {
    if (note.value.trim()) return send(false);
    note.setCustomValidity("Say what to change");
    note.reportValidity();
  };
  note.oninput = () => note.setCustomValidity("");
  if (cmd) box.append(el("label", { className: "cmd-label" }, el("strong", {}, "Checks"), " run after every build, sandboxed (empty: none)", cmd));
  // The feedback sits with the buttons, in the bar that stays in view: after a long spec it was out of sight.
  box.append(el("div", { className: "actions" }, note, approve, revise));
  return box;
}

// The document repeats the agent's last message: the conversation shows it once, as the document.
registerItem("spec", renderDoc, { repeatsAssistant: true });
registerItem("plan", renderDoc, { repeatsAssistant: true });
