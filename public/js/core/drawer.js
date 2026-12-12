import { pill, renderBoard } from "./board.js";
import { $, api, el, money, report } from "./dom.js";
import { md } from "./markdown.js";
import { repoName, state, status } from "./state.js";

// The ticket drawer. Features plug in through three small registries instead of editing this file:
// item cards (registerItem), tabs next to the conversation (registerTab), parts of the head (registerHead).
// A card that waits for your decision carries the class "decision": it is pinned above the conversation.

const cards = new Map(); // item kind → render(item), or null: recorded, not shown in the conversation
const tabs = [{ id: "chat", render: renderConversation }];
const heads = []; // (ticket) → nodes, shown before Cancel
let tab = "chat";

const repeats = new Set(); // item kinds that repeat the agent's last message (a document): it is shown once
/** render(item) → node; null: recorded, not shown. `repeatsAssistant`: the item's text is the message before it. */
export const registerItem = (kind, render, { repeatsAssistant = false } = {}) => (cards.set(kind, render), repeatsAssistant && repeats.add(kind));
export const registerHead = (render) => heads.push(render);

/** A tab and its panel, after the conversation. */
export function registerTab(id, label, render) {
  tabs.push({ id, render });
  $("tabs").append(el("button", { type: "button", role: "tab", id: `tab-${id}`, ariaSelected: "false", onclick: () => show(id) }, label));
  $("chat").after(el("div", { id, role: "tabpanel", hidden: true }));
  $(id).setAttribute("aria-labelledby", `tab-${id}`);
  $(`tab-${id}`).setAttribute("aria-controls", id);
}

function show(id) {
  tab = id;
  for (const t of tabs) {
    $(`tab-${t.id}`).ariaSelected = String(t.id === id);
    $(t.id).hidden = t.id !== id;
  }
  renderItems();
}
$("tab-chat").onclick = () => show("chat");

export async function select(id) {
  state.selectedId = id;
  state.live = null;
  const data = await api("GET", `/api/tickets/${id}`);
  state.tickets.set(id, data.ticket);
  state.detail = data;
  state.items = data.items;
  $("drawer").hidden = false;
  $("drawer").dispatchEvent(new Event("select")); // features reset their parts (ship closes the diff)
  renderBoard();
  renderHead();
  renderItems();
}

export function renderHead() {
  const t = state.tickets.get(state.selectedId);
  if (!t) return;
  $("d-title").textContent = t.title;
  const m = t.models[t.phase];
  $("d-sub").replaceChildren(pill(t), el("span", { title: t.repo }, repoName(t.repo)), el("code", { title: "Branch" }, t.branch),
    el("span", {}, `${t.phase} · ${m.tier} (${m.model})`), el("span", { className: "cost" }, money(t.costUsd)));
  $("d-actions").replaceChildren(...heads.flatMap((h) => h(t)));
  $("d-cancel").hidden = !status(t).cancellable;
  for (const c of $("followup").elements) c.disabled = !status(t).followUp;
  const { followUp, column } = status(t);
  $("followup").prompt.placeholder = followUp ? "Follow up (resumes the same session)"
    : column === "Needs you" ? "Answer the card above first"
    : column === "Queued" || column === "Running" ? "Follow-ups open when the run stops"
    : "This ticket is closed";
}

/** The open tab, from state. */
export function renderItems() {
  tabs.find((t) => t.id === tab).render();
}

function renderConversation() {
  const box = $("items");
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const chat = state.items.filter((it) => cards.get(it.kind) !== null);
  // A document card repeats the agent's last message, so that message is not shown twice.
  const shown = chat.filter((it, i) => !(it.kind === "assistant" && repeats.has(chat[i + 1]?.kind) && chat[i + 1].text === it.text));
  const nodes = shown.map((it) => (cards.get(it.kind) ?? plain)(it));
  const t = state.tickets.get(state.selectedId);
  const pinned = nodes.filter((n) => n.classList.contains("decision"));
  // Waiting for you with nothing to approve (checks or review failed): say what you can do.
  if (!pinned.length && t && status(t).column === "Needs you" && status(t).followUp) {
    pinned.push(el("div", { className: "decision hint" }, el("strong", {}, status(t).label), " · reply below to send the agent back to work, or cancel."));
  }
  $("decision").replaceChildren(...pinned);
  box.replaceChildren(...nodes.filter((n) => !pinned.includes(n)));
  // Streamed text is hidden from screen readers: the finished item replaces it and is read once.
  if (state.live) box.append(el("div", { className: `item ${state.live.kind} live`, ariaHidden: "true" }, state.live.text));
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

// The conversation's own cards: messages, tool calls, results and errors.
function plain(it) {
  const ran = it.meta.model ? ` · ${it.meta.tier} (${it.meta.effort}), ${it.meta.model}` : "";
  const suffix = it.kind === "result" || it.kind === "error" ? `\n\n${money(it.meta.costUsd)} · ${it.meta.turns ?? "?"} turns${ran}` : "";
  return el("div", { className: `item ${it.kind}` }, it.text + suffix);
}
registerItem("tool", (it) =>
  el("details", { className: "item tool" }, el("summary", {}, it.text), el("pre", {}, JSON.stringify(it.meta.input, null, 2))));
for (const kind of ["user", "assistant", "thinking"]) registerItem(kind, (it) => el("div", { className: `item ${it.kind}` }, md(it.text)));

$("followup").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api("POST", `/api/tickets/${state.selectedId}/messages`, { prompt: f.prompt.value });
    f.reset();
  } catch (err) {
    report(err);
  }
};
// Enter sends, Shift+Enter is a new line (not while an input method is composing a character).
$("followup").prompt.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("followup").requestSubmit();
  }
};
$("d-cancel").onclick = () => api("POST", `/api/tickets/${state.selectedId}/cancel`).catch(report);
$("d-close").onclick = () => {
  state.selectedId = null;
  $("drawer").hidden = true;
  renderBoard();
};
