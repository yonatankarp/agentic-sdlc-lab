import path from "node:path";
import { relativeInside } from "../../core/permissions.ts";

/**
 * What counts as a test, matched against the path inside the worktree with / separators: test folders, and the
 * usual names (a.test.ts, a_spec.rb, b_test.go, FooTest.kt, test_x.py). Case-sensitive on purpose: FooTest.kt
 * is a test, latest.ts isn't. TEST_PATTERNS (comma-separated regular expressions) replaces the list.
 */
export const TEST_PATTERNS = [
  /(^|\/)(test|tests|__tests__|spec|specs)\//,
  /[._-](test|spec)s?\.[^/.]+$/,
  /[a-z0-9](Test|Tests|Spec|IT)\.[^/.]+$/,
  /(^|\/)test_[^/]*\.py$/,
];

/** True when a fix run's Edit or Write would change a test: then it asks you, so a fix can't make a check pass by weakening it. */
export function changesTest(tool: string, input: Record<string, unknown>, worktree: string, patterns: RegExp[]): boolean {
  if (tool !== "Edit" && tool !== "Write") return false;
  const p = input.file_path;
  if (typeof p !== "string") return false;
  const rel = relativeInside(p, worktree);
  return rel !== null && patterns.some((re) => re.test(rel.split(path.sep).join("/")));
}
