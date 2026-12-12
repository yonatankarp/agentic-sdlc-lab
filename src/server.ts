import { query } from "@anthropic-ai/claude-agent-sdk";
import { startServer } from "./app.ts";
import { gh } from "./core/git.ts";

// The lab as you run it: the real agent, your gh login, checks in the sandbox. The settings come from the environment.
try {
  await startServer({ env: process.env, query, gh });
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
