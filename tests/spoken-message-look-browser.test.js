// @vitest-environment node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import postcss from "postcss";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import SpokenMessage from "../src/components/SpokenMessage.jsx";

// #17086: the shared spoken line is a div, because Orca drops the second of two
// live p lines. It must look like the p it stands for wherever a style rule
// that names p can reach it. Each such rule names both; here every one of them
// is built as a small page from its own selector and the two forms are compared.
const SPOKEN = ":is(p, div:where([data-spoken]))";
const MARK = "div:where([data-spoken])";
const files = execFileSync("git", ["ls-files", "src/*.css"], { encoding: "utf8" }).trim().split("\n");
const sheets = files.map((file) => readFileSync(file, "utf8"));
const selectors = [];
for (const sheet of sheets) postcss.parse(sheet).walkRules((rule) => { for (const one of rule.selectors) if (one.includes(MARK)) selectors.push(one.replace(/\s+/g, " ")); });

// Ancestors and classes a selector asks for, as markup around a line.
function page(selector, line) {
  const plain = selector.replace(SPOKEN, "LINE").replaceAll(SPOKEN, "p").replace(/:is\([^()]*\bp, div:where\(\[data-spoken\]\)[^]*?\)(?=$|[\s.:[])/, "LINE")
    .replace(/:where\(:not\([^]*?\)\)/g, "").replace(/:where\((\.[\w-]+)\)/g, "$1").replace(/:[\w-]+/g, "");
  const [before, after = ""] = plain.split("LINE");
  const own = [...(after.split(" ")[0].matchAll(/\.([\w-]+)/g))].map((match) => match[1]).join(" ");
  const around = before.replace(/[>+~]/g, " ").trim().split(/\s+/).filter(Boolean).map((part) => ({
    tag: /^[a-z][\w-]*/.exec(part)?.[0] ?? "div",
    classes: [...part.matchAll(/\.([\w-]+)/g)].map((match) => match[1]).join(" "),
  }));
  const open = around.map(({ tag, classes }) => `<${tag} class="${classes}">`).join("");
  const close = [...around].reverse().map(({ tag }) => `</${tag}>`).join("");
  return `${open}<h3>Title</h3>${line(own, {})}${line(own, { urgent: true })}<span>next</span>${line(own, {})}${close}`;
}
const draw = (as) => (className, props) => renderToStaticMarkup(createElement(SpokenMessage, { as, className, "data-line": "", ...props }, "Saved. 3 results left to read on this page, in a sentence long enough to wrap."));

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

it("names the spoken line beside p with the weight of p, so no other rule wins or loses", () => {
  // This edition has 61 such rules: the sheets of left-out pages are gone.
  expect(selectors.length).toBeGreaterThan(60);
  for (const one of selectors) expect(one).toMatch(/:is\((?:[^()]*, )?p, div:where\(\[data-spoken\]\)/);
});

it.each([320, 1200])("looks like the p it stands for at %i px", async (width) => {
  const tab = await browser.newPage({ viewport: { width, height: 900 } });
  try {
    await tab.setContent(`<!doctype html><html lang="en"><body class="sg-app"><main id="root"></main></body></html>`);
    for (const content of sheets) await tab.addStyleTag({ content: content.replace(/@import[^;]+;/g, "") });
    const cases = ["", ...selectors].map((one) => ({ one: one || "(no rule)", p: page(one || SPOKEN, draw("p")), div: page(one || SPOKEN, draw(undefined)) }));
    const wrong = await tab.evaluate((all) => {
      const root = document.getElementById("root");
      const read = (html) => { root.innerHTML = html; return [...root.querySelectorAll("[data-line]")].map((line) => {
        const style = getComputedStyle(line); const box = line.getBoundingClientRect(); const out = { tag: line.localName, box: [box.x, box.y, box.width, box.height].join() };
        for (const name of style) out[name] = style.getPropertyValue(name); return out; }); };
      const found = [];
      for (const { one, p, div } of all) { const was = read(p); const is = read(div);
        if (was.length !== 3 || was[0].tag !== "p" || is[0].tag !== "div") found.push(`${one}: not drawn`);
        was.forEach((line, i) => { for (const name of Object.keys(line)) if (name !== "tag" && name !== "unicode-bidi" && line[name] !== is[i][name]) found.push(`${one} [${i}] ${name}: ${line[name]} -> ${is[i][name]}`); }); }
      return found;
    }, cases);
    expect(wrong).toEqual([]);
  } finally { await tab.close(); }
}, 60_000);
