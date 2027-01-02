import { readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { render } from "@testing-library/react";
import { afterAll, beforeAll, expect, it } from "vitest";
import { NumbersView } from "../src/views/NumbersView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WORKLOAD_CATEGORY_KEYS } from "../src/lib/workloadCategories.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

// The actual chart marks must resolve the six agreed colours in Chromium;
// a CSS-variable name in the DOM alone does not prove a bar is painted.
const css = (await Promise.all(["sg-tokens.css", "styles.css", "fern-theme.css", "features/analytics/analyticsCore.css", "views/fern-numbers-pulse.css", "alt/styles/design.css", "alt/styles/pages-takepart.css", "alt/styles/legacy-adapter.css"]
  .map((file) => readFile(join(process.cwd(), "src", file), "utf8")))).join("\n");
let browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); });

it.each([false, true])("paints report categories and workload with the series palette (alt=%s)", async (alt) => {
  const counts = Object.fromEntries(WORKLOAD_CATEGORY_KEYS.map((key) => [key, 1]));
  const data = { member: { id: "reports-browser-fixture" }, reportCard: null, reportCardUnavailable: true,
    metrics: { casesHandled: 6, caseTypes: ["Discipline", "Pay", "Leave", "Safety", "Policy", "Other"].map((label) => ({ label, value: 1 })) },
    workload: { entries: [{ counts, dateLabel: "First" }, { counts, dateLabel: "Second" }] } };
  const { container } = render(<LanguageProvider lang="es"><NumbersView alt={alt} data={data} onRetryReport={async () => {}} /></LanguageProvider>);
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 }, reducedMotion: "reduce" });
  await page.route("**/*", (route) => route.abort());
  try {
    await page.setContent(`<div class="sg-app${alt ? " ugalt" : ""}" data-workspace-theme="union-ground">${container.innerHTML}</div>`);
    await page.addStyleTag({ content: css });
    const readColours = async () => page.evaluate((alternate) => ({
      colours: [...document.querySelectorAll(alternate ? ".ug-ta-hbar-track i" : ".reports-row__track > span")].map((node) => getComputedStyle(node).backgroundColor),
      workload: [...document.querySelectorAll(alternate ? "rect.arrive-y" : ".reports-spark > span")].map((node) => alternate ? getComputedStyle(node).fill : getComputedStyle(node).backgroundColor),
    }), alt);
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      const result = await readColours();
      const visibleBars = page.locator(alt ? ".ug-ta-hbar-track i" : ".reports-row__track > span");
      expect(await visibleBars.first().evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThan(0);
      expect(result.colours).toEqual(["rgb(19, 124, 84)", "rgb(20, 115, 230)", "rgb(138, 90, 0)", "rgb(125, 63, 181)", "rgb(194, 91, 58)", "rgb(0, 134, 163)"]);
      expect(result.workload).toEqual(["rgb(19, 124, 84)", "rgb(19, 124, 84)"]);
    }
    expect(await page.getByRole("alert").textContent()).toBe("No se pudo cargar tu reporte de participación.");
    expect(await page.getByRole("button", { name: "Intentar de nuevo" }).isVisible()).toBe(true);
    await page.setViewportSize({ width: 320, height: 800 });
    const report = page.getByRole("region", { name: "Reporte de participación" });
    expect(await report.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    if (process.env.REPORTS_SCREENSHOTS_DIR) {
      await mkdir(process.env.REPORTS_SCREENSHOTS_DIR, { recursive: true });
      await page.setViewportSize({ width: 1200, height: 1000 });
      await page.screenshot({ path: join(process.env.REPORTS_SCREENSHOTS_DIR, `reports-${alt ? "alternate" : "classic"}.png`), fullPage: true });
    }
  } finally { await page.close(); }
});
