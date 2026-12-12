import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// The README's screenshots, from demo data (test/e2e/serve.ts: a fake agent, a demo repo). npm run screenshots.
const dir = path.join(os.tmpdir(), "sdlcopilot-screenshots"); // playwright.screenshots.config.ts
const out = (n: string) => path.join(process.cwd(), "docs/images", n);

async function openDialog(page: Page) {
  await page.goto(`/#token=${fs.readFileSync(path.join(dir, "token"), "utf8")}`);
  await page.getByRole("button", { name: "New ticket" }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/intent-forms")),
    page.waitForResponse((r) => r.url().includes("/api/issues?")),
    dialog.getByLabel("Repository", { exact: true }).selectOption({ label: "demo" }),
  ]);
  return dialog;
}

// Nothing of the machine may show: no home folder, no token link.
async function noPrivate(page: Page) {
  const body = page.locator("body");
  await expect(body).not.toContainText(os.homedir());
  await expect(body).not.toContainText("#token=");
}

const card = (page: Page, title: string) => page.locator(".card", { hasText: title });

async function blankTicket(page: Page, dialog: Locator, title: string, intent: string, specFirst = true) {
  await dialog.getByRole("button", { name: "Blank" }).click();
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByLabel("Intent").fill(intent);
  await dialog.getByLabel("Spec first").setChecked(specFirst);
  await dialog.getByRole("button", { name: "Create ticket" }).click();
  await expect(dialog).toBeHidden();
}

test("README screenshots", async ({ page }) => {
  test.setTimeout(120_000);
  fs.mkdirSync(path.dirname(out("x")), { recursive: true });

  // A ticket that goes all the way to an open PR.
  await blankTicket(page, await openDialog(page), "Fix add() subtracting", "add(2, 3) returns -1; it should return 5.");
  await page.getByRole("button", { name: "Approve and plan" }).click();
  await page.getByRole("button", { name: "Approve and build" }).click();
  await expect(card(page, "Fix add() subtracting")).toContainText("PR open", { timeout: 20_000 });

  // One at spec review.
  await blankTicket(page, await openDialog(page), "Validate add() arguments", "Throw a TypeError when an argument is not a number.");
  await expect(page.getByRole("button", { name: "Approve and plan" })).toBeVisible();

  // One that waits for you on a command.
  await blankTicket(page, await openDialog(page), "Add a sub() helper", "Export sub(a, b) next to add(). [asks]", false);
  await page.getByRole("button", { name: "Approve and build" }).click();
  await expect(page.locator(".item.request.decision")).toBeVisible({ timeout: 20_000 });

  // The board.
  await page.locator("#d-close").click();
  await expect(page.locator("#drawer")).toBeHidden();
  await noPrivate(page);
  await page.screenshot({ path: out("board.png") });

  // The new-ticket dialog.
  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "Feature" }).click();
  await dialog.getByLabel("Title", { exact: true }).fill("Paginate the users endpoint");
  await noPrivate(page);
  await dialog.screenshot({ path: out("new-ticket.png") });
  await page.keyboard.press("Escape");

  // A spec waiting for approval.
  await card(page, "Validate add() arguments").click();
  await expect(page.getByRole("button", { name: "Approve and plan" })).toBeVisible();
  await noPrivate(page);
  await page.screenshot({ path: out("approval.png") });

  // A reviewed ticket's changes and its pull request.
  await card(page, "Fix add() subtracting").click();
  await page.getByText("Changes", { exact: true }).click();
  await expect(page.locator("#d-diff pre")).toContainText("a + b");
  await noPrivate(page);
  await page.screenshot({ path: out("review-ship.png") });
});
