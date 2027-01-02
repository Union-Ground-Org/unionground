// @vitest-environment node
// #16695: after a failed download and a Try again that worked, a panel stands in
// a wrapper of its own (src/components/lazyPanel.jsx). An event row's Actions
// button and panel keep their place in it: src/views/eventsRowActions.css. Only
// a real browser lays this out.
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

const css = readFileSync(new URL("../src/views/eventsRowActions.css", import.meta.url), "utf8");
const actions = `<div class="connected-actions"><button class="connected-actions__trigger">Actions</button><div class="connected-actions__panel">Set a reminder</div></div>`;
const row = (inner) => `<style>${css}</style><div class="mevents-row" style="width:100%"><div class="mevents-row__top" style="height:60px">Chapter meeting</div>${inner}</div>`;

it.each([600, 1280, 320])("keeps an event's Actions and its panel in place through the wrapper at %ipx", async (width) => {
  const page = await browser.newPage({ viewport: { width, height: 600 } });
  const places = async (inner) => {
    await page.setContent(row(inner));
    return page.evaluate(() => [".mevents-row__top", ".connected-actions__trigger", ".connected-actions__panel"].map((name) => {
      const { x, y, width: wide, height } = document.querySelector(name).getBoundingClientRect();
      return [x, y, wide, height].map(Math.round);
    }));
  };
  const plain = await places(actions);
  expect(await places(`<div style="display: contents">${actions}</div>`)).toEqual(plain);
  // From 600px the button is beside the event's line and the panel under both.
  const [top, trigger, panel] = plain;
  expect(trigger[1] < top[1] + top[3]).toBe(width >= 600);
  expect(panel[1]).toBeGreaterThanOrEqual(trigger[1] + trigger[3]);
  await page.close();
});
