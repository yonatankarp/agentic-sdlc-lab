import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// The rule of step 06f, checked on every import (like ArchUnit): the core names no feature, and a feature names
// only the core and its own files. Only the composition roots (src/server.ts, public/js/main.js) list features.

const ROOT = path.join(import.meta.dirname, "..", "..");

function files(dir: string, ext: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []);
}

/** Each relative import of a file, as a path from the repo root, with / separators. */
function imports(file: string): string[] {
  const src = fs.readFileSync(path.join(ROOT, file), "utf8");
  return [...src.matchAll(/(?:import|from)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)].map((m) => path.join(path.dirname(file), m[1]).split(path.sep).join("/"));
}

function broken(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const file of files(dir, ext)) {
    const f = file.split(path.sep).join("/");
    const feature = f.match(new RegExp(`^${dir}/features/([^/.]+)`))?.[1];
    for (const to of imports(file)) {
      const target = to.match(new RegExp(`^${dir}/features/([^/.]+)`))?.[1];
      if (!target) continue; // the core, or outside src
      if (f.startsWith(`${dir}/core/`)) out.push(`${f} (core) imports ${to}`);
      else if (feature && target !== feature) out.push(`${f} (${feature}) imports ${to}`);
    }
  }
  return out;
}

test("server: the core imports no feature; a feature imports only the core and itself", () => {
  assert.deepEqual(broken("src", ".ts"), []);
  assert.ok(files("src/features", ".ts").length > 10, "the check found the features");
});

test("page: the same rule for public/js", () => {
  assert.deepEqual(broken("public/js", ".js"), []);
  assert.ok(files("public/js/features", ".js").length >= 5, "the check found the features");
});
