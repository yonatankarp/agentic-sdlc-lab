import { $, api, el, money } from "./dom.js";
import { select } from "./drawer.js";
import { repoName } from "./repos.js";
import { state, status } from "./state.js";

export function renderBoard() {
  const board = $("board");
  board.replaceChildren();
  const only = $("repo-filter").value; // "": every repo
  const sorted = [...state.tickets.values()].filter((t) => !only || t.repo === only).sort((a, b) => b.createdAt - a.createdAt);
  for (const name of state.columns) {
    const col = el("section", { className: "column" }, el("h2", {}, name));
    for (const t of sorted.filter((t) => status(t).column === name)) {
      const card = el(
        "div",
        { className: `card${t.id === state.selectedId ? " selected" : ""}`, tabIndex: 0, role: "button" },
        el("div", { className: "title" }, t.title),
        el("div", { className: `sub${status(t).column === "Needs you" ? " needs" : ""}` }, `${repoName(t.repo)} · ${t.models[t.phase].tier} · ${t.phase} · ${t.status} · ${money(t.costUsd)}`),
      );
      card.onclick = () => select(t.id);
      card.onkeydown = (e) => e.key === "Enter" && select(t.id);
      col.append(card);
    }
    board.append(col);
  }
}

export async function loadTickets() {
  const data = await api("GET", "/api/tickets");
  state.tickets.clear();
  for (const t of data.tickets) state.tickets.set(t.id, t);
  renderBoard();
}
