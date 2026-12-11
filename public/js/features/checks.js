import { el, money, stylesheet } from "../core/dom.js";
import { registerItem } from "../core/drawer.js";
import { md } from "../core/markdown.js";

// What the agreed checks said about the change.
stylesheet("/css/features/checks.css");

registerItem("check", (it) => {
  const { command, passed, exitCode, timedOut, durationMs, fixRound } = it.meta;
  const verdict = passed ? "Checks passed" : timedOut ? "Checks timed out" : `Checks failed (exit ${exitCode ?? "?"})`;
  const after = fixRound ? ` · after fix ${fixRound}` : "";
  return el(
    "div",
    { className: `item check ${passed ? "pass" : "fail"}` },
    el("strong", {}, verdict),
    ` · ${(durationMs / 1000).toFixed(1)}s${after}\n`,
    el("code", {}, command),
    el("details", { open: !passed }, el("summary", {}, "output"), el("pre", {}, it.text || "(no output)")),
  );
});
