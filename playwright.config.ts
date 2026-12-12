import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

// End-to-end: the real server (fake agent, fake gh) and the real page in Chromium. npm run e2e.
const PORT = 3499;
process.env.E2E_DIR ??= path.join(os.tmpdir(), "agentic-sdlc-lab-e2e");

export default defineConfig({
  testDir: "test/e2e",
  workers: 1, // one server, one database: the tests share the board
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  webServer: {
    command: "node test/e2e/serve.ts",
    url: `http://localhost:${PORT}/`,
    env: { E2E_DIR: process.env.E2E_DIR, E2E_PORT: String(PORT) },
    reuseExistingServer: false,
  },
});
