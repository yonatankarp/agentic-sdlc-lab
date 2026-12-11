import { randomUUID } from "node:crypto";
import type { PermissionResult, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { Core, Job, NewItem } from "./core.ts";

/** How the Debug tab names a run: its phase, or which fix or review round it is. */
export function runLabel(job: Job, phase: string): string {
  if (phase === "review") return `review, round ${job.reviewRound + 1}`;
  if (!job.fix) return phase;
  return job.reviewRound ? `fix after review ${job.reviewRound}` : `fix after checks, round ${job.fixRound}`;
}

/**
 * The Debug tab's record of one run: one `run` item, written when the SDK's init arrives (what the run could use)
 * and overwritten at its result (what it took), and how each tool call was allowed (tools the SDK allows itself,
 * like Read, never ask).
 */
export function startRecording(core: Core, ticketId: string, meta: Record<string, unknown>, sessionCostBefore: number) {
  const decisions = new Map<string, string>();
  const runId = randomUUID();
  const save = () => core.addItem(ticketId, { kind: "run", text: String(meta.run), meta }, runId);
  return {
    /** Wraps a permission decision: remembers it under the call's id, passes it on unchanged. */
    decided: (toolUseId: string, how: string) => (r: PermissionResult) => (decisions.set(toolUseId, r.behavior === "allow" ? how : `${how}: denied`), r),

    /** Each SDK message, before its items are stored. */
    onMessage(msg: SDKMessage): void {
      if (msg.type === "system" && msg.subtype === "init") {
        Object.assign(meta, { sessionId: msg.session_id, tools: msg.tools, skills: msg.skills, slashCommands: msg.slash_commands, mcpServers: (msg.mcp_servers ?? []).map((s) => s.name), sdkModel: msg.model });
        save();
      }
      if (msg.type === "result") {
        const u = msg.usage as any;
        Object.assign(meta, {
          // total_cost_usd counts the whole session: the run's own cost is what it added.
          subtype: msg.subtype, turns: msg.num_turns, durationMs: msg.duration_ms, apiMs: msg.duration_api_ms, costUsd: msg.total_cost_usd - sessionCostBefore,
          tokens: { input: u?.input_tokens ?? 0, output: u?.output_tokens ?? 0, cacheRead: u?.cache_read_input_tokens ?? 0, cacheWrite: u?.cache_creation_input_tokens ?? 0 },
        });
        save();
      }
    },

    /** A tool's result learns how its call was allowed. */
    label(item: NewItem): void {
      if (item.kind === "tool_result") item.meta.decision = decisions.get(String(item.meta.toolUseId)) ?? "not asked (the SDK allows it)";
    },
  };
}
