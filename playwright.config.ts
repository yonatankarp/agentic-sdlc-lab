import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

// End-to-end: the real server and page in Chromium. npm run e2e.
// - "lab": a fake agent (no SDK), for the page's flows;
// - "real-sdk": the real Agent SDK, tools, check sandbox and git; only the model is fake (test/e2e/fake-model.ts).
const servers = { lab: 3499, "real-sdk": 3498 };
const dirOf = (name: string) => path.join(os.tmpdir(), `agentic-sdlc-lab-e2e-${name}`);

export default defineConfig({
  testDir: "test/e2e",
  workers: 1, // one server per project, one database: the tests share the board
  use: { trace: "retain-on-failure" },
  projects: Object.entries(servers).map(([name, port]) => ({
    name,
    testMatch: name === "lab" ? "lab.spec.ts" : "real-sdk.spec.ts",
    use: { baseURL: `http://localhost:${port}` },
  })),
  webServer: Object.entries(servers).map(([name, port]) => ({
    command: "node test/e2e/serve.ts",
    url: `http://localhost:${port}/`,
    env: { E2E_DIR: dirOf(name), E2E_PORT: String(port), ...(name === "real-sdk" && { E2E_MODEL: "1" }) },
    reuseExistingServer: false,
  })),
});
