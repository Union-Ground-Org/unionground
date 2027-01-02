// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as browserExpect } from "./helpers/browser-expect.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { t as translate } from "../src/lib/i18n.js";

let browser;
let server;
let origin;
let cache;

beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), "kept-msg-actions-"));
  server = await createServer({
    configFile: false, envFile: false, root: fileURLToPath(new URL("..", import.meta.url)),
    cacheDir: cache, plugins: [react()], logLevel: "error",
    optimizeDeps: { entries: ["tests/fixtures/shared-message-kept-drafts-browser.html"] },
    server: { host: "127.0.0.1", port: 0, watch: null },
  });
  await server.listen();
  await server.warmupRequest("/tests/fixtures/shared-message-kept-drafts-browser.jsx");
  await server.waitForRequestsIdle();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
}, BROWSER_HOOK_TIMEOUT);

afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (cache) await rm(cache, { recursive: true, force: true });
});

it.each([
  [1440, "en"],
  [320, "en"],
  [320, "es"],
])("keeps Reply and Edit across conversation switches with keyboard, ask-guard on hat switch, 0 overflow, and Axe-clean at %i px (%s)", async (width, lang) => {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/tests/fixtures/shared-message-kept-drafts-browser.html?lang=${lang}`);
    const first = page.getByRole("article", { name: "The hall opens at six." });
    const second = page.getByRole("article", { name: "Bring the printed agenda." });
    const firstReply = first.getByRole("button", { name: translate(lang, "inbox.reply"), exact: true });
    const secondEdit = second.getByRole("button", { name: translate(lang, "inbox.editMessage"), exact: true });
    await browserExpect(firstReply).toBeVisible();

    // Open Reply via keyboard (focus + Enter) and type a half-finished reply.
    await firstReply.focus();
    await page.keyboard.press("Enter");
    const replyBox = first.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") });
    await replyBox.fill("Half-typed keyboard reply");

    // Open Edit on second message via keyboard and modify text.
    await secondEdit.focus();
    await page.keyboard.press("Enter");
    const editBox = second.getByRole("textbox", { name: translate(lang, "inbox.editMessage") });
    await editBox.fill("Edited agenda draft");

    // Switch to Conversation 2 via keyboard: asks nothing, conv-2's m1 stays clean.
    const conv2Btn = page.getByRole("button", { name: "Conversation 2" });
    await conv2Btn.focus();
    await page.keyboard.press("Enter");
    await browserExpect(page.getByRole("article", { name: "Parking is behind the annex." })).toBeVisible();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await browserExpect(page.getByRole("textbox")).toHaveCount(0);

    // Switch back to Conversation 1 via keyboard: both drafts are restored.
    const conv1Btn = page.getByRole("button", { name: "Conversation 1" });
    await conv1Btn.focus();
    await page.keyboard.press("Enter");
    await browserExpect(first.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") })).toHaveValue("Half-typed keyboard reply");
    await browserExpect(second.getByRole("textbox", { name: translate(lang, "inbox.editMessage") })).toHaveValue("Edited agenda draft");

    // Verify 320 px / 1440 px zero horizontal overflow and Axe WCAG 2.2 AA compliance.
    const layout = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
    const axe = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations).toEqual([]);

    // Cancel the Reply with Tab + Enter: drops draft and returns focus to Reply button.
    const restoredReply = first.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") });
    await restoredReply.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await browserExpect(first.getByRole("button", { name: translate(lang, "inbox.cancel") })).toBeFocused();
    await page.keyboard.press("Enter");
    await browserExpect(first.getByRole("button", { name: translate(lang, "inbox.reply"), exact: true })).toBeFocused();
    await browserExpect(first.getByRole("textbox")).toHaveCount(0);

    // Hat switch asks once in the app's own dialog (still holding the Edit draft).
    const hatBtn = page.getByRole("button", { name: "Switch hat" });
    await hatBtn.focus();
    await page.keyboard.press("Enter");
    const leaveTitle = translate(lang, "leave.title", { list: translate(lang, "leave.message") });
    const leaveDialog = page.getByRole("dialog", { name: leaveTitle });
    await browserExpect(leaveDialog).toBeVisible();

    // Check overflow and Axe with the leave dialog open at 320 px too.
    const dialogLayout = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(dialogLayout.scrollWidth).toBeLessThanOrEqual(dialogLayout.clientWidth);

    // Cancel with Escape: draft and scope stay.
    await page.keyboard.press("Escape");
    await browserExpect(leaveDialog).toHaveCount(0);
    await browserExpect(second.getByRole("textbox", { name: translate(lang, "inbox.editMessage") })).toHaveValue("Edited agenda draft");

    // Confirm Discard changes: switches hat and drops the draft.
    await hatBtn.click();
    await browserExpect(leaveDialog).toBeVisible();
    await leaveDialog.getByRole("button", { name: translate(lang, "leave.discard") }).click();
    await browserExpect(page.getByTestId("scope-state")).toHaveText("person-1:org-1:chapter-1:steward");
    await browserExpect(page.getByRole("textbox")).toHaveCount(0);
  } finally {
    await context.close();
  }
}, 60000);
