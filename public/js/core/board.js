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

// Lanes you folded stay folded across reloads.
const folded = new Set(JSON.parse(localStorage.getItem("folded-lanes") ?? "[]"));
const fold = (repo) => {
  folded.has(repo) ? folded.delete(repo) : folded.add(repo);
  localStorage.setItem("folded-lanes", JSON.stringify([...folded]));
  renderBoard();
};

function card(t) {
  const c = el(
    "div",
    { className: `card${t.id === state.selectedId ? " selected" : ""}`, tabIndex: 0, role: "button" },
    el("div", {}, pill(t)),
    el("div", { className: "title" }, t.title),
    el("div", { className: "meta" }, steps(t), ago(t.createdAt), el("span", { className: "cost" }, money(t.costUsd))),
  );
  c.onclick = () => select(t.id);
  c.onkeydown = (e) => {
    if (e.key === "Enter") select(t.id); // a block body: returning false would cancel every other key (Tab)
  };
  return c;
}

/** The status columns across, one swimlane per repo (like a Jira board's swimlanes by project). */
export function renderBoard() {
  const board = $("board");
  const only = $("repo-filter").value; // "": every repo
  const sorted = [...state.tickets.values()].filter((t) => !only || t.repo === only).sort((a, b) => b.createdAt - a.createdAt);
  const colClass = (name) => `col${name === "Needs you" ? " col-needs" : ""}`;
  const count = (n) => el("span", { className: "count" }, n || "");
  // The column titles once, at the top, with each column's total.
  const head = el("div", { className: "lane-row board-head" },
    ...state.columns.map((name) => el("h2", { className: colClass(name) }, name, count(sorted.filter((t) => status(t).column === name).length))));
  const repos = [...new Set(sorted.map((t) => t.repo))].sort((a, b) => repoName(a).localeCompare(repoName(b)));
  const lanes = repos.map((repo) => {
    const mine = sorted.filter((t) => t.repo === repo);
    const open = !folded.has(repo);
    const waiting = mine.filter((t) => status(t).column === "Needs you").length;
    const toggle = el("button", { className: "lane-toggle", type: "button", ariaExpanded: String(open), title: repo },
      el("span", { className: "chevron", ariaHidden: "true" }, "▸"), repoName(repo), count(mine.length),
      waiting ? el("span", { className: "lane-needs" }, `${waiting} need${waiting === 1 ? "s" : ""} you`) : "");
    toggle.onclick = () => fold(repo);
    const lane = el("section", { className: "lane", ariaLabel: repoName(repo) }, el("h3", {}, toggle));
    if (open) {
      lane.append(el("div", { className: "lane-row" }, ...state.columns.map((name) => {
        const here = mine.filter((t) => status(t).column === name);
        return el("div", { className: colClass(name), role: "group", ariaLabel: `${name}: ${here.length}` }, ...here.map(card));
      })));
    }
    return lane;
  });
  board.replaceChildren(head, ...(lanes.length ? lanes : [el("div", { className: "empty" }, "No tickets yet. Start one with New ticket.")]));
}

export async function loadTickets() {
  const data = await api("GET", "/api/tickets");
  state.tickets.clear();
  for (const t of data.tickets) state.tickets.set(t.id, t);
  renderBoard();
}
