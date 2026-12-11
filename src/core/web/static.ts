import fs from "node:fs";
import path from "node:path";
import type { Routes } from "../http.ts";

const PUBLIC = path.join(import.meta.dirname, "..", "..", "..", "public");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
// Defense in depth: even if agent text slipped into the DOM as HTML, inline scripts would not run.
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

/**
 * The page and its scripts and styles. Exact paths only, listed from the files that exist at startup: no URL is
 * ever joined onto a folder, so none can reach outside public/.
 */
export function staticFiles(): Routes {
  const files: Record<string, string> = {
    "/": "index.html",
    // Markdown for the drawer (step 06): marked turns it into HTML, DOMPurify keeps only what the page allows.
    "/vendor/marked.js": "../node_modules/marked/lib/marked.umd.js",
    "/vendor/purify.js": "../node_modules/dompurify/dist/purify.js",
  };
  for (const dir of ["", "js", "css"]) {
    const abs = path.join(PUBLIC, dir);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs)) if (/^[\w-]+\.(js|css)$/.test(f)) files[`/${dir ? `${dir}/` : ""}${f}`] = path.join(dir, f);
  }
  return {
    routes: Object.entries(files).map(([url, file]) => ({
      method: "GET" as const,
      path: url,
      handle: ({ res }) => {
        res.writeHead(200, { "Content-Type": TYPES[path.extname(file)], "Content-Security-Policy": CSP });
        res.end(fs.readFileSync(path.join(PUBLIC, file)));
      },
    })),
  };
}
