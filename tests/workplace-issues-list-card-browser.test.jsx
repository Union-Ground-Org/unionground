// UX-UG-WORKPLACE-ISSUES-LIST-TEXT-TOUCHES-CARD-EDGE-20261224 (#15752).
// The worksite filter, the empty sentence and the rows stood on the edge of
// their card, the filter had the browser's own look beside a styled form, and
// at 1440 px the form, taller than the window, moved above the list. The real
// cascade runs in Chromium, since jsdom computes no layout.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { WorkplaceIssuesPage } from "../src/features/workplaceIssues/WorkplaceIssuesPage.jsx";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { applyStickySideFit, stickySideFit } from "../src/lib/stickySideLayout.js";

const CSS_FILES = [
  "sg-tokens.css", "styles.css", "fern-theme.css", "components/field.css", "views/fern-steward-desk.css",
  "views/fern-steward-tools.css", "views/stewardDeskButtons.css", "features/workplaceIssues/workplaceIssues.css",
];
const css = (await Promise.all(CSS_FILES.map((path) => readFile(resolve("src", path), "utf8")))).join("\n");
// The sheets a page narrower than 320 px loads (src/zoomedPhone).
const zoomedCss = (await Promise.all(["shared.css", "signedIn.css"].map((path) => readFile(resolve("src/zoomedPhone", path), "utf8")))).join("\n");

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const issue = (id) => ({
  id, chapterId: "ch-1", title: `Broken ladder ${id}`, worksiteUnitId: "u1", worksiteName: "North plant",
  raisedOn: "2026-12-18", status: "open", membersCount: 1,
});
const api = (issues) => ({
  get: vi.fn(async (id) => ({
    ...issue(id), revision: 1, description: "The rung is cracked.", members: [{ userId: "m1", name: "Rae Member" }],
    loggedByName: "Sam Steward", history: [],
  })),
  list: vi.fn(async () => ({
    canWrite: true, counts: { open: issues.length, in_progress: 0, closed: 0 },
    worksites: [{ id: "u1", name: "North plant" }], issues, nextBefore: null,
  })),
});
async function renderPage(lang, issues, issueId = "") {
  const view = render(<LanguageProvider lang={lang}>
    <WorkplaceIssuesPage api={api(issues)} chapterId="ch-1" searchMembers={vi.fn()} initialView={{ status: "", worksite: "", issueId }} />
  </LanguageProvider>);
  await (issueId ? screen.findByText("Rae Member") : screen.findByLabelText(t(lang, "workplaceIssues.filter.worksite")));
  return view.container;
}

async function inChromium(markup, width, probe, theme = "fern") {
  const fern = theme === "fern";
  const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: "light", reducedMotion: "reduce" });
  await page.route("**/*", (route) => route.abort());
  try {
    await page.setContent(`<div class="sg-app" data-workspace-theme="${theme}"${fern ? ' data-fern-layout=""' : ""}><main style="margin-left:${width > 900 ? 264 : 0}px"><div class="screen cwk-screen"${fern ? ' data-fern-steward-tool="steward-workplace-issues"' : ""}><div class="cwk-plane">${markup}</div></div></main></div>`);
    await page.addStyleTag({ content: width < 320 ? `${css}\n${zoomedCss}` : css });
    return await page.evaluate(probe);
  } finally {
    await page.close();
  }
}

const measure = (markup, width) => inChromium(markup, width, () => {
  const box = (node) => { const { left, right, top, bottom } = node.getBoundingClientRect(); return { left, right, top, bottom }; };
  const look = (node) => { const s = getComputedStyle(node); return [s.minHeight, s.borderTopLeftRadius, s.borderTopWidth, s.borderTopColor, s.backgroundColor, s.fontSize, s.paddingLeft, s.paddingTop]; };
  const main = document.querySelector(".workplace-issues__main");
  const side = document.querySelector(".workplace-issues__side");
  return {
    card: box(main), side: box(side),
    inside: [...main.children].filter((node) => !node.matches(".cwk-toolbar")).map(box),
    toolbar: box(main.querySelector(".cwk-toolbar")), firstChip: box(main.querySelector(".cwk-toolbar button")),
    title: box(side.querySelector("form input")),
    filterLook: look(main.querySelector("select")), formLook: look(side.querySelector("select")),
    overflow: document.documentElement.scrollWidth - innerWidth,
  };
});

describe.each([["en", 1440], ["es", 1440], ["en", 320], ["es", 320]])("the list's card (%s, %i px)", (lang, width) => {
  it.each([["no issue", []], ["two issues", [issue("i1"), issue("i2")]]])("keeps everything off its edge, with %s", async (_name, issues) => {
    const container = await renderPage(lang, issues);
    const seen = await measure(container.innerHTML, width);
    // The form beside it sets the inset: its first field against its own card.
    const inset = seen.title.left - seen.side.left;
    expect(inset).toBeGreaterThanOrEqual(16);
    expect(seen.inside.length).toBeGreaterThanOrEqual(2);
    for (const part of seen.inside) {
      expect(part.left - seen.card.left).toBeCloseTo(inset, 0);
      expect(seen.card.right - part.right).toBeGreaterThanOrEqual(inset - 1);
    }
    expect(seen.card.bottom - seen.inside.at(-1).bottom).toBeGreaterThanOrEqual(14);
    expect(seen.firstChip.left - seen.card.left).toBeCloseTo(inset, 0);
    // The line under the chips still runs from edge to edge.
    expect(seen.toolbar.left - seen.card.left).toBeLessThanOrEqual(1);
    expect(seen.card.right - seen.toolbar.right).toBeLessThanOrEqual(1);
    expect(seen.filterLook).toEqual(seen.formLook);
    expect(seen.overflow).toBe(0);
  }, 60_000);
});

describe.each([["en", 1440], ["es", 1440], ["en", 320], ["es", 320]])("an opened issue (%s, %i px)", (lang, width) => {
  it("keeps the card's inset and never splits a member's name", async () => {
    const container = await renderPage(lang, [issue("i1")], "i1");
    const seen = await inChromium(container.innerHTML, width, () => {
      const card = document.querySelector(".workplace-issues__main").getBoundingClientRect();
      const detail = document.querySelector(".workplace-issue-detail").getBoundingClientRect();
      const name = [...document.querySelectorAll("dd")].find((node) => node.textContent.includes("Rae Member"));
      const range = document.createRange();
      range.selectNodeContents(name);
      return { left: detail.left - card.left, right: card.right - detail.right, lines: range.getClientRects().length, overflow: document.documentElement.scrollWidth - innerWidth };
    });
    expect(seen.left).toBeGreaterThanOrEqual(16);
    expect(seen.right).toBeGreaterThanOrEqual(16);
    expect(seen.lines).toBe(1);
    expect(seen.overflow).toBe(0);
  }, 60_000);
});

// A 390 px phone at 200 percent zoom lays the page out 195 px wide.
describe.each([["en", "fern"], ["es", "fern"], ["en", "union-ground"], ["es", "union-ground"]])("a phone at 200 percent (%s, %s)", (lang, theme) => {
  it.each([["the list", ""], ["an opened issue", "i1"]])("cuts nothing off and splits no word in %s", async (_name, issueId) => {
    const container = await renderPage(lang, [issue("i1"), { ...issue("i2"), status: "in_progress" }], issueId);
    const seen = await inChromium(container.innerHTML, 195, () => {
      const card = document.querySelector(".workplace-issues__main");
      const edge = card.getBoundingClientRect().right;
      const cut = [...card.querySelectorAll("*:not(option)")].filter((node) => node.getBoundingClientRect().right > edge + 0.5).map((node) => node.className || node.tagName);
      const split = [];
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.parentElement.closest("option")) continue;
        for (const word of node.data.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          if (new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size > 1) split.push(word[0]);
        }
      }
      return { cut, split, overflow: document.documentElement.scrollWidth - innerWidth };
    }, theme);
    expect(seen).toEqual({ cut: [], split: [], overflow: 0 });
  }, 60_000);
});

describe("where the form stands", () => {
  it("is beside the list on a wide page and under it on a narrow one", async () => {
    const container = await renderPage("en", [issue("i1")]);
    const wide = await measure(container.innerHTML, 1440);
    expect(wide.side.left).toBeGreaterThan(wide.card.right);
    expect(wide.side.top).toBeCloseTo(wide.card.top, 0);
    // With the rail open, 1024 px leaves no room for two columns.
    for (const width of [1024, 320]) {
      const narrow = await measure(container.innerHTML, width);
      expect(narrow.side.top).toBeGreaterThan(narrow.card.bottom);
      expect(narrow.side.left).toBeCloseTo(narrow.card.left, 0);
    }
  }, 60_000);

  it("stays beside the list when it is taller than the window", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ height: 5000 });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((node, pseudo) => node.matches?.(".workplace-issues__layout")
      ? { gridTemplateColumns: "736px 360px" } : real(node, pseudo));
    const container = await renderPage("en", [issue("i1")]);
    await act(async () => { window.dispatchEvent(new Event("resize")); await new Promise((done) => window.requestAnimationFrame(done)); });
    const layout = container.querySelector(".workplace-issues__layout");
    expect(layout.getAttribute("data-side-fit")).toBe("beside");
    expect(layout.style.getPropertyValue("grid-template-columns")).toBe("");
    expect(container.querySelector(".workplace-issues__side").style.getPropertyValue("order")).toBe("");
    // The sticky rule reads this attribute, for a side that does fit.
    expect(layout.hasAttribute("data-sticky-side-layout")).toBe(true);
  });

  it("moves above the list on every page that does not ask for it", () => {
    const tall = { tracks: 2, sideHeight: 1200, viewportHeight: 900 };
    expect(stickySideFit(tall)).toBe("stack");
    expect(stickySideFit({ ...tall, tall: "beside" })).toBe("beside");
    expect(stickySideFit({ ...tall, sideHeight: 400, tall: "beside" })).toBe("stick");
    expect(stickySideFit({ ...tall, tracks: 1, tall: "beside" })).toBe("single");
    expect(applyStickySideFit(null)).toBeNull();
  });
});
