import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

// Retakes the README's screenshots (docs/images/*.png): npm run screenshots. The e2e server with its fake agent and
// gh, a demo repo and a temp data folder: no API calls, no GitHub, nothing of yours.
export default defineConfig({
  testDir: "test/e2e",
  testMatch: "screenshots.spec.ts",
  workers: 1,
  use: { baseURL: "http://localhost:3497", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "light" },
  webServer: {
    command: "node test/e2e/serve.ts",
    url: "http://localhost:3497/",
    env: { E2E_DIR: path.join(os.tmpdir(), "sdlcopilot-screenshots"), E2E_PORT: "3497" },
    reuseExistingServer: false,
  },
});
