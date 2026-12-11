import fs from "node:fs";
import path from "node:path";
import type { FeatureFactory } from "../../core/feature.ts";
import type { Ticket } from "../../core/store.ts";
import { readInstructions } from "./instructions.ts";
import { buildSkills } from "./skills.ts";

export interface ContextSettings {
  /** The commit a ticket's branch started from: its instructions and skills are read there, not from the worktree. */
  baseOf: (ticket: Ticket) => string;
  /** Where each ticket's copy of the repo's skills is built (a plugin folder per ticket). */
  dir: string;
}

/**
 * Step 07: each agent session gets the repo's CLAUDE.md (with its @imports) as its system prompt, and the repo's
 * skills as a plugin. No settings are loaded: they would bring the repo's allow rules, hooks and MCP servers.
 */
export const context = ({ baseOf, dir }: ContextSettings): FeatureFactory => () => ({
  name: "context",
  session({ ticket }) {
    const base = baseOf(ticket);
    const plugin = path.join(dir, ticket.id);
    const skills = buildSkills(ticket.worktree, base, plugin);
    const instructions = readInstructions(ticket.worktree, base)?.text;
    return { instructions, ...(skills.length && { skills, plugins: [{ type: "local" as const, path: plugin }], tools: ["Skill"] }) };
  },
  on: {
    // The copy is rebuilt for every run, so a settled run's can go.
    settled: (ticketId) => fs.rmSync(path.join(dir, ticketId), { recursive: true, force: true }),
  },
});
