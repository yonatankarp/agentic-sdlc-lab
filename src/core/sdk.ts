import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { NewItem } from "./feature.ts";

// What the SDK's messages become: stored items (the conversation), and streamed text (the live view).

/** Completed content blocks become stored items. Partial deltas are not stored (see toDelta). */
export function toItems(msg: SDKMessage): NewItem[] {
  if (msg.type === "assistant") {
    const out: NewItem[] = [];
    for (const block of msg.message.content as any[]) {
      if (block.type === "text" && block.text) out.push({ kind: "assistant", text: block.text, meta: {} });
      else if (block.type === "thinking" && block.thinking) out.push({ kind: "thinking", text: block.thinking, meta: {} });
      // AskUserQuestion shows up as a request item instead, StructuredOutput as the plan.
      else if (block.type === "tool_use" && block.name !== "AskUserQuestion" && block.name !== "StructuredOutput")
        out.push({ kind: "tool", text: describe(block.name, block.input), meta: { tool: block.name, input: block.input, toolUseId: block.id } });
    }
    return out;
  }
  // What each tool returned (for the Debug tab), cut: a Read of a big file would fill the database.
  if (msg.type === "user" && Array.isArray(msg.message.content)) {
    return (msg.message.content as any[])
      .filter((b) => b.type === "tool_result")
      .map((b) => {
        const text = typeof b.content === "string" ? b.content : Array.isArray(b.content) ? b.content.map((c: any) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n") : "";
        return { kind: "tool_result" as const, text: text.length > 8000 ? `${text.slice(0, 8000)}\n[cut: ${text.length} characters in all]` : text, meta: { toolUseId: b.tool_use_id, isError: !!b.is_error } };
      });
  }
  if (msg.type === "result") {
    const meta = { costUsd: msg.total_cost_usd, turns: msg.num_turns };
    return msg.subtype === "success"
      ? [{ kind: "result", text: "Completed.", meta }] // msg.result repeats the last assistant text, which is already shown
      : [{ kind: "error", text: `${msg.subtype}: ${msg.errors?.join("; ") || "no details"}`, meta }];
  }
  return [];
}

/** Token-by-token text for the live view. Sent over SSE only, never written to the database. */
export function toDelta(msg: SDKMessage): { kind: "assistant" | "thinking"; text: string } | null {
  if (msg.type !== "stream_event") return null;
  const ev = msg.event as any;
  if (ev.type !== "content_block_delta") return null;
  if (ev.delta?.type === "text_delta") return { kind: "assistant", text: ev.delta.text };
  if (ev.delta?.type === "thinking_delta") return { kind: "thinking", text: ev.delta.thinking };
  return null;
}

export function describe(tool: string, input: any): string {
  if (tool === "AskUserQuestion") {
    const qs = Array.isArray(input?.questions) ? input.questions : [];
    return qs.map((q: any) => q?.question).filter(Boolean).join(" / ") || "The agent has a question";
  }
  const detail = input?.command ?? input?.file_path ?? input?.pattern ?? input?.path ?? "";
  return detail ? `${tool}: ${String(detail).slice(0, 200)}` : tool;
}
