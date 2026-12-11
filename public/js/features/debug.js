import { $, el, money, stylesheet } from "../core/dom.js";
import { registerItem, registerTab } from "../core/drawer.js";
import { state } from "../core/state.js";

// The Debug tab: runs, timeline, tool calls, commands and skills, from items the runner recorded.
stylesheet("/css/features/debug.css");

// Recorded for this tab only, not shown in the conversation.
registerItem("tool_result", null);
registerItem("run", null);

// The detail's timeline grows as statuses arrive live.
$("drawer").addEventListener("ticket", ({ detail: t }) => {
  const timeline = state.detail?.timeline;
  if (timeline && timeline.at(-1)?.status !== t.status) timeline.push({ status: t.status, ts: Date.now() });
});

const secs = (ms) => (ms == null ? "" : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);
const kilo = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? 0));
const clock = (ts) => new Date(ts).toLocaleTimeString();
const row = (cells, head = false) => el("tr", {}, ...cells.map((c) => el(head ? "th" : "td", {}, c)));
const table = (head, rows) => el("table", {}, el("thead", {}, row(head, true)), el("tbody", {}, ...rows.map((r) => row(r))));
const list = (values) => (values?.length ? el("span", { className: "chips" }, ...values.map((v) => el("span", {}, v))) : "none");

function renderDebug() {
  const { items } = state;
  const timeline = state.detail?.timeline ?? [];
  const runs = items.filter((it) => it.kind === "run");
  const results = new Map(items.filter((it) => it.kind === "tool_result").map((it) => [it.meta.toolUseId, it]));
  const calls = items.filter((it) => it.kind === "tool");
  const checks = items.filter((it) => it.kind === "check");
  const cost = runs.reduce((s, r) => s + (r.meta.costUsd ?? 0), 0);
  const tokens = (k) => runs.reduce((s, r) => s + (r.meta.tokens?.[k] ?? 0), 0);
  const counts = Object.entries(calls.reduce((m, c) => ((m[c.meta.tool] = (m[c.meta.tool] ?? 0) + 1), m), {})).map(([t, n]) => `${t} × ${n}`);
  const span = timeline.length > 1 ? timeline.at(-1).ts - timeline[0].ts : 0;

  $("debug").replaceChildren(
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
    table(["Status", "At", "For"], timeline.map((s, i) => [state.statuses[s.status]?.label ?? s.status, clock(s.ts), i < timeline.length - 1 ? secs(timeline[i + 1].ts - s.ts) : "now"])),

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

registerTab("debug", "Debug", renderDebug);
