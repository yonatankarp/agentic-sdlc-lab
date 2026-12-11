import { $, api, el, report, stylesheet } from "../core/dom.js";
import { registerHead, registerItem, renderHead } from "../core/drawer.js";
import { state, status } from "../core/state.js";

// Ship: a PR when the repo's origin is on GitHub (the detail's `github`), otherwise a merge into its branch.
// And the change itself, loaded when opened (a diff can be large), coloured by line.
stylesheet("/css/features/ship.css");
$("chat").prepend(el("details", { id: "d-diff" }, el("summary", {}, "Changes"), el("pre")));

const prLink = (url, text = url) => (/^https:\/\/github\.com\//.test(url ?? "") ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text) : null);

registerHead((t) => {
  const github = state.detail?.github;
  const nodes = [prLink(t.prUrl, "Pull request ↗")].filter(Boolean);
  if (!status(t).shippable) return nodes;
  const ship = el("button", { type: "button" }, github ? (t.status === "ship_failed" ? "Retry pull request" : "Open pull request") : `Merge into ${t.baseBranch ?? "its branch"}`);
  ship.onclick = async () => {
    if (!github && !confirm(`Merge ${t.branch} into ${t.baseBranch} in ${t.repo}? This changes your checkout.`)) return;
    ship.disabled = true;
    try {
      state.tickets.set(t.id, await api("POST", `/api/tickets/${t.id}/ship`));
      renderHead();
    } catch (err) {
      report(err);
    } finally {
      ship.disabled = false;
    }
  };
  return [...nodes, ship];
});

registerItem("ship", (it) => el("div", { className: "item ship" }, it.text, ...(it.meta.url ? [" ", prLink(it.meta.url) ?? it.meta.url] : [])));

$("drawer").addEventListener("select", () => ($("d-diff").open = false));
$("d-diff").ontoggle = async () => {
  const box = $("d-diff").querySelector("pre");
  if (!$("d-diff").open) return;
  box.textContent = "Loading…";
  try {
    const { diff } = await api("GET", `/api/tickets/${state.selectedId}/diff`);
    box.replaceChildren(...(diff ? diff.split("\n").map((l) => el("span", { className: /^\+(?!\+\+)/.test(l) ? "add" : /^-(?!--)/.test(l) ? "del" : /^@@/.test(l) ? "hunk" : "" }, l + "\n")) : ["No changes."]));
  } catch (err) {
    box.textContent = err.message;
  }
};
