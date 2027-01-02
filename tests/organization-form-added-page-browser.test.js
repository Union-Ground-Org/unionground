// #15951: an answer longer than its box prints whole on an added page. jsdom
// lays nothing out, so the printed page is made and measured in Chromium.
import { chromium } from "@playwright/test";
import { extractText } from "unpdf";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildOrganizationFormFrameDocument } from "../src/lib/organizationHtmlForms.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

const LONG = "The schedule changed on Monday without the seven days of notice that the agreement promises, two coworkers saw it, and I asked for a steward.";
// On paper the reason has a third of the page; a 1280 pixel window shows all of it.
const OWN = `<!doctype html><html lang="en"><head><title>Example report</title><style>
  body{margin:0;font:14px sans-serif} input,textarea{display:block;box-sizing:border-box;width:100%;font:14px sans-serif;transition:width .3s} textarea{height:60px;resize:none}
  @media (max-width:767px){#reason{width:33vw}}
  @media print{body *{visibility:hidden}#paper,#paper *{visibility:visible}h2{display:none}}</style></head>
  <body><div id="paper"><h2>Example</h2><label for="reason">Reason</label><input id="reason"><label for="facts">Facts</label><textarea id="facts"></textarea></div></body></html>`;

describe("the added page of a printed form, in Chromium", () => {
  let browser;
  beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
  afterAll(async () => browser?.close());
  const open = async (width, answers, html = OWN, safari = false) => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    if (safari) await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "vendor", { get: () => "Apple Computer, Inc." }));
    await page.goto("about:blank");
    await page.setContent(buildOrganizationFormFrameDocument(html, { embedded: false }));
    for (const [id, answer] of Object.entries(answers)) await page.locator(`#${id}`).fill(answer);
    return page;
  };
  const printed = async (page) => {
    const margin = "0.4in";
    const { text } = await extractText(new Uint8Array(await page.pdf({ format: "Letter", margin: { left: margin, right: margin, top: margin, bottom: margin } })), { mergePages: false });
    return text.map((each) => each.replace(/\s+/g, " "));
  };

  it.each([390, 1280])("prints it, whatever the window: %i pixels wide", async (width) => {
    const page = await open(width, { reason: LONG, facts: "Two words" });
    try {
      expect(await page.locator("#reason").evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(width === 390);
      await expect.poll(() => page.locator("#ug-org-form-cut").textContent()).toBe("Prints whole with an added page: Reason");
      expect(await page.locator("#ug-org-form-rest").isVisible()).toBe(false);
      const pages = await printed(page);
      expect(pages).toHaveLength(2);
      expect(pages[0]).toContain("[1]");
      expect(pages[0]).not.toContain("asked for a steward");
      expect(pages[1]).toContain(`[1] Reason ${LONG}`);
      await page.setViewportSize({ width: 740, height: 979 });
      await page.emulateMedia({ media: "print" });
      expect(await page.locator("#ug-org-form-rest").innerText()).toMatch(new RegExp(`^Added page: answers longer than their box[^]*Example report[^]*Printed: [^]*\\[1\\] Reason\\n${LONG}$`));
      // The box shrinks to its paper width over its own transition; the mark and the box are read together once it has.
      const [mark, box] = await page.evaluate(async () => {
        const reason = document.querySelector("#reason");
        // A new measure of the form cancels the transition, which rejects its promise.
        while (reason.getAnimations().length) await Promise.allSettled(reason.getAnimations().map((each) => each.finished));
        return [document.querySelector(".ug-cut-mark"), reason].map((each) => each.getBoundingClientRect().toJSON());
      });
      expect(await page.locator(".ug-cut-mark").isVisible()).toBe(true);
      expect(mark.x).toBeGreaterThan(box.x + box.width / 2);
      expect(mark.x + mark.width).toBeLessThanOrEqual(box.x + box.width);
      expect(mark.y).toBeGreaterThanOrEqual(box.y);
      expect(mark.y + mark.height).toBeLessThanOrEqual(box.y + box.height);
    } finally { await page.close(); }
  });

  it("adds no page when every answer fits, and several when the answers need them", async () => {
    const fits = await open(1280, { reason: "Short", facts: "Two words" });
    try { expect([(await printed(fits)).length, await fits.locator("#ug-org-form-cut").textContent()]).toEqual([1, ""]); } finally { await fits.close(); }
    const long = await open(1280, { reason: "Short", facts: Array.from({ length: 80 }, (_, line) => `${line + 1}. ${LONG}`).join("\n") });
    try {
      const pages = await printed(long);
      expect(pages.length).toBeGreaterThan(3);
      // Every numbered line stands on an added page, the last one too.
      for (let line = 1; line <= 80; line += 1) expect(pages.slice(1).join(" ")).toContain(`${line}. The schedule changed on Monday`);
      expect(pages.at(-1)).toContain("80. The schedule changed on Monday");
    } finally { await long.close(); }
  });

  // Findings of the review of step 2, each an answer cut without a mark.
  const form = (body, css = "") => `<!doctype html><html lang="en"><head><title>R</title><style>*{box-sizing:border-box}body{margin:0;font:16px Arial}${css}</style></head><body>${body}</body></html>`;
  const words = (count) => "word ".repeat(count).trim();
  const marked = (page) => page.locator("[data-ug-answer-cut]").evaluateAll((nodes) => nodes.map((node) => node.id));

  it("marks an answer a container cuts off, and not a box whose answer ends before that", async () => {
    const sheet = form('<div class="paper"><div id="story" contenteditable="true" aria-label="Story"></div></div><div class="paper"><textarea id="tall" aria-label="Tall" style="height:500px;width:900px"></textarea></div>', ".paper{height:300px;overflow:hidden}");
    const page = await open(1280, { story: `${words(700)} LASTWORD`, tall: "Two words" }, sheet);
    try {
      expect(await marked(page)).toEqual(["story"]);
      expect((await printed(page)).slice(1).join(" ")).toContain("LASTWORD");
      await page.locator("#tall").fill(`${"line\n".repeat(22)}LASTLINE`);
      expect(await marked(page)).toEqual(["story", "tall"]);
      await page.locator("#story").fill("Short");
      await page.locator("#tall").fill(words(150));
      expect(await marked(page)).toEqual(["tall"]);
    } finally { await page.close(); }
  });

  it.each([
    ["the page and its body", "html{overflow:hidden}body{height:300px;overflow:hidden}", (body) => body],
    ["a container that paints nothing outside itself", ".paper{height:300px;contain:paint}", (body) => `<div class="paper">${body}</div>`],
  ])("marks an answer that %s cut off", async (name, css, wrap) => {
    const page = await open(1280, { story: `${words(700)} LASTWORD` }, form(wrap('<div id="story" contenteditable="true" aria-label="Story"></div>'), css));
    try {
      expect(await marked(page)).toEqual(["story"]);
      expect((await printed(page)).slice(1).join(" ")).toContain("LASTWORD");
    } finally { await page.close(); }
  });

  it.each([["left", false], ["center", true], ["right", true]])("finds the end of an answer that stands %s in a box wider than its container", async (align, cut) => {
    const page = await open(1280, { a: words(10) }, form(`<div style="width:400px;overflow:hidden"><input id="a" aria-label="A" style="width:690px;text-align:${align}"></div>`));
    try { expect(await marked(page)).toEqual(cut ? ["a"] : []); } finally { await page.close(); }
  });

  // #16052: the box passes its container, its short answer does not.
  it.each([
    ["by less than its own padding", "width:410px;padding:0 14px;text-align:right", "width:400px"],
    ["at the bottom only", "width:400px;height:40px;text-align:right", "width:400px;height:32px"],
  ])("adds no page for a right-aligned answer whose box passes its container %s", async (name, box, container) => {
    const page = await open(1280, { a: "Short" }, form(`<div style="${container};overflow:hidden"><input id="a" aria-label="A" style="${box}"></div>`));
    try { expect(await marked(page)).toEqual([]); } finally { await page.close(); }
  });

  const RULED = `<!doctype html><html lang="en"><head><title>Report</title><style>*{box-sizing:border-box}body{margin:0;font:16px Arial}@page{size:612pt 792pt;margin:0}.pg{break-after:auto}
    .sheet{position:relative;container-type:inline-size;overflow:hidden;width:99.6%}.sheet>img{display:block;width:100%;height:auto}.fld{position:absolute;left:var(--x);top:var(--y);width:var(--w);height:var(--h)}.fld label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    .fld input{width:100%;height:100%;padding:0 .25em;border:1px solid transparent;background:transparent;font:inherit;font-size:var(--s);line-height:1.15}</style></head><body><div class="pg"><div class="sheet"><img alt="" width="1224" height="1584" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1224' height='1584'/%3E">
    ${[1, 2, 3, 4].map((line) => `<div class="fld" style="--x:5%;--y:${50 + line * 3}%;--w:88%;--h:1.9%;--s:1.6cqw"><label for="l${line}">Describe grievance fully, line ${line}</label><input type="text" id="l${line}"></div>`).join("")}</div></div></body></html>`;

  it("prints a long answer over the empty lines of its question, each line inside its box and every word once", async () => {
    const page = await open(1000, {}, RULED);
    try {
      const said = Array.from({ length: 90 }, (_, index) => `w${index}`);
      await page.locator("#l1").fill(said.slice(0, 40).join(" "));
      const one = await printed(page);
      expect(one).toHaveLength(1);
      expect(one[0].trim().split(" ")).toEqual(said.slice(0, 40));
      await page.locator("#l1").fill(Array.from({ length: 5 }, () => said.join(" ")).join(" "));
      const two = await printed(page);
      expect(two).toHaveLength(2);
      expect(two[1]).toContain("[1] Describe grievance fully, line 1 (continued)");
      const onForm = two[0].replace("[1]", "").trim().split(/\s+/);
      const rest = two[1].split("(continued)")[1].trim().split(" ").filter((word) => /^w\d+$/.test(word));
      expect([...onForm, ...rest]).toEqual(Array.from({ length: 5 }, () => said).flat());
      await page.emulateMedia({ media: "print" });
      // Print reflow replaces the line spans, so select and measure them in one browser task.
      const ends = await page.evaluate(() => Array.from(document.querySelectorAll(".ug-line-part"), (part) => {
        const words = document.createRange();
        words.selectNodeContents(part);
        const mark = part.parentNode.querySelector(".ug-cut-mark");
        return (mark ?? part.parentNode).getBoundingClientRect()[mark ? "left" : "right"] - words.getBoundingClientRect().right;
      }));
      expect(ends).toHaveLength(4);
      for (const room of ends) expect(room).toBeGreaterThanOrEqual(0);
    } finally { await page.close(); }
  });

  it("measures a size in the box's own style by the page, and puts it back", async () => {
    const page = await open(1280, { a: words(20) }, form('<label for="a">A</label><input id="a" style="width: 90vw">'));
    try {
      expect(await marked(page)).toEqual(["a"]);
      expect(await page.locator("#a").getAttribute("style")).toBe("width: 90vw");
    } finally { await page.close(); }
  });

  it("counts the margin that a form to the paper's edge gets in Safari with its added page", async () => {
    const page = await open(1280, { a: words(23) }, form('<label for="a">A</label><input id="a"><label for="z">Z</label><input id="z" style="width:100px">', "@page{size:letter;margin:0}input{width:100%}"), true);
    try {
      await page.locator("#z").fill(words(20));
      // It fits the whole Letter page, and not the page less that margin.
      const fits = (width) => page.locator("#a").evaluate((node, at) => { node.style.width = at; const all = node.scrollWidth <= node.clientWidth; node.removeAttribute("style"); return all; }, width);
      expect([await fits("816px"), await fits("739px")]).toEqual([true, false]);
      expect(await marked(page)).toEqual(["a", "z"]);
    } finally { await page.close(); }
  });

  it("gives a copied row a mark of its own, and tells of a box without a name", async () => {
    const page = await open(1280, {}, form('<div id="rows"><div class="row"><input class="i" aria-label="Witness" style="width:120px"></div></div><div id="e" contenteditable="true" style="width:120px;height:20px;overflow:hidden"></div>'));
    try {
      await page.locator("#e").fill(words(20));
      expect(await page.locator("#ug-org-form-cut").textContent()).toBe("Prints whole with an added page: ");
      await page.locator("#e").fill("");
      await page.locator(".i").fill(`FIRST ${words(20)}`);
      await page.evaluate(() => { const copy = document.querySelector(".row").cloneNode(true); copy.querySelector("input").value = ""; document.getElementById("rows").append(copy); });
      const notes = () => page.locator(".row").evaluateAll((rows) => rows.map((row) => [row.querySelectorAll(".ug-answer-cut").length, row.querySelector(".ug-cut-mark")?.textContent ?? ""]));
      await page.locator(".i").nth(1).fill("Pat");
      expect(await notes()).toEqual([[1, "[1]"], [0, ""]]);
      await page.locator(".i").nth(1).fill(`SECOND ${words(20)}`);
      expect(await notes()).toEqual([[1, "[1]"], [1, "[2]"]]);
      expect(await page.locator("#ug-org-form-rest h3").allTextContents()).toEqual(["[1] Witness", "[2] Witness"]);
    } finally { await page.close(); }
  });
});
