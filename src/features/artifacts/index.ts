import path from "node:path";
import type { FeatureFactory } from "../../core/feature.ts";
import { relativeInside } from "../../core/permissions.ts";
import type { Store, Ticket } from "../../core/store.ts";
import { ARTIFACTS_ROOT, artifactDir, recordArtifacts, type Section } from "./artifacts.ts";

/** True when an Edit or Write would change the audit trail: the server writes it, so the agent asks first. */
export function writesAudit(tool: string, input: Record<string, unknown>, worktree: string): boolean {
  if ((tool !== "Edit" && tool !== "Write") || typeof input.file_path !== "string") return false;
  const rel = relativeInside(input.file_path, worktree);
  // Lowercase because macOS file systems are case-insensitive.
  return rel !== null && (rel.toLowerCase() + path.sep).startsWith(ARTIFACTS_ROOT.toLowerCase() + path.sep);
}

/**
 * Step 03d: each ticket's audit trail, rendered from the database and committed to its branch at every milestone.
 * The files come from the features (Feature.artifacts) plus intent.md and approvals.md. `record` is for tests.
 */
export const artifacts = ({ record = recordArtifacts as (store: Store, ticketId: string, milestone: string, sections: Section[]) => unknown } = {}): FeatureFactory => (core) => ({
  name: "artifacts",
  decide: ({ tool, input, ticket }) => (writesAudit(tool, input, ticket.worktree) ? { ask: "", how: "asked you" } : undefined),
  /** Where a ticket's trail is, for others to point at (ship's PR text). */
  api: { dir: (t: Ticket) => artifactDir(t) },
  on: {
    milestone(ticketId, name) {
      // The audit trail must never take a ticket down: a failure to record becomes a visible error card.
      try {
        record(core.store, ticketId, name, core.sections());
      } catch (err) {
        core.addItem(ticketId, { kind: "error", text: `Could not record the audit artifacts: ${err instanceof Error ? err.message : err}`, meta: {} });
      }
    },
  },
});
