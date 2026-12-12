import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

// Everything real but the model: the Agent SDK and its CLI, the agent's tools and canUseTool, the check sandbox,
// git, the push. The model is test/e2e/fake-model.ts. One ticket, from the dialog to an open pull request.
const dir = path.join(os.tmpdir(), "agentic-sdlc-lab-e2e-real-sdk"); // playwright.config.ts

test("a ticket runs on the real SDK: its sandboxed Bash runs unasked, its Write edits the worktree, the sandboxed check passes, the branch is pushed", async ({ page }) => {
  test.setTimeout(120_000); // the SDK's CLI starts once per run: spec, plan, build, review
  const title = `Fix add on the real SDK ${Math.random().toString(36).slice(2, 7)}`; // the board is shared across runs
  await page.goto(`/#token=${fs.readFileSync(path.join(dir, "token"), "utf8")}`);
  await page.getByRole("button", { name: "New ticket" }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/intent-forms")),
    dialog.getByLabel("Repository", { exact: true }).selectOption({ label: "demo" }),
  ]);
  await dialog.getByRole("button", { name: "Blank" }).click();
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByLabel("Intent").fill("add() subtracts; it should add.");
  await dialog.getByRole("button", { name: "Create ticket" }).click();

  await page.getByRole("button", { name: "Approve and plan" }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Approve and build" }).click({ timeout: 60_000 });
  const card = page.locator(".card", { hasText: title });
  await expect(card).toContainText("PR open", { timeout: 90_000 });

  await expect(page.locator(".item.check.pass")).toContainText("Checks passed"); // node, in the real sandbox, with the installed dependency
  await expect(page.locator(".item.setup").last()).toContainText("Installed dependencies");
  const branch = execFileSync("git", ["for-each-ref", "--sort=-committerdate", "--count=1", "--format=%(refname:short)", "refs/heads/agent/"], { cwd: path.join(dir, "github.git"), encoding: "utf8" }).trim();
  const pushed = execFileSync("git", ["show", `${branch}:math.js`], { cwd: path.join(dir, "github.git"), encoding: "utf8" });
  expect(pushed).toBe("export const add = (a, b) => a + b;\n"); // the SDK's Write tool, committed and pushed
  // Its Bash ran in the sandbox without asking you: the file it wrote is pushed, and no request came up.
  expect(execFileSync("git", ["show", `${branch}:ran.txt`], { cwd: path.join(dir, "github.git"), encoding: "utf8" })).toBe("sandboxed\n");
  await expect(page.locator(".item.request")).toHaveCount(0);
});
