import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The core loop through the real page: a ticket made in the dialog goes spec → plan → build → review → PR.
const dir = path.join(os.tmpdir(), "agentic-sdlc-lab-e2e-lab"); // playwright.config.ts
const ghCalls = (): string[][] => fs.readFileSync(path.join(dir, "gh-calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

async function openDialog(page: Page) {
  await page.goto(`/#token=${fs.readFileSync(path.join(dir, "token"), "utf8")}`);
  await page.getByRole("button", { name: "New ticket" }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  // The repo's forms and issues load after it's picked; a form clicked before would be replaced.
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/intent-forms")),
    page.waitForResponse((r) => r.url().includes("/api/issues?")),
    dialog.getByLabel("Repository", { exact: true }).selectOption({ label: "demo" }),
  ]);
  return dialog;
}

const card = (page: Page, title: string) => page.locator(".card", { hasText: title });
// The tests share one board: a title of its own per run finds this run's card.
const unique = (title: string) => `${title} ${Math.random().toString(36).slice(2, 7)}`;

test("Blank, spec first: approve the spec and the plan, the ticket ends as an open PR; its change, its record, a follow-up", async ({ page }) => {
  const title = unique("Fix add from Blank");
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Blank" }).click();
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByLabel("Intent").fill("add() subtracts; it should add.");
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  await expect(dialog).toBeHidden(); // created: the dialog closes and the drawer opens on the ticket
  // The repo has a package-lock.json: its dependencies are installed into the worktree before the agent starts.
  await expect(page.locator(".item.setup").last()).toHaveText("Installed dependencies: npm ci --ignore-scripts --no-audit --no-fund");

  await page.getByRole("button", { name: "Approve and plan" }).click();
  await page.getByRole("button", { name: "Approve and build" }).click();
  await expect(card(page, title)).toContainText("PR open", { timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Pull request ↗" })).toHaveAttribute("href", "https://github.com/octo/demo/pull/1");

  // The change, loaded when opened; the Debug tab's record of the runs.
  await page.getByText("Changes", { exact: true }).click();
  await expect(page.locator("#d-diff pre")).toContainText("+export const add = (a, b) => a + b;");
  await page.getByRole("tab", { name: "Debug" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("build");
  await page.getByRole("tab", { name: "Conversation" }).click();

  // A follow-up resumes the session; its commits go to the same pull request.
  await page.getByLabel("Follow-up message").fill("[also] add sub() too.");
  await page.getByLabel("Follow-up message").press("Enter"); // Enter sends
  await expect(page.locator("#items")).toContainText("Pushed the new commits to the pull request.", { timeout: 20_000 });
});

test("Request changes on the spec: the feedback goes back, and the revised spec comes up for approval", async ({ page }) => {
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Blank" }).click();
  await dialog.getByLabel("Intent").fill("add() subtracts.");
  await dialog.getByRole("button", { name: "Create ticket" }).click();

  // After a long spec, the feedback box is in view next to the buttons, without scrolling.
  await expect(page.getByLabel("Spec feedback")).toBeInViewport();
  // Sent back with no reason: the box asks for one, and nothing goes to the server.
  page.on("dialog", (d) => { throw new Error(`Unexpected alert: ${d.message()}`); });
  await page.getByRole("button", { name: "Request changes" }).click();
  await expect(page.getByLabel("Spec feedback")).toBeFocused();
  expect(await page.getByLabel("Spec feedback").evaluate((t: HTMLTextAreaElement) => t.validationMessage)).toBe("Say what to change");

  await page.getByLabel("Spec feedback").fill("Shorter, please");
  await page.getByRole("button", { name: "Request changes" }).click();
  await expect(page.locator(".item.spec.decision")).toContainText("add() subtracts (revised).");
  await expect(page.getByRole("button", { name: "Approve and plan" })).toHaveCount(1); // only the revision waits
});

test("the agent's requests: approve a command, answer a question, and the build goes on", async ({ page }) => {
  const title = unique("Fix add, asking first");
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Blank" }).click();
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByLabel("Intent").fill("[asks] add() subtracts.");
  await dialog.getByLabel("Spec first").uncheck();
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  await page.getByRole("button", { name: "Approve and build" }).click();

  await expect(page.locator(".item.request.decision")).toContainText("touch built.txt");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  // One question at a time: picking a single choice moves on to the next one.
  await expect(page.getByText("1 of 2 ·")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "math.js" })).toBeHidden();
  await page.getByRole("radio", { name: "+" }).check();
  await expect(page.getByText("2 of 2 ·")).toBeVisible();
  await page.getByRole("checkbox", { name: "math.js" }).check(); // multi-select: checkboxes, more than one
  await page.getByRole("checkbox", { name: "README.md" }).check();
  await page.getByRole("button", { name: "Send answers" }).click();
  await expect(page.locator("#items")).toContainText("→ +");
  await expect(page.locator("#items")).toContainText("→ math.js, README.md");
  await expect(card(page, title)).toContainText("PR open", { timeout: 20_000 });
});

test("Cancel on a ticket waiting for you closes it", async ({ page }) => {
  const title = unique("Cancel me");
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Blank" }).click();
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByLabel("Intent").fill("add() subtracts.");
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  await expect(page.getByRole("button", { name: "Approve and plan" })).toBeVisible();

  // The board's swimlane for the repo: the card is in its "Needs you" column; folding the lane hides it, across a reload.
  const lane = page.getByRole("region", { name: "demo" });
  await expect(lane.getByRole("group", { name: /^Needs you: / })).toContainText(title);
  await lane.getByRole("button", { name: /^demo/ }).click();
  await expect(lane.getByRole("button", { name: /^demo/ })).toHaveAttribute("aria-expanded", "false");
  await expect(card(page, title)).toBeHidden();
  await page.reload();
  await expect(card(page, title)).toBeHidden();
  await page.getByRole("region", { name: "demo" }).getByRole("button", { name: /^demo/ }).click();
  await card(page, title).click(); // the reload closed the drawer

  await page.getByRole("button", { name: "Cancel run" }).click();
  await expect(card(page, title)).toContainText("Cancelled");
  await expect(page.getByRole("button", { name: "Approve and plan" })).toHaveCount(0);
});

test("accessibility: the board, the dialog and the drawer pass axe's WCAG A/AA rules", async ({ page }) => {
  const scan = async (include: string) => (await new AxeBuilder({ page }).include(include).withTags(["wcag2a", "wcag2aa"]).analyze()).violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`);
  const dialog = await openDialog(page);
  expect(await scan("#new-dialog")).toEqual([]);
  await dialog.getByRole("button", { name: "Blank" }).click();
  await dialog.getByLabel("Intent").fill("add() subtracts.");
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  await expect(page.getByRole("button", { name: "Approve and plan" })).toBeVisible();
  expect(await scan("#board")).toEqual([]);
  expect(await scan("#drawer")).toEqual([]);
});

test("Bug form without the spec: the answers are the request, and it goes straight to the plan", async ({ page }) => {
  const title = unique("Fix add from the Bug form");
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Bug" }).click();
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByLabel("What happens").fill("add(2, 3) returns -1.");
  await dialog.getByLabel("What should happen").fill("add(2, 3) returns 5.");
  await dialog.getByLabel("Spec first").uncheck();
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.locator("#drawer")).toContainText("What happens");
  await page.getByRole("button", { name: "Approve and build" }).click();
  await expect(card(page, title)).toContainText("PR open", { timeout: 20_000 });
});

test("from an issue: the Bug form is filled, the issue hears about it and gets the step's label", async ({ page }) => {
  const dialog = await openDialog(page);
  await dialog.getByLabel("Start from a GitHub issue").selectOption({ label: "#5 Fix: add() subtracts" });
  await expect(dialog.getByRole("button", { name: "Bug" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByLabel("What happens")).toHaveValue("add(2, 3) returns -1.");
  await expect(dialog.getByLabel("How often")).toHaveValue("Always");
  await expect(dialog.getByLabel("Error output")).toHaveValue("TypeError: add is broken");
  await expect(dialog.getByLabel("Constraints")).toHaveValue("```\nKeep the signature.\n```");
  const [req] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith("/api/tickets") && r.method() === "POST"),
    dialog.getByRole("button", { name: "Create ticket" }).click(),
  ]);
  expect(req.postDataJSON().answers.logs).toBe("TypeError: add is broken");
  await expect(dialog).toBeHidden();

  await expect(page.getByRole("link", { name: "octo/demo#5 ↗" })).toBeVisible();
  await expect.poll(() => ghCalls().some((c) => c[0] === "issue" && c[1] === "comment" && c[2] === "5")).toBe(true);
  await expect.poll(() => ghCalls().some((c) => c[1] === "edit" && c.includes("agent: spec"))).toBe(true);
});
