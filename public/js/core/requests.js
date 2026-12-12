import { api, el, report } from "./dom.js";
import { registerItem } from "./drawer.js";

// The agent's tool requests and questions, which wait for your answer (the core's ask, on the server).

function renderRequest(it) {
  const { tool, input, state: reqState } = it.meta;
  const isQuestion = tool === "AskUserQuestion";
  // A question is the agent asking, not a warning; only a command waiting for approval gets the warning colour.
  const box = el("div", { className: `item request${isQuestion ? " question" : ""}${reqState === "pending" ? " pending" : ""}` });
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
  // One question at a time, as Claude's apps ask them: Next (or picking a single choice) moves on, the last one sends.
  box.classList.add("decision");
  const form = el("form");
  const sets = questions.map((q, i) => {
    const set = el("fieldset", { hidden: i > 0 },
      el("legend", {}, questions.length > 1 ? el("span", { className: "muted" }, `${i + 1} of ${questions.length} · `) : null, q.question,
        q.multiSelect ? el("span", { className: "muted" }, " (choose any)") : null));
    for (const o of q.options || []) {
      const input = el("input", { type: q.multiSelect ? "checkbox" : "radio", name: `q${i}`, value: o.label });
      if (!q.multiSelect) input.onchange = () => i < questions.length - 1 && go(i + 1);
      set.append(el("label", { className: "opt" }, input, ` ${o.label}`, o.description ? el("span", { className: "muted" }, ` — ${o.description}`) : null));
    }
    set.append(el("input", { name: `other${i}`, placeholder: "Other (overrides the choice)", ariaLabel: `Other answer for: ${q.question}` }));
    return set;
  });
  let step = 0;
  const back = el("button", { type: "button", hidden: true }, "Back");
  const next = el("button", { className: "primary", type: "submit" }, questions.length > 1 ? "Next" : "Send answer");
  const decline = el("button", { type: "button" }, "Decline");
  function go(i) {
    step = i;
    sets.forEach((set, j) => (set.hidden = j !== i));
    back.hidden = i === 0;
    next.textContent = i < questions.length - 1 ? "Next" : questions.length > 1 ? "Send answers" : "Send answer";
    sets[i].querySelector("input")?.focus();
  }
  back.onclick = () => go(step - 1);
  decline.onclick = () => api("POST", `/api/requests/${it.id}`, { allow: false, message: "The user declined to answer." }).catch(report);
  form.append(...sets, el("div", { className: "actions" }, back, next, decline));
  form.onsubmit = (e) => {
    e.preventDefault();
    if (step < questions.length - 1) return go(step + 1); // Next, or Enter in "Other"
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
