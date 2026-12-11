import { $, api, el, report } from "./dom.js";
import { state } from "./state.js";

// A tier and effort per phase, preset to the server's defaults (reset goes back to them). The phases are the
// server's (the core's build and the features'), in their order.
let PHASES = [];

function renderModels({ tiers, efforts, defaults }) {
  PHASES = state.phases = Object.keys(defaults);
  const pick = (name, label, values, current) =>
    el("select", { name, ariaLabel: label }, ...values.map((v) => el("option", { value: v, defaultSelected: v === current, selected: v === current }, v)));
  $("model-rows").replaceChildren(...PHASES.flatMap((p) => [
    el("span", {}, p[0].toUpperCase() + p.slice(1)),
    pick(`tier-${p}`, `${p} tier`, tiers, defaults[p].tier),
    pick(`effort-${p}`, `${p} effort`, efforts, defaults[p].effort),
  ]));
  $("models").querySelector("summary").textContent = `Models: ${PHASES.map((p) => `${p} ${defaults[p].tier}`).join(", ")}`;
}

/** The new-ticket form's choices. Not loaded yet (no selects): none, the server uses its defaults. */
export const chosenModels = (f) =>
  f.elements["tier-build"] && Object.fromEntries(PHASES.map((p) => [p, { tier: f.elements[`tier-${p}`].value, effort: f.elements[`effort-${p}`].value }]));

export const loadModels = () => api("GET", "/api/models").then(renderModels, report);
