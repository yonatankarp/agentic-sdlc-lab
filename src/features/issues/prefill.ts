/** The parts of an intent form (the tickets feature's) that a prefill reads. */
export interface PrefillField { type: string; id?: string; attributes: { label?: string; render?: string; options?: unknown[] } }
export interface PrefillForm { id: string; body: PrefillField[] }
export type Answers = Record<string, string | string[]>;
export interface Prefill { form: string; answers: Answers }

/** Takes off the code fence GitHub puts around a `render` field, only when the whole text is one fenced block. */
export function unfence(text: string): string {
  const lines = text.trim().split("\n");
  if (lines.length < 2) return text;
  const open = /^(`{3,})[^`]*$/.exec(lines[0]);
  if (!open) return text;
  const n = open[1].length;
  const closes = (l: string) => {
    const m = /^ {0,3}(`+)\s*$/.exec(l);
    return !!m && m[1].length >= n;
  };
  if (!closes(lines.at(-1)!)) return text;
  const inner = lines.slice(1, -1);
  if (inner.some(closes)) return text;
  return inner.join("\n");
}

/** The intent form whose fields have every section's label, filled in from the sections; null: none. */
export function prefillFrom(forms: PrefillForm[], sections: { label: string; text: string }[] | null): Prefill | null {
  if (!sections?.length) return null;
  const key = (s = "") => s.trim().toLowerCase();
  const fieldsOf = (f: PrefillForm) => f.body.filter((x) => x.type !== "markdown");
  const form = forms.find((f) => sections.every((s) => fieldsOf(f).some((x) => key(x.attributes.label) === key(s.label))));
  if (!form) return null;
  const answers: Answers = {};
  for (const x of fieldsOf(form)) {
    const value = sections.find((s) => key(s.label) === key(x.attributes.label))?.text ?? "";
    if (x.type === "checkboxes") {
      const checked = new Set([...value.matchAll(/^- \[[xX]\] (.+)$/gm)].map((m) => m[1].trim()));
      const labels = (x.attributes.options ?? []).map((o) => (o as { label: string }).label);
      answers[x.id!] = labels.filter((l) => checked.has(l));
    } else if (x.type === "dropdown") {
      const picked = value.split(",").map((v) => v.trim());
      answers[x.id!] = (x.attributes.options as string[]).filter((o) => picked.includes(o));
    } else if (x.type === "textarea" && x.attributes.render) {
      answers[x.id!] = unfence(value);
    } else answers[x.id!] = value;
  }
  return { form: form.id, answers };
}
