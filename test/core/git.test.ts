import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGitHub } from "../../src/core/git.ts";

test("parseGitHub: owner/name or a github.com link; nothing else is cloned", () => {
  for (const input of ["octo/repo", "https://github.com/octo/repo", "https://github.com/octo/repo.git", "github.com/octo/repo/", "git@github.com:octo/repo.git"])
    assert.deepEqual(parseGitHub(input), { owner: "octo", name: "repo" }, input);
  assert.deepEqual(parseGitHub("my-org/my.repo_2"), { owner: "my-org", name: "my.repo_2" });
  for (const input of ["octo", "octo/repo/tree/main", "https://gitlab.com/octo/repo", "https://evil.example/github.com/octo/repo", "octo/..", "../etc/passwd", "file:///tmp/x", "-oops/x", "octo/-x", "--upload-pack=x/y"])
    assert.equal(parseGitHub(input), null, input);
});
