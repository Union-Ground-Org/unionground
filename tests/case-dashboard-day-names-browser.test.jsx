// #16739: in the case dashboards' chart of coming deadlines, the coordinator's
// desk broke the names of the days inside the word ("Tom/orro/w"), and on a phone
// at 200% zoom (195 px) the steward's day columns ran out of their card. Only a
// real browser lays words out. The styles go in as the website loads them, the
// head's sheet first and the desk's own after it: in another order the phone's
// rules lose to the desktop's.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CaseDashboards } from "../src/components/CaseDashboards.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { readRouteStyles } from "../scripts/lib/route-styles.mjs";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

const read = (path) => readFileSync(resolve("src", path), "utf8");
const routes = readRouteStyles(process.cwd());
const zoomed = ["shared", "signedOut", "signedIn", "windows", "newView"].map((name) => read(`zoomedPhone/${name}.css`));
const styles = [read("sg-tokens.css"), routes.critical, ...["coordinator-theme.css", "motion.css", "popups.css", "fern-theme.css"].map(read), ...zoomed,
  routes.cdash, read("components/CaseDashboards.css"), read("views/fern-coordinator-tools.css")].join("\n");

const counts = [3, 12, 128, 4, 0, 7, 1];
const aggregates = { byStep: [{ step: "Step 1", caseCount: 3 }], overdue: [], byAssignee: [], medianDays: [],
  dueSoon: counts.flatMap((count, daysOut) => (count ? [{ daysOut, deadlineCount: count, caseCount: count }] : [])) };
const DAYS = {
  en: ["Today", "Tomorrow", "In 2 days", "In 3 days", "In 4 days", "In 5 days", "In 6 days"],
  es: ["Hoy", "Mañana", "En 2 días", "En 3 días", "En 4 días", "En 5 días", "En 6 días"],
};

let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

// Runs in the page: where each day's name, count and bar stand.
function readColumns() {
  const card = document.querySelector(".cdash-columns").closest(".cdash-chart").getBoundingClientRect();
  const lines = (node, from, to) => {
    const range = document.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    return [...range.getClientRects()].filter((box) => box.width > 0.5);
  };
  const labels = [...document.querySelectorAll(".cdash-columns__label")];
  const words = [...labels, ...[...document.querySelectorAll(".cdash-columns__value")].filter((value) => value.textContent)];
  const boxes = words.map((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const text = [...range.getClientRects()].filter((box) => box.width > 0.5);
    return { text: element.textContent, left: Math.min(...text.map((box) => box.left)), right: Math.max(...text.map((box) => box.right)), top: Math.min(...text.map((box) => box.top)), bottom: Math.max(...text.map((box) => box.bottom)) };
  });
  return {
    names: labels.map((label) => label.textContent),
    sizes: [...new Set(labels.map((label) => getComputedStyle(label).fontSize))],
    broken: labels.flatMap((label) => [...label.textContent.matchAll(/\p{L}+/gu)].filter((word) => {
      const parts = lines(label.firstChild, word.index, word.index + word[0].length);
      return Math.abs(parts[0].top - parts.at(-1).top) > 4;
    }).map((word) => word[0])),
    outside: boxes.filter((box) => box.left < card.left || box.right > card.right).map((box) => box.text),
    touching: boxes.flatMap((one, index) => boxes.slice(index + 1).filter((other) => one.left < other.right + 1 && other.left < one.right + 1 && one.top < other.bottom - 2 && other.top < one.bottom - 2).map((other) => `${one.text} / ${other.text}`)),
    rows: new Set([...document.querySelectorAll(".cdash-columns__slot")].map((slot) => Math.round(slot.getBoundingClientRect().top))).size,
    tallest: Math.max(...[...document.querySelectorAll(".cdash-columns__bar")].map((bar) => bar.getBoundingClientRect().height)),
  };
}

describe.each(["en", "es"])("the days of the deadline chart (%s)", (lang) => {
  it.each([
    ["coordinator", 1280], ["coordinator", 390], ["coordinator", 320], ["coordinator", 280], ["coordinator", 195],
    ["steward", 1280], ["steward", 390], ["steward", 320], ["steward", 280], ["steward", 195],
  ])("stand whole and inside their card on the %s's desk at %i px", async (desk, width) => {
    const view = render(<LanguageProvider lang={lang}><CaseDashboards api={{ loadCaseDashboards: async () => aggregates }} caseListPath="/m/steward" /></LanguageProvider>);
    await waitFor(() => expect(view.container.querySelectorAll(".cdash-columns__slot")).toHaveLength(7));
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    try {
      await page.route("**/*", (route) => {
        const { pathname } = new URL(route.request().url());
        return /^\/assets\/[\w-]+\.woff2$/.test(pathname) ? route.fulfill({ path: resolve("public", pathname.slice(1)), contentType: "font/woff2" }) : route.abort();
      });
      // Three cards stand in a row on a desktop, each about 307 px wide.
      await page.setContent(`<base href="http://127.0.0.1:56810/"><div class="sg-app" data-workspace-theme="union-ground" data-fern-layout=""><main style="box-sizing:border-box;width:100%;max-width:${width > 1000 ? 988 : width}px;padding:0 ${width > 1000 ? 0 : 12}px"><div ${desk === "coordinator" ? 'data-fern-coordinator-tool=""' : ""}>${view.container.innerHTML}</div></main></div>`);
      await page.addStyleTag({ content: styles });
      await page.evaluate(() => document.fonts.ready);
      const read = await page.evaluate(readColumns);
      expect(read).toMatchObject({ names: DAYS[lang], sizes: ["11px"], broken: [], outside: [], touching: [] });
      if (width >= 320) expect(read.rows).toBe(1);
      expect(read.tallest).toBeGreaterThan(36);
    } finally {
      await page.close();
      view.unmount();
    }
  });
});
