import { $, api, el, report, stylesheet } from "../core/dom.js";
import { registerHead } from "../core/drawer.js";

// Issues: for a repo on GitHub, the new-ticket dialog offers its open issues. Picking one fills the request with
// the issue as the server renders it (you can still edit it), and the ticket is linked: the server comments on
// the issue and the PR closes it.

stylesheet("/css/features/issues.css");
const f = $("new");
const pick = el("select", { name: "issue", ariaLabel: "Start from a GitHub issue" });
pick.dataset.option = ""; // sent with the ticket (forms.js)
const row = el("div", { id: "issue-row", hidden: true }, pick);
$("repo-row").after(row);

async function load() {
  const repo = f.repo.value;
  row.hidden = true;
  pick.replaceChildren(); // another repo's issue number must not go with the ticket, even while this one loads
  if (!repo) return;
  try {
    const { github, issues } = await api("GET", `/api/issues?repo=${encodeURIComponent(repo)}`);
    if (f.repo.value !== repo || !github) return; // the repo changed meanwhile, or it isn't on GitHub
    pick.replaceChildren(
      el("option", { value: "" }, issues.length ? `Start from an issue in ${github}…` : `No open issues in ${github}`),
      ...issues.map((i) => el("option", { value: String(i.number) }, `#${i.number} ${i.title}`)),
    );
    pick.disabled = !issues.length;
    row.hidden = false;
  } catch (err) {
    report(err);
  }
}

pick.onchange = async () => {
  if (!pick.value) return;
  try {
    const issue = await api("GET", `/api/issues/${pick.value}?repo=${encodeURIComponent(f.repo.value)}`);
    // Filed through an issue form: the server's match, filled in. Otherwise free text in Blank.
    f.dispatchEvent(new CustomEvent("prefill", { detail: { title: issue.title, prompt: issue.request, form: issue.prefill?.form, answers: issue.prefill?.answers, appendix: issue.appendix } }));
  } catch (err) {
    pick.value = "";
    report(err);
  }
};

f.repo.addEventListener("change", load);
// Picking another form yourself is another request: the ticket is no longer that issue's (no comment, no Closes).
$("pick").addEventListener("click", (e) => e.target.closest("button") && (pick.value = ""));
$("new-open").addEventListener("click", load);

// The drawer links the ticket's issue.
registerHead((t) => (t.issue ? [el("a", { href: t.issue.url, target: "_blank", rel: "noopener noreferrer", title: "The issue this ticket came from" }, `${t.issue.repo}#${t.issue.number} ↗`)] : []));
