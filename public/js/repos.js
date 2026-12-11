import { renderBoard } from "./board.js";
import { $, api, el, report } from "./dom.js";
import { loadForms } from "./forms.js";

// Repositories: found in REPO_ROOTS on the server, or cloned from GitHub; each ticket names its own.

let repos = [];
export const repoName = (p) => repos.find((r) => r.path === p)?.name ?? p.split(/[\\/]/).pop();

function renderRepos(selected) {
  const f = $("new");
  const opt = (r) => el("option", { value: r.path, title: r.path }, r.source === "github" ? `${r.name} (GitHub)` : r.name);
  f.repo.replaceChildren(el("option", { value: "", disabled: true }, repos.length ? "Choose a repository" : "No repositories yet"), ...repos.map(opt));
  f.repo.value = repos.some((r) => r.path === selected) ? selected : "";
  const filter = $("repo-filter");
  const shown = filter.value;
  filter.replaceChildren(el("option", { value: "" }, "All repositories"), ...repos.map(opt));
  filter.value = shown;
}

export async function loadRepos() {
  const { repos: list, selected, roots } = await api("GET", "/api/repos");
  repos = list;
  renderRepos(localStorage.getItem("repo") ?? selected);
  $("repo-hint").textContent = repos.length ? "" : `No git repositories in ${roots.join(", ") || "REPO_ROOTS"}: add one from GitHub, or set REPO_ROOTS.`;
  await formsFor();
}

// The chosen repo's forms; a repo the server refuses (no commit yet…) says why next to the picker, not in an alert.
const formsFor = () =>
  loadForms().then(() => $("repo-hint").classList.remove("needs"), (err) => {
    const repo = $("new").repo.value;
    $("repo-hint").textContent = err.message.replace(repo, repoName(repo));
    $("repo-hint").classList.add("needs");
  });

$("new").repo.onchange = () => {
  localStorage.setItem("repo", $("new").repo.value);
  $("repo-hint").textContent = "";
  formsFor();
};

$("clone").onclick = async () => {
  const input = $("new").github;
  const button = $("clone");
  button.disabled = true;
  button.textContent = "Cloning…";
  try {
    const repo = await api("POST", "/api/repos", { github: input.value });
    input.value = "";
    localStorage.setItem("repo", repo.path);
    await loadRepos();
  } catch (err) {
    report(err);
  } finally {
    button.disabled = false;
    button.textContent = "Add from GitHub";
  }
};

$("repo-filter").onchange = () => renderBoard();
