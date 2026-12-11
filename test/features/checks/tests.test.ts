import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { changesTest, TEST_PATTERNS } from "../../../src/features/checks/tests.ts";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-tests-")));

test("changesTest: test folders and the usual test names, case-sensitive; only Edit and Write", () => {
  const is = (f: string, tool = "Edit") => changesTest(tool, { file_path: path.join(root, f) }, root, TEST_PATTERNS);
  for (const f of ["test/a.ts", "src/test/kotlin/A.kt", "a/__tests__/b.js", "spec/x_spec.rb", "a/b.test.ts", "a/b.spec.js", "pkg/b_test.go", "x/FooTest.kt", "x/FooTests.java", "x/FooIT.java", "lib/test_utils.py"])
    assert.ok(is(f), f);
  for (const f of ["src/latest.ts", "contest.go", "src/attest.rb", "docs/testing.md", "src/Testing.kt"]) assert.ok(!is(f), f);
  assert.ok(!is("test/a.ts", "Read"), "reading a test is fine");
  assert.ok(!changesTest("Edit", { file_path: "/elsewhere/test/a.ts" }, root, TEST_PATTERNS), "outside the worktree: decide's business, not this rule's");
});
