import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import AltCalendar from "../src/alt/AltCalendar.jsx";
import { recordItems } from "../src/alt/recordIndex.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

function luminance(color) {
  return color.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(value => Number(value) / 255)
    .reduce((sum, channel, index) =>
      sum + (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index], 0);
}

it("keeps the Fern calendar status chips readable on their actual surfaces", async () => {
  const now = new Date("2026-07-16T18:00:00Z");
  const events = [
    { id: "cancelled", title: "Cancelled meeting", cancelledAt: "2026-07-15T18:00:00Z" },
    { id: "going", title: "RSVP confirmed", rsvpStatus: "going" },
    { id: "attended", title: "Attendance recorded", checkedIn: true },
  ].map(event => ({ ...event, startsAt: now.toISOString() }));
  const { container } = render(<AltCalendar fern now={now}
    items={recordItems({ events }, { eventCalendar: true })} onOpenItem={vi.fn()} />);
  expect(screen.getByText("Cancelled", { exact: true })).toBeVisible();
  expect(screen.getByText("Going ✓")).toBeVisible();
  expect(screen.getByText("Checked in")).toBeVisible();

  const css = (await Promise.all(["sg-tokens.css", "styles.css", "alt/styles/design.css",
    "fern-theme.css", "alt/fern-calendar.css"].map(path => readFile(resolve("src", path), "utf8")))).join("\n");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", colorScheme: "dark" });
    await page.setContent(`<main class="sg-app" data-workspace-theme="union-ground"><div class="mevents--fern">${container.innerHTML}</div></main>`);
    await page.addStyleTag({ content: css });
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const pairs = await page.locator(".fern-calendar__status, .fern-calendar__kind, .ug-today .fern-calendar__number").evaluateAll(nodes =>
        nodes.map(node => ({ text: node.textContent, bg: getComputedStyle(node).backgroundColor, fg: getComputedStyle(node).color })));
      expect(pairs).toHaveLength(7);
      for (const { text, bg, fg } of pairs) {
        expect(bg).toMatch(/^rgb\(/);
        const [dark, light] = [luminance(bg), luminance(fg)].sort((a, b) => a - b);
        expect((light + 0.05) / (dark + 0.05), `${text}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  } finally { await browser.close(); }
}, BROWSER_HOOK_TIMEOUT);
