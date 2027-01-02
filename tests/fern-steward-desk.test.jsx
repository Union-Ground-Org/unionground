import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { primeDemoData } from "../src/data/demoData.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { StewardView } from "../src/views/StewardView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { primeDemoHat } from "./helpers/demoHat.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
  primeDemoData(fallbackData);
});

const kpis = { openRequests: 29, membersCovered: 680, awaitingReply: 8, broadcasts30d: 0 };
const desk = { kpis, queue: [], caseload: [], threads: [], broadcasts: [], formsInbox: [] };
const loadSnapshot = (overrides = {}) => vi.fn().mockResolvedValue({ ...desk, ...overrides });
const fixtureCase = (id, step, status = "active") => ({ id, step, status, title: `Case ${id}`, reference: `REF-${id}`, updates: [] });

function showDesk(path, loadDesk, { lang = "en", ...api } = {}) {
  window.history.replaceState({}, "", path);
  return render(<WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
    <LanguageProvider lang={lang}>
      <WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()} menu={false}>
        <StewardView data={{ member: { id: "fixture-steward" } }} api={{ loadDesk, ...api }} onNotice={vi.fn()} onOpenTasks={vi.fn()} />
      </WorkspacePages>
    </LanguageProvider>
  </WorkspaceThemeContext.Provider>);
}

it.each(["classic", "alt"])("uses the signed-in Steward overview and real figures in the %s shell", async (shell) => {
  primeDemoData({ ...fallbackData, stewardDesk: { ...fallbackData.stewardDesk, kpis } });
  primeDemoHat("steward");
  window.history.replaceState({}, "", `/m/steward?demo=1&shell=${shell}`);
  const view = render(<App />);
  await screen.findByRole("heading", { level: 1, name: "Committee desk" });
  await screen.findByText("Open requests");
  const tileList = view.container.querySelector(".fern-desk-summary__tiles");
  expect(tileList).toBeVisible();
  expect([...tileList.querySelectorAll("dd strong")].map(node => node.textContent)).toEqual(["29", "8", "680", "0"]);
  expect(tileList).toHaveTextContent("Open requests");
  expect(tileList).toHaveTextContent("Broadcasts · 30 days");
  expect(screen.queryByRole("heading", { name: "Active issues by step" })).not.toBeInTheDocument();
  expect(view.container.querySelector("#steward-requests")).toBeNull();
  expect(view.container.querySelector("#steward-caseload")).toBeNull();
});

it("keeps unavailable counts distinct and never fetches hidden queues for the overview", async () => {
  const loadDesk = loadSnapshot({ kpis: { openRequests: null, membersCovered: 680, membersCoveredIsEstimate: true, awaitingReply: null, broadcasts30d: null, unavailable: true } });
  showDesk("/m/steward", loadDesk);
  const profileLabel = await screen.findByText("Estimated worker profiles");
  expect(profileLabel.nextElementSibling).toHaveTextContent("680");
  expect(screen.getAllByText("—")).toHaveLength(3);
  expect(screen.getByText(/The desk counts could not load/)).toBeVisible();
  expect(loadDesk).toHaveBeenCalledExactlyOnceWith({ overviewOnly: true });
});

it.each([
  [[], false, /No issues are assigned to you/],
  [[fixtureCase("closed", "Closed", "resolved")], false, "REF-closed"],
  [[fixtureCase("hidden", "Step 2")], true, /Your issues could not be loaded/],
])("does not add a step chart to an empty, resolved-only or unavailable active caseload", async (caseload, caseloadUnavailable, text) => {
  showDesk("/m/steward/caseload", loadSnapshot({ caseload, caseloadUnavailable }));
  await screen.findByText(text);
  expect(screen.queryByRole("figure", { name: "Active issues by step" })).not.toBeInTheDocument();
});

function luminance(color) {
  return color.match(/[\d.]+/g).slice(0, 3).map(value => Number(value) / 255)
    .reduce((sum, c, index) => sum + (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index], 0);
}

function contrast(fg, bg) {
  const [dark, light] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

it("keeps filled actions' outside 3px focus and readable Spanish states on actual Fern surfaces", async () => {
  const queue = ["requested", "acknowledged", "closed"].map((status, i) => ({
    id: String(i), memberName: `Persona ${i}`, memberInitials: "P", status, createdAt: "2026-11-01T15:00:00Z",
  }));
  let view = showDesk("/m/steward/requests", loadSnapshot({ queue }), { lang: "es" });
  const open = await screen.findByRole("button", { name: "Persona 0" });
  expect(view.container.querySelector("[data-fern-steward-tool]")).toHaveAttribute("data-fern-steward-tool", "steward-requests");
  const requests = view.container.innerHTML;
  fireEvent.click(open);
  expect(screen.getByRole("dialog")).toHaveTextContent("Persona 0");

  cleanup();
  view = showDesk("/m/steward", vi.fn().mockRejectedValue(new Error("Reader unavailable")), { lang: "es" });
  await screen.findByText("No se pudo cargar el escritorio del comité.");
  const failure = view.container.innerHTML;

  cleanup();
  view = showDesk("/m/steward", loadSnapshot({ kpis: { ...kpis, membersCovered: 1506 } }), { lang: "es" });
  await screen.findByText("Solicitudes abiertas");
  expect(within(view.container.querySelector(".fern-desk-summary")).getByText("1.506")).toBeVisible();
  const overview = view.container.innerHTML;
  const css = (await Promise.all(["sg-tokens.css", "styles.css", "fern-theme.css", "views/stewardRequests.css", "views/fern-steward-desk.css", "views/fern-steward-tools.css"]
    .map(file => readFile(resolve("src", file), "utf8")))).join("\n");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", colorScheme: "dark" });
    const load = async (markup) => {
      await page.setContent(`<!doctype html><html lang="es"><main class="sg-app" data-workspace-theme="union-ground" data-fern-layout>${markup}</main></html>`);
      await page.addStyleTag({ content: css });
    };
    const auditText = async (selectors, expected) => {
      const paint = await page.locator(selectors).evaluateAll(nodes => nodes.map(node => {
        let surface = node;
        while (surface && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
        const bg = getComputedStyle(surface);
        const { color, textTransform } = getComputedStyle(node);
        return { color, textTransform, colors: [bg.backgroundColor, ...(bg.backgroundImage.match(/rgb\([^)]*\)/g) || [])] };
      }));
      expect(paint).toHaveLength(expected);
      for (const { color, colors, textTransform } of paint) {
        expect(textTransform).toBe("none");
        for (const bg of colors) expect(contrast(color, bg)).toBeGreaterThanOrEqual(4.5);
      }
    };
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await load(overview);
      await auditText(".fern-desk-summary__tile:first-child :is(dt, strong, dd > span)", 3);
      expect(await page.locator(".fern-desk-summary__tile").first().evaluate(node => getComputedStyle(node).animationName)).toBe("none");
      await load(requests);
      await auditText(".cwk-request .cwk-chip, .cwk-request .cwk-av", 6);
      await auditText(".phead__title, .cwk-count", 2);
      expect(await page.locator(".cwk-panel").evaluate(node => getComputedStyle(node).animationName)).toBe("none");
      const opener = page.getByRole("button", { name: "Persona 0" });
      await opener.focus();
      expect(await opener.evaluate(node => node.offsetHeight)).toBeGreaterThanOrEqual(44);
      expect(await opener.evaluate(node => {
        const style = getComputedStyle(node);
        return { width: style.outlineWidth, offset: style.outlineOffset };
      })).toEqual({ width: "3px", offset: "3px" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await load(failure);
      await auditText(".cwk-alert p", 1);
      await page.keyboard.press("Tab");
      const buttons = page.locator(".cwk-btn--green");
      expect(await buttons.count()).toBe(2);
      for (const button of await buttons.all()) {
        await button.focus();
        const ring = await button.evaluate(node => {
          const s = getComputedStyle(node);
          let surface = node.parentElement;
          while (surface && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
          return { focus: node.matches(":focus-visible"), style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset,
            fg: s.outlineColor, bg: getComputedStyle(surface).backgroundColor };
        });
        expect(ring).toMatchObject({ focus: true, style: "solid", width: "3px", offset: "2px" });
        expect(contrast(ring.fg, ring.bg)).toBeGreaterThanOrEqual(3);
      }
    }
  } finally { await browser.close(); }
}, BROWSER_HOOK_TIMEOUT);
