import { renderBoard } from "./board.js";
import { $, api, el, money, report } from "./dom.js";
import { md } from "./markdown.js";
import { state, status } from "./state.js";

// The ticket drawer. Features plug in through three small registries instead of editing this file:
// item cards (registerItem), tabs next to the conversation (registerTab), parts of the head (registerHead).

const cards = new Map(); // item kind → render(item), or null: recorded, not shown in the conversation
const tabs = [{ id: "chat", render: renderConversation }];
const heads = []; // (ticket) → nodes, shown before Cancel
let tab = "chat";

export const registerItem = (kind, render) => cards.set(kind, render);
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
  $("d-sub").textContent = `${t.repo} · ${t.phase} · ${t.status} · ${t.models[t.phase].tier} (${t.models[t.phase].model}) · ${t.branch} · ${money(t.costUsd)}`;
  $("d-actions").replaceChildren(...heads.flatMap((h) => h(t)));
  $("d-cancel").hidden = !status(t).cancellable;
  for (const c of $("followup").elements) c.disabled = !status(t).followUp;
}

/** The open tab, from state. */
export function renderItems() {
  tabs.find((t) => t.id === tab).render();
}

function renderConversation() {
  const box = $("items");
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const chat = state.items.filter((it) => cards.get(it.kind) !== null);
  // The plan card repeats the agent's last message, so that message is not shown twice.
  const shown = chat.filter((it, i) => !(it.kind === "assistant" && ["spec", "plan"].includes(chat[i + 1]?.kind) && chat[i + 1].text === it.text));
  box.replaceChildren(...shown.map((it) => (cards.get(it.kind) ?? plain)(it)));
  if (state.live) box.append(el("div", { className: `item ${state.live.kind} live` }, state.live.text));
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

// The conversation's own cards: messages, tool calls, results and errors.
function plain(it) {
  const ran = it.meta.model ? ` · ${it.meta.tier} (${it.meta.effort}), ${it.meta.model}` : "";
  const suffix = it.kind === "result" || it.kind === "error" ? `\n\n${money(it.meta.costUsd)} · ${it.meta.turns ?? "?"} turns${ran}` : "";
  return el("div", { className: `item ${it.kind}` }, it.text + suffix);
}
registerItem("tool", (it) =>
  el("div", { className: "item tool" }, it.text, el("details", {}, el("summary", {}, "input"), el("pre", {}, JSON.stringify(it.meta.input, null, 2)))));
for (const kind of ["assistant", "thinking"]) registerItem(kind, (it) => el("div", { className: `item ${it.kind}` }, md(it.text)));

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
$("d-cancel").onclick = () => api("POST", `/api/tickets/${state.selectedId}/cancel`).catch(report);
$("d-close").onclick = () => {
  state.selectedId = null;
  $("drawer").hidden = true;
  renderBoard();
};
