import { chromium } from "@playwright/test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// #16739: with every text at twice its size in a window 390 px wide, the four forms of the
// coordinator's case tools were wider than the page, which does not scroll there. jsdom
// draws no layout, so the forms are drawn in Chromium with the app's own stylesheets.
const css = ["sg-tokens.css", "styles.css", "components/busyControls.css"].map((name) => readFileSync(`src/${name}`, "utf8")).join("\n");

let browser;
beforeAll(async () => { browser = await chromium.launch(); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function caseToolsHtml(lang) {
  const seed = structuredClone(fallbackData.coordinatorDesk);
  const api = {
    loadDesk: vi.fn(async () => seed), loadCases: vi.fn(async () => ({ cases: seed.cases, nextCursor: null })),
    updateCase: vi.fn(), addCaseUpdate: vi.fn(), logCaseContact: vi.fn(), recordCaseOutcome: vi.fn(), loadMentionCandidates: vi.fn(async () => []),
  };
  const view = render(<LanguageProvider lang={lang}><CoordinatorView data={fallbackData} api={api} onNotice={vi.fn()} /></LanguageProvider>);
  fireEvent.click((await screen.findAllByRole("button", { name: new RegExp(seed.cases[0].reference) }))[0]);
  await vi.waitFor(() => expect(view.container.querySelector(".gq-write")).not.toBeNull());
  return view.container.querySelector(".gq-write").outerHTML;
}

async function widest(html, { width, scale }) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  try {
    await page.setContent(`<!doctype html><html><head><style>${css}</style></head>
      <body style="margin:0"><main class="sg-app"><div class="gq-detail">${html}</div></main></body></html>`);
    return await page.evaluate((times) => {
      const all = [...document.querySelectorAll("main *")];
      const sizes = all.map((node) => Number.parseFloat(getComputedStyle(node).fontSize));
      all.forEach((node, index) => { node.style.fontSize = `${sizes[index] * times}px`; });
      const edge = document.documentElement.clientWidth;
      return all.filter((node) => node.getBoundingClientRect().right > edge + 0.5 && !node.closest("option"))
        .map((node) => `${node.tagName.toLowerCase()}.${node.className}[${node.getAttribute("name") ?? ""}] ${Math.round(node.getBoundingClientRect().right)}`);
    }, scale);
  } finally { await page.close(); }
}

describe("the coordinator's case tools with large text", () => {
  it.each(["en", "es"])("keeps every field and button inside the page (%s)", async (lang) => {
    const html = await caseToolsHtml(lang);
    for (const size of [{ width: 390, scale: 2 }, { width: 320, scale: 1 }, { width: 640, scale: 2 }, { width: 700, scale: 2 }, { width: 1280, scale: 1 }]) {
      expect({ ...size, outside: await widest(html, size) }).toEqual({ ...size, outside: [] });
    }
  }, 60_000);
});
