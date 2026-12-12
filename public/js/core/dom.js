// Everything the agent produces is untrusted (it can echo repo files, web pages, prompt injections),
// and this page can approve shell commands. So agent text is set via textContent, never as HTML, with one
// exception: md() (markdown.js) renders Markdown through DOMPurify, which keeps only formatting tags and https links.

export const $ = (id) => document.getElementById(id);

/** A feature's own stylesheet: it brings it, the page doesn't list it. */
export const stylesheet = (href) => document.head.append(el("link", { rel: "stylesheet", href }));

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c != null) node.append(c instanceof Node ? c : String(c));
  return node;
}

// The server prints http://localhost:PORT/#token=…; keep the token and drop it from the address bar.
// localStorage is per origin (port included), so a dev server an agent starts on another port can't read it.
const fromLink = new URLSearchParams(location.hash.slice(1)).get("token");
if (fromLink) {
  localStorage.setItem("token", fromLink);
  history.replaceState(null, "", location.pathname);
}
export const TOKEN = localStorage.getItem("token") ?? "";

export async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { "X-SDLCopilot-Token": TOKEN, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

export const report = (err) => alert(err.message);
export const money = (n) => `$${(n || 0).toFixed(2)}`;
