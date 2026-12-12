import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// The core loop through the real page: a ticket made in the dialog goes spec → plan → build → review → PR.
const dir = process.env.E2E_DIR!;
const ghCalls = (): string[][] => fs.readFileSync(path.join(dir, "gh-calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

async function openDialog(page: Page) {
  await page.goto(`/#token=${fs.readFileSync(path.join(dir, "token"), "utf8")}`);
  await page.getByRole("button", { name: "New ticket" }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  await dialog.getByLabel("Repository", { exact: true }).selectOption({ label: "demo" });
  return dialog;
}

const card = (page: Page, title: string) => page.locator(".card", { hasText: title });

test("Blank, spec first: approve the spec and the plan, and the ticket ends as an open PR", async ({ page }) => {
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Blank" }).click();
  await dialog.getByLabel("Title", { exact: true }).fill("Fix add from Blank");
  await dialog.getByLabel("Intent").fill("add() subtracts; it should add.");
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  await expect(dialog).toBeHidden(); // created: the dialog closes and the drawer opens on the ticket

  await page.getByRole("button", { name: "Approve and plan" }).click();
  await page.getByRole("button", { name: "Approve and build" }).click();
  await expect(card(page, "Fix add from Blank")).toContainText("PR open", { timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Pull request ↗" })).toHaveAttribute("href", "https://github.com/octo/demo/pull/1");
});

test("Bug form without the spec: the answers are the request, and it goes straight to the plan", async ({ page }) => {
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Bug" }).click();
  await dialog.getByLabel("Title", { exact: true }).fill("Fix add from the Bug form");
  await dialog.getByLabel("What happens").fill("add(2, 3) returns -1.");
  await dialog.getByLabel("What should happen").fill("add(2, 3) returns 5.");
  await dialog.getByLabel("Spec first").uncheck();
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.locator("#drawer")).toContainText("What happens");
  await page.getByRole("button", { name: "Approve and build" }).click();
  await expect(card(page, "Fix add from the Bug form")).toContainText("PR open", { timeout: 20_000 });
});

test("from an issue: the Bug form is filled, the issue hears about it and gets the step's label", async ({ page }) => {
  const dialog = await openDialog(page);
  await dialog.getByLabel("Start from a GitHub issue").selectOption({ label: "#5 Fix: add() subtracts" });
  await expect(dialog.getByRole("button", { name: "Bug" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByLabel("What happens")).toHaveValue("add(2, 3) returns -1.");
  await expect(dialog.getByLabel("How often")).toHaveValue("Always");
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByRole("link", { name: "octo/demo#5 ↗" })).toBeVisible();
  await expect.poll(() => ghCalls().some((c) => c[0] === "issue" && c[1] === "comment" && c[2] === "5")).toBe(true);
  await expect.poll(() => ghCalls().some((c) => c[1] === "edit" && c.includes("agent: spec"))).toBe(true);
});
