import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { baseRef, cloneGitHub, fetchClone, findRepos, listRepos, parseGitHub, repoRoots, resolveRepo, type RepoSettings } from "../src/features/tickets/repos.ts";
import { createWorktree, reviewDiff } from "../src/worktree.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const commit = (repo: string, file: string, text: string) => {
  fs.writeFileSync(path.join(repo, file), text);
  git(repo, "add", "-A");
  git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", file);
};
function newRepo(dir: string, withCommit = true): string {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  if (withCommit) commit(dir, "README.md", "hi\n");
  return dir;
}
const tmp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-repos-")));

test("findRepos: git repos a few levels down; not inside one, not in node_modules or hidden folders, not worktrees", () => {
  const root = tmp();
  const a = newRepo(path.join(root, "a"));
  const deep = newRepo(path.join(root, "work", "team", "b"));
  newRepo(path.join(root, "a", "nested")); // inside a repo: a submodule or vendored copy, not a project of its own
  newRepo(path.join(root, "x", "node_modules", "dep"));
  newRepo(path.join(root, ".cache", "c"));
  newRepo(path.join(root, "too", "deep", "down", "d"));
  git(a, "worktree", "add", "-q", path.join(root, "wt"), "-b", "w"); // its .git is a file
  assert.deepEqual(findRepos([root]), [a, deep]);
});

test("repoRoots: ~ is your home; folders that don't exist are left out", () => {
  const home = os.homedir();
  assert.deepEqual(repoRoots(`~,${path.join(home, "no-such-folder-lab")}`), [fs.realpathSync.native(home)]);
});

test("resolveRepo: only repos in the roots, the clones or TARGET_REPO, with a commit", () => {
  const root = tmp();
  const elsewhere = tmp();
  const s: RepoSettings = { roots: [path.join(root, "projects")], clones: path.join(root, "clones"), extra: [newRepo(path.join(elsewhere, "target"))] };
  const ok = newRepo(path.join(root, "projects", "ok"));
  assert.equal(resolveRepo(path.join(root, "projects", "x", "..", "ok"), s), ok);
  assert.equal(resolveRepo(s.extra[0], s), s.extra[0], "TARGET_REPO, even outside the roots");
  assert.throws(() => resolveRepo(newRepo(path.join(elsewhere, "other")), s), /outside the folders the lab may use/);
  assert.throws(() => resolveRepo(os.homedir(), s), /outside/);
  fs.mkdirSync(path.join(root, "projects", "plain"));
  assert.throws(() => resolveRepo(path.join(root, "projects", "plain"), s), /not a git repository/);
  assert.throws(() => resolveRepo(newRepo(path.join(root, "projects", "empty"), false), s), /no commit yet/);
  assert.throws(() => resolveRepo(path.join(root, "projects", "nope"), s), /There is no folder/);
  assert.throws(() => resolveRepo(undefined, s), /Choose a repository/);
});

test("parseGitHub: owner/name or a github.com link; nothing else is cloned", () => {
  for (const input of ["octo/repo", "https://github.com/octo/repo", "https://github.com/octo/repo.git", "github.com/octo/repo/", "git@github.com:octo/repo.git"])
    assert.deepEqual(parseGitHub(input), { owner: "octo", name: "repo" }, input);
  assert.deepEqual(parseGitHub("my-org/my.repo_2"), { owner: "my-org", name: "my.repo_2" });
  for (const input of ["octo", "octo/repo/tree/main", "https://gitlab.com/octo/repo", "https://evil.example/github.com/octo/repo", "octo/..", "../etc/passwd", "file:///tmp/x", "-oops/x", "octo/-x", "--upload-pack=x/y"])
    assert.equal(parseGitHub(input), null, input);
});

test("cloneGitHub refuses anything that isn't a GitHub repo before running anything", async () => {
  const s: RepoSettings = { roots: [], clones: path.join(tmp(), "clones"), extra: [] };
  await assert.rejects(cloneGitHub("https://evil.example/x/y", s), /Not a GitHub repository/);
  assert.ok(!fs.existsSync(s.clones));
});

test("a clone: branch from GitHub's default branch, fetched first; the review diff is measured from there", () => {
  const root = tmp();
  const upstream = newRepo(path.join(root, "upstream")); // stands in for GitHub
  const s: RepoSettings = { roots: [], clones: path.join(root, "clones"), extra: [] };
  const clone = path.join(s.clones, "octo", "repo");
  git(root, "clone", "-q", upstream, clone);
  assert.equal(baseRef(clone, s), "refs/remotes/origin/HEAD");
  assert.equal(baseRef(upstream, s), "HEAD", "a local repo: its own current commit, as before");
  assert.deepEqual(listRepos(s), [{ path: fs.realpathSync.native(clone), name: "octo/repo", source: "github" }]);

  commit(upstream, "new.md", "someone else's change\n"); // GitHub moved on since the clone
  fetchClone(clone, s);
  const { worktree } = createWorktree(clone, path.join(root, "wts"), "t-1", "Fix", baseRef(clone, s));
  assert.ok(fs.existsSync(path.join(worktree, "new.md")), "the ticket starts from what's on GitHub now");
  fs.writeFileSync(path.join(worktree, "README.md"), "fixed\n");
  const diff = reviewDiff(clone, worktree, baseRef(clone, s));
  assert.match(diff, /\+fixed/);
  assert.doesNotMatch(diff, /new\.md/, "upstream's change isn't the ticket's");
});
