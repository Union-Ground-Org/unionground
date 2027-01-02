// @vitest-environment node
// #13905 area 3: the website's App feedback form in a real browser: 320 CSS px
// with doubled text in English and Spanish, no page-level sideways scroll,
// 48 px targets, and a keyboard-only send.
import { afterAll, beforeAll, it } from "vitest";
import { chromium } from "@playwright/test";
import { expect } from "./helpers/browser-expect.js";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

let browser, server, origin, cache;
beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), "app-feedback-web-"));
  server = await createServer({
    configFile: false, envFile: false, root: process.cwd(), cacheDir: cache,
    plugins: [react(), {
      name: "fixture-published-feedback",
      transform(_, id) {
        if (id.endsWith("/appFeedbackPublication.js")) return "export async function appFeedbackPublished() { return true; }";
        if (id.endsWith("/feedbackTransport.js")) return "export const postFeedback = (client, action, args) => client.rpc(action, args);";
      },
    }], logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null },
  });
  await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (cache) await rm(cache, { recursive: true, force: true });
});

const COPY = {
  en: { open: "App feedback", words: "Your feedback", reply: "The developers may reply to me", send: "Send feedback", sent: "Sent. Thank you.", older: "Show older feedback" },
  es: { open: "Comentarios sobre la aplicación", words: "Tus comentarios", reply: "Los desarrolladores pueden responderme", send: "Enviar comentarios", sent: "Enviado. Gracias.", older: "Mostrar comentarios anteriores" },
};

it.each(["en", "es"])("fits 320 px at doubled text with 48 px targets and sends by keyboard (%s)", async (lang) => {
  const text = COPY[lang];
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  try {
    await page.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/tests/fixtures/app-feedback-web-browser.html?lang=${lang}`, { waitUntil: "commit" });
    const opener = page.getByRole("button", { name: text.open, exact: true });
    await expect(opener).toBeVisible({ timeout: BROWSER_HOOK_TIMEOUT });
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: text.open });
    await expect(dialog.getByRole("button", { name: text.older })).toBeVisible();
    const overflow = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const past = [...document.querySelectorAll("[role=dialog] *")]
        .filter((node) => node.getBoundingClientRect().right > width + 1 && getComputedStyle(node).overflowX !== "auto")
        .map((node) => `${node.tagName}.${node.className}`).slice(0, 5);
      return { sideways: document.documentElement.scrollWidth > width, past };
    });
    expect(overflow).toEqual({ sideways: false, past: [] });
    for (const target of [dialog.getByRole("switch", { name: text.reply }), dialog.getByRole("button", { name: text.send }), dialog.getByRole("button", { name: text.older })]) {
      const box = await target.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.width).toBeGreaterThanOrEqual(48);
    }
    const words = dialog.getByRole("textbox", { name: text.words });
    await words.focus();
    await page.keyboard.type("Fictional: keyboard only.");
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("switch", { name: text.reply })).toBeFocused();
    await page.keyboard.press("Space");
    await expect(dialog.getByRole("switch", { name: text.reply })).toHaveAttribute("aria-checked", "true");
    await dialog.getByRole("button", { name: text.send }).focus();
    await page.keyboard.press("Enter");
    await expect(dialog.getByText(text.sent)).toBeVisible();
    const sent = await page.evaluate(() => window.feedbackCalls.find((call) => call.name === "send_app_feedback").args);
    expect(sent).toMatchObject({ p_body: "Fictional: keyboard only.", p_platform: "web", p_screen: "Member voice", p_language: lang, p_role: "steward", p_reply_allowed: true });
  } finally {
    await page.close();
  }
}, BROWSER_HOOK_TIMEOUT * 2);
