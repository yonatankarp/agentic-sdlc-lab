/** What the reviewer judges against: the approved spec (or the request when there was none) and the plan. */
export interface Handoff {
  spec?: string;
  request: string;
  plan: string;
}


/** The reviewer's findings. Blocking ones go back to the build; suggestions are only written down. */
export interface Finding {
  severity: "blocking" | "suggestion";
  file: string;
  title: string;
  detail: string;
}
export interface ReviewOutput {
  summary: string;
  findings: Finding[];
}
export const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "Two or three sentences: does the change do what the spec and plan say?" },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: { type: "string", enum: ["blocking", "suggestion"] },
          file: { type: "string", description: "Path in the repository, or an empty string if it's about the change as a whole" },
          title: { type: "string", description: "One line" },
          detail: { type: "string", description: "What is wrong, why it matters, and what would fix it" },
        },
        required: ["severity", "file", "title", "detail"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "findings"],
  additionalProperties: false,
};
/**
 * The reviewer starts fresh, like the build: the documents and the diff, nothing from the conversations that
 * produced them. A reviewer who watched the build would share its blind spots.
 */
export function reviewPrompt(h: Handoff, diff: string, checkCommand: string): string {
  const source = h.spec ? "spec" : "request";
  const checks = checkCommand ? `The agreed checks (\`${checkCommand}\`) pass.` : "No automatic checks were agreed for this ticket.";
  return `You are reviewing a change before it counts as done. You did not write it. Compare it with the ${source} and the plan below, read the surrounding code where you need to, and report findings. You can't change anything.

Blocking: the change misses or breaks something the ${source} requires (an acceptance criterion, an error case), departs from the plan without reason, has a bug or a security problem, or lacks a test the plan named. Suggestion: anything that would be better but isn't wrong. No findings is a fine answer: don't invent problems, and don't report style the codebase doesn't already follow.

${checks}

<${source}>
${h.spec ?? h.request}
</${source}>

<plan>
${h.plan}
</plan>

<diff>
${diff}
</diff>`;
}

/** The blocking findings, sent back to the build's session. */
export function reviewFixPrompt(findings: Finding[]): string {
  const list = findings.map((f, i) => `${i + 1}. ${f.title}${f.file ? ` (${f.file})` : ""}\n   ${f.detail}`).join("\n");
  return `A reviewer checked your change against the spec and plan and found blocking problems:

${list}

Fix them, then summarize what you changed. If you believe a finding is wrong, don't change code for it: say which and why in your summary. Changing a test asks the human first.`;
}

/** A review as Markdown: the card's text and review.md's sections. */
export function renderReview(r: ReviewOutput): string {
  if (!r.findings.length) return `${r.summary}\n\nNo findings.`;
  const line = (f: Finding) => `- **${f.title}**${f.file ? ` (\`${f.file}\`)` : ""}: ${f.detail}`;
  const group = (sev: Finding["severity"], title: string) => {
    const fs = r.findings.filter((f) => f.severity === sev);
    return fs.length ? `\n\n### ${title}\n\n${fs.map(line).join("\n")}` : "";
  };
  return `${r.summary}${group("blocking", "Blocking")}${group("suggestion", "Suggestions")}`;
}