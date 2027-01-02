import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { fireEvent, render, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { lazyPanel } from "../src/components/lazyPanel.jsx";
import { MessageActions } from "../src/components/MessageActions.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

const css = (await Promise.all([
  "sg-tokens.css", "styles.css", "components/Dialog.css", "alt/styles/design.css",
  "alt/styles/legacy-adapter.css", "alt/styles/messages.css", "fern-theme.css", "views/fern-inbox.css",
].map(path => readFile(resolve("src", path), "utf8")))).join("\n");

function luminance(color) {
  const channels = color.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(value => Number(value) / 255);
  return channels.reduce((sum, channel, index) => {
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0);
}

// What the bubble is painted with: the ends of its gradient, or its one fill.
const bubbleFill = (node) => {
  const style = getComputedStyle(node);
  return style.backgroundImage.match(/rgb\([^)]+\)/g) || (/^rgb\(/.test(style.backgroundColor) ? [style.backgroundColor] : []);
};

// #16843: the newest message, often one's own, says for a conversation that the
// Actions did not load. Its Try again was dark green on the dark green bubble.
it.each([["en", "Try again", "Open this page in a new tab"], ["es", "Reintentar", "Abrir esta página en otra pestaña"]])("shows Try again and the new tab link on a sent bubble (%s)", async (lang, retry, newTab) => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const Actions = lazyPanel(vi.fn().mockRejectedValue(new TypeError("Failed to fetch dynamically imported module")), "Actions", { quiet: true });
  const { container, findByRole } = render(<LanguageProvider lang={lang}><article className="inbox-msg inbox-msg--out">
    <div className="inbox-msg-actions"><div className="inbox-msg-actions__connected"><Actions /></div></div>
  </article></LanguageProvider>);
  fireEvent.click(await findByRole("button", { name: retry }, { timeout: 3000 }));
  await findByRole("link", { name: newTab }, { timeout: 3000 });
  errors.mockRestore();
  const bubble = container.querySelector("article").outerHTML;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", colorScheme: "light" });
    const contrast = (one, other) => { const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b); return (light + 0.05) / (dark + 0.05); };
    for (const [shell, width, content] of [
      ["classic", 1440, `<section class="fern-inbox"><div class="inbox-detail__body">${bubble}</div></section>`],
      ["phone dialog", 320, `<section class="app-dialog"><div class="app-dialog__body">${bubble}</div></section>`],
      ["alternate", 1440, `<section class="fern-inbox"><div class="ug-msg-host">${bubble}</div></section>`],
    ]) {
      await page.setViewportSize({ width, height: 900 });
      await page.setContent(`<main class="sg-app${shell === "alternate" ? " ugalt" : ""}" data-workspace-theme="union-ground" data-fern-layout>${content}</main>`);
      await page.addStyleTag({ content: css });
      const stops = await page.locator(".inbox-msg").evaluate(bubbleFill);
      expect(stops, shell).not.toEqual([]);
      const look = (locator) => locator.evaluate((node) => { const style = getComputedStyle(node); return { ink: style.color, fill: style.backgroundColor, ring: style.outlineColor, outline: style.outlineStyle }; });
      const button = page.getByRole("button", { name: retry });
      const link = page.getByRole("link", { name: newTab });
      for (const state of ["resting", "hover", "focus"]) {
        if (state === "hover") await button.hover();
        if (state === "focus") { await page.mouse.move(0, 0); await page.keyboard.press("Tab"); await expect.poll(() => button.evaluate((node) => node.matches(":focus-visible"))).toBe(true); }
        const { ink, fill, ring, outline } = await look(button);
        expect(fill, `${shell} ${state}: a fill of its own`).not.toMatch(/, 0\)$/);
        expect(contrast(ink, fill), `${shell} ${state}: ${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
        for (const stop of stops) {
          expect(contrast(fill, stop), `${shell} ${state}: the button on the bubble`).toBeGreaterThanOrEqual(3);
          if (state === "focus") { expect(outline, shell).not.toBe("none"); expect(contrast(ring, stop), `${shell}: focus ring ${ring}`).toBeGreaterThanOrEqual(3); }
        }
      }
      for (const stop of stops) expect(contrast((await look(link)).ink, stop), `${shell}: the link`).toBeGreaterThanOrEqual(4.5);
    }
  } finally { await browser.close(); }
}, BROWSER_HOOK_TIMEOUT);

it("keeps a failed Save readable on a sent Fern bubble in both shells and the phone dialog", async () => {
  const toggleSaved = vi.fn().mockRejectedValue(new Error("Network unavailable"));
  const { container } = render(<article className="inbox-msg inbox-msg--out">
    <MessageActions sourceKind="private" message={{ id: "sent", sender_kind: "member" }} actorId="member"
      api={{ toggleSaved, toggleReaction: vi.fn(), remind: vi.fn() }} />
  </article>);
  fireEvent.click(within(container).getByRole("button", { name: "Save" }));
  const alert = await within(container).findByRole("alert");
  expect(alert).toHaveTextContent("That message action could not be completed.");
  expect(toggleSaved).toHaveBeenCalledWith("private", "sent");

  const bubble = container.firstElementChild.outerHTML;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", colorScheme: "light" });
    for (const [shell, width, content] of [
      ["classic", 1440, `<section class="fern-inbox"><div class="inbox-detail__body">${bubble}</div></section>`],
      ["phone dialog", 320, `<section class="app-dialog"><div class="app-dialog__body">${bubble}</div></section>`],
      ["alternate", 1440, `<section class="fern-inbox"><div class="ug-msg-host">${bubble}</div></section>`],
    ]) {
      await page.setViewportSize({ width, height: 900 });
      // #12758: the shell marks the Fern layout (Fern and Proxy) beside the theme.
      await page.setContent(`<main class="sg-app${shell === "alternate" ? " ugalt" : ""}" data-workspace-theme="union-ground" data-fern-layout>${content}</main>`);
      await page.addStyleTag({ content: css });
      const actual = await page.getByRole("alert").evaluate(node => {
        const alertStyle = getComputedStyle(node);
        const bubbleStyle = getComputedStyle(node.closest(".inbox-msg"));
        return {
          foreground: alertStyle.color,
          gradient: bubbleStyle.backgroundImage,
          flat: bubbleStyle.backgroundColor,
          bubbleForeground: bubbleStyle.color,
          errorMarker: alertStyle.borderInlineStartStyle,
          errorMarkerWidth: parseFloat(alertStyle.borderInlineStartWidth),
        };
      });
      const stops = actual.gradient.match(/rgb\([^)]+\)/g) || [actual.flat];
      for (const stop of stops) expect(stop, `${shell}: the bubble has a fill`).toMatch(/^rgb\(/);
      for (const stop of stops) {
        const [dark, light] = [luminance(stop), luminance(actual.foreground)].sort((a, b) => a - b);
        expect((light + 0.05) / (dark + 0.05), `${shell}: ${actual.foreground} on ${stop}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(actual.foreground, shell).toBe(actual.bubbleForeground);
      expect(actual.errorMarker, shell).toBe("solid");
      expect(actual.errorMarkerWidth, shell).toBeGreaterThan(0);
    }
  } finally { await browser.close(); }
}, BROWSER_HOOK_TIMEOUT);
