import { api, el, report } from "./dom.js";
import { registerItem } from "./drawer.js";

// The agent's tool requests and questions, which wait for your answer (the core's ask, on the server).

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
    const set = el("fieldset", {}, el("legend", {}, q.question, q.multiSelect ? el("span", { className: "muted" }, " (choose any)") : null));
    for (const o of q.options || []) {
      set.append(el("label", { className: "opt" }, el("input", { type: q.multiSelect ? "checkbox" : "radio", name: `q${i}`, value: o.label }), ` ${o.label}`, o.description ? el("span", { className: "muted" }, ` — ${o.description}`) : null));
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
      // A multi-select question takes several: the labels, comma-separated (as Claude Code sends them).
      const picked = [...form.querySelectorAll(`input[name="q${i}"]:checked`)].map((c) => c.value).join(", ");
      if (other || picked) answers[q.question] = other || picked;
    });
    api("POST", `/api/requests/${it.id}`, { allow: true, answers }).catch(report);
  };
  box.append(form);
  return box;
}

registerItem("request", renderRequest);
