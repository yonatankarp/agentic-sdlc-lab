import { el } from "./dom.js";

// marked makes HTML, DOMPurify keeps formatting only (both loaded as classic scripts before the modules).
// No images (one could load a URL that carries data out; the CSP blocks them too), no raw HTML elements beyond
// formatting, links only to https and opened in a new tab. Returned as DOM nodes, never assigned as innerHTML.
const MD = {
  ALLOWED_TAGS: ["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "del", "code", "pre", "blockquote", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "a"],
  ALLOWED_ATTR: ["href", "title", "start", "align"],
  ALLOWED_URI_REGEXP: /^https:\/\//i,
  RETURN_DOM_FRAGMENT: true,
};
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") Object.assign(node, { target: "_blank", rel: "noopener noreferrer" });
});
export const md = (text) => el("div", { className: "md" }, DOMPurify.sanitize(marked.parse(text ?? "", { gfm: true, async: false }), MD));
