import { $, api, el, money } from "./dom.js";
import { select } from "./drawer.js";
import { repoName, state, status } from "./state.js";

/** The status table's label, in its colour. */
export const pill = (t) => el("span", { className: `pill tone-${status(t).tone ?? "neutral"}` }, status(t).label ?? t.status);

// spec → plan → build → review → ship: done, current, still to come. The phases, then the steps statuses add
// after them (ship), as the server lists them.
const allSteps = () => [...new Set([...state.phases, ...Object.values(state.statuses).map((s) => s.step).filter((s) => s && s !== "finished")])];
const stepOf = (t, all) => (status(t).step === "finished" ? all.length : all.indexOf(status(t).step ?? t.phase));
export function steps(t) {
  const all = allSteps();
  const now = stepOf(t, all);
  return el("span", { className: `steps tone-${status(t).tone}`, title: `Step: ${all[now] ?? "finished"}`, ariaHidden: "true" },
    ...all.map((_, i) => el("i", { className: i < now ? "done" : i === now ? "now" : "" })));
}

export const ago = (ts) => {
  const m = Math.round((Date.now() - ts) / 60_000);
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

export function renderBoard() {
  const board = $("board");
  board.replaceChildren();
  const only = $("repo-filter").value; // "": every repo
  const sorted = [...state.tickets.values()].filter((t) => !only || t.repo === only).sort((a, b) => b.createdAt - a.createdAt);
  for (const name of state.columns) {
    const mine = sorted.filter((t) => status(t).column === name);
    const col = el("section", { className: `column${name === "Needs you" ? " col-needs" : ""}`, ariaLabel: `${name}: ${mine.length}` },
      el("h2", {}, name, el("span", { className: "count" }, mine.length || "")));
    for (const t of mine) {
      const card = el(
        "div",
        { className: `card${t.id === state.selectedId ? " selected" : ""}`, tabIndex: 0, role: "button" },
        el("div", {}, pill(t)),
        el("div", { className: "title" }, t.title),
        el("div", { className: "meta" }, steps(t), `${repoName(t.repo)} · ${ago(t.createdAt)}`, el("span", { className: "cost" }, money(t.costUsd))),
      );
      card.onclick = () => select(t.id);
      card.onkeydown = (e) => {
        if (e.key === "Enter") select(t.id); // a block body: returning false would cancel every other key (Tab)
      };
      col.append(card);
    }
    if (!mine.length) col.append(el("div", { className: "empty" }, "Nothing here"));
    board.append(col);
  }
}

export async function loadTickets() {
  const data = await api("GET", "/api/tickets");
  state.tickets.clear();
  for (const t of data.tickets) state.tickets.set(t.id, t);
  renderBoard();
}
