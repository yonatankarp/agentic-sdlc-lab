import { el, money, stylesheet } from "./dom.js";
import { registerItem } from "./drawer.js";
import { md } from "./markdown.js";

// What the checks and the reviewer said about the change.
stylesheet("/css/checks.css");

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

// The reviewer's findings: blocking ones went back to the build (or, past the last round, wait for you).
registerItem("review", (it) => {
  const { round, blocking, costUsd, turns, tier, effort, model } = it.meta;
  const verdict = blocking ? `Review ${round}: ${blocking} blocking` : `Review ${round}: passed`;
  return el(
    "div",
    { className: `item check ${blocking ? "fail" : "pass"}` },
    el("strong", {}, verdict),
    md(it.text),
    `${money(costUsd)} · ${turns ?? "?"} turns · ${tier} (${effort}), ${model}`,
  );
});
