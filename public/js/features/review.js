import { el, money, stylesheet } from "../core/dom.js";
import { registerItem } from "../core/drawer.js";
import { md } from "../core/markdown.js";

stylesheet("/css/features/review.css");

// The reviewer's findings: blocking ones went back to the build (or, past the last round, wait for you).
registerItem("review", (it) => {
  const { round, blocking, costUsd, turns, tier, effort, model } = it.meta;
  const verdict = blocking ? `Review ${round}: ${blocking} blocking` : `Review ${round}: passed`;
  return el(
    "div",
    { className: `item review ${blocking ? "fail" : "pass"}` },
    el("strong", {}, verdict),
    md(it.text),
    `${money(costUsd)} · ${turns ?? "?"} turns · ${tier} (${effort}), ${model}`,
  );
});
