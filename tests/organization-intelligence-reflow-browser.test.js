// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { build, loadConfigFromFile, preview } from "vite";
import react from "@vitejs/plugin-react";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Mount the production view and adapter: static HTML cannot exercise their
// ResizeObservers or label measurements. All data and requests stay local.
const fixtureSource = `
import React from "react";
import { createRoot } from "react-dom/client";
import { OrganizationIntelligenceView } from "/src/views/OrganizationIntelligenceView.jsx";
import { OrgStructureView } from "/src/views/OrgStructureView.jsx";
import { LanguageProvider } from "/src/lib/LanguageContext.jsx";
import { loadLanguage } from "/src/lib/i18n.js";
import { normalizeOrganizationStructure } from "/src/lib/memberApi.js";
import { CollectiveActionsView } from "/src/views/CollectiveActionsView.jsx";
import { createOrganizationIntelligenceAdapter } from "/src/features/organizationIntelligence/adapter.js";
import { ORGANIZATION_INTELLIGENCE_PREVIEW_SNAPSHOT as base } from "/tests/fixtures/retired-pre-bot/src/features/organizationIntelligence/preview.js";
import { nodes as chartNodes } from "/tests/fixtures/pr1815-chart-nodes.js";
import { threeLevelChartNodes } from "/tests/fixtures/organization-chart-three-level.js";
import "/src/sg-tokens.css";
import "/src/styles.css";
const query = new URLSearchParams(location.search);
const lang = query.get("lang") || "en";
await loadLanguage(lang);
const people = Number(query.get("people") || 5000);
// hub: person-0 knows 250 people, so a focus neighbourhood is larger than the cap.
const hub = query.has("hub");
const edges = hub ? 250 : Math.min(100, people - 1);
let fixtureNodes = chartNodes;
if (query.has("rootless")) {
  fixtureNodes = chartNodes.slice(0, 2).map((node, index, pair) => ({
    ...node, positionX: 80 + index * 20, parentId: pair[1 - index].id,
  }));
} else if (query.has("threeLevels")) {
  fixtureNodes = query.has("member") ? threeLevelChartNodes : [...threeLevelChartNodes].reverse();
} else if (query.has("managers")) {
  fixtureNodes = chartNodes.map(node => ({
    ...node, parentId: { "agency-4": "agency-3", "agency-5": "agency-2" }[node.id] ?? node.parentId,
  }));
} else if (query.has("titles")) {
  fixtureNodes = chartNodes.map(node => node.parentId ? node : {
    ...node, subtitle: "CrossDepartmentalOperationsAndWorkplaceCoordination Representative",
  });
}
const snapshot = { ...base, chartNodes: fixtureNodes,
  relationshipNodes: Array.from({ length: people }, (_, i) => ({
    id: "person-" + i,
    // long: one connected person, past the first roster and relationship pages, has an unbroken 160-character name.
    label: query.has("unbroken") || (query.has("long") && i === 60) ? "A".repeat(155) + String(i).padStart(5, "0") : "Alexandra Stephanie Montgomery Williamson " + i,
    roleLabel: "Member",
  })),
  relationships: Array.from({ length: edges }, (_, i) => ({ id: "edge-" + i, sourceId: hub ? "person-0" : "person-" + i, targetId: "person-" + (i + 1), kind: "works_with", strength: 3 })),
  topicProgress: [],
};
const actor = { userId: "fictional-reflow-reader", organizationId: base.organizationId, selectedHat: "steward", organizationRoles: ["steward"], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: true };
const adapter = createOrganizationIntelligenceAdapter({ fetchIntelligence: async () => snapshot });
const actionsClient = { rpc: async (name) => ({
  data: name === "get_collective_actions"
    ? { organizationId: base.organizationId, actions: [
      { id: "other", kind: "other", status: "published", title: "Worksite action" },
      { id: "petition", kind: "petition", status: "published", title: "Public petition" },
      { id: "closed", kind: "picket", status: "closed", title: "Past picket" },
    ] }
    : [{ selected: true, organizationId: base.organizationId, organizationRoles: [], chapterRoles: [] }],
  error: null,
}) };
const memberNodes = fixtureNodes.filter(node => node.chartKind === "union");
const memberStructure = normalizeOrganizationStructure({ organizationId: base.organizationId, charts: [{
  chartKind: "union", nodes: memberNodes, edges: memberNodes.filter(node => node.parentId).map(node => ({
    id: node.id, sourceId: node.id, targetId: node.parentId, kind: "reports_to",
  })),
}] });
const view = query.has("member")
  ? React.createElement(LanguageProvider, { lang }, React.createElement(OrgStructureView, { structure: memberStructure }))
  : query.has("actions")
  ? React.createElement(CollectiveActionsView, { actor: { ...actor, selectedHat: "member", organizationRoles: [] }, client: actionsClient })
  : React.createElement(OrganizationIntelligenceView, { actor, adapter, lang });
createRoot(document.getElementById("root")).render(React.createElement("main", { className: "sg-app", "data-workspace-theme": query.get("theme"), style: { width: "100%" } }, view));
`;

// The website's browser floor, read from vite.config.mjs (build.target) so
// this test never keeps its own copy (tooling ledger 1522); the CSS takes it
// without the language level.
async function appBrowserTargets() {
  const { config } = await loadConfigFromFile({ command: "build", mode: "development" }, "vite.config.mjs", process.cwd(), "silent");
  return config.build.target.filter((target) => !target.startsWith("es"));
}

let server, browser, cacheDir, origin;
// Tooling ledger 1511: this fixture used to run on a Vite dev server, so every
// new page fetched and evaluated hundreds of separate modules. On a loaded
// machine that alone ran cases past their 30 s limit (7 copies on 2 cores:
// 7 of 7 failed, in many different cases). The fixture is now built once into
// the bundled chunks a member's browser gets (as tests/helpers/built-app.mjs
// does for the app) and each page loads one script and one stylesheet.
beforeAll(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "org-map-reflow-"));
  const fixtureId = join(process.cwd(), "__org-map-reflow-fixture.jsx");
  const outDir = join(cacheDir, "dist");
  await build({
    configFile: false, envFile: false, root: process.cwd(), cacheDir, publicDir: false, logLevel: "error",
    plugins: [react(), {
      name: "org-map-local-reflow-fixture",
      resolveId(id) { if (id === "/__org-map-reflow-fixture.jsx" || id === fixtureId) return fixtureId; },
      load(id) { if (id === fixtureId) return fixtureSource; },
    }],
    // The script needs esnext for the fixture's top-level await; the CSS is
    // minified for the app's own browser floor (vite.config.mjs build.target),
    // as the production build does. At esnext the CSS minifier would fold
    // animation-timeline into the animation shorthand, which browsers drop.
    build: {
      outDir, emptyOutDir: true, manifest: true, target: "esnext",
      cssTarget: await appBrowserTargets(),
      rollupOptions: { input: "/__org-map-reflow-fixture.jsx" },
    },
  });
  const manifest = JSON.parse(await readFile(join(outDir, ".vite/manifest.json"), "utf8"));
  const entry = Object.values(manifest).find(chunk => chunk.isEntry);
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">'
    + (entry.css ?? []).map(file => `<link rel="stylesheet" href="/${file}">`).join("")
    + `</head><body><div id="root"></div><script type="module" src="/${entry.file}"></script></body></html>`;
  const fontFiles = new Set((await readdir(join(process.cwd(), "public/assets"))).filter((name) => name.endsWith(".woff2")));
  server = await preview({
    configFile: false, envFile: false, root: process.cwd(), logLevel: "error",
    build: { outDir }, preview: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "org-map-local-reflow-page",
      configurePreviewServer(previewServer) {
        previewServer.middlewares.use((request, response, next) => {
          const path = request.url?.split("?")[0];
          // Tooling ledger 1511: the stylesheet's @font-face rules load the
          // app's own faces from /assets/*.woff2, which live in public/ and
          // are not part of this build. Unserved, every case measured the
          // host's fallback fonts, so the map's widths followed whichever
          // fonts the machine had (the Spark's wider DejaVu Sans pushed a
          // long name's search result past a 320px viewport). Serve them as
          // the app does, so every host lays out in the same faces.
          const font = path?.match(/^\/assets\/([\w-]+\.woff2)$/)?.[1];
          if (font && fontFiles.has(font)) {
            readFile(join(process.cwd(), "public/assets", font)).then((body) => {
              response.setHeader("Content-Type", "font/woff2");
              response.end(body);
            }, next);
            return;
          }
          if (path !== "/__org-map-reflow") return next();
          response.setHeader("Content-Type", "text/html");
          response.end(html);
        });
      },
    }],
  });
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

async function localPage(query, width = 1440) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(`${origin}/__org-map-reflow?${query}`);
  if (query.includes("member=1")) await page.getByRole("button", { name: "Expand all" }).waitFor();
  else if (query.includes("actions=1")) await page.locator(".oi-action-card .oi-badge").first().waitFor();
  else if (query.includes("lang=es")) await page.locator(".oi-map__node").first().waitFor();
  else await page.getByRole("button", { name: "Neuro Map" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

// Ledger 1248: in full-root Spark shards, a staff chart at 1280 px twice hung
// for the whole 30 s case limit on its first action, the click that opens the
// chart outline (Playwright waits without a limit for a clickable element).
// The click now fails after 10 s and names the chart, so a hang reads as one.
async function openChartOutline(page, chart) {
  try {
    await page.locator(".oi-chart-outline summary").first().click({ timeout: 10_000 });
  } catch (error) {
    throw new Error(`The ${chart} outline summary was not clickable within 10 s: ${String(error?.message ?? error).split("\n")[0]}`, { cause: error });
  }
}

function graphGeometry() {
  const map = document.querySelector(".oi-map--relationships");
  const bounds = map.getBoundingClientRect();
  const pills = [...map.querySelectorAll(".oi-map__person")];
  const boxes = pills.map(pill => pill.getBoundingClientRect());
  const overlaps = boxes.flatMap((a, i) => boxes.slice(i + 1).filter(b =>
    Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1
    && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1));
  const outside = boxes.filter(box => box.left < bounds.left - 1 || box.right > bounds.right + 1
    || box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1);
  const overflowingLabels = pills.filter((pill, i) => {
    const range = document.createRange();
    range.selectNodeContents(pill.querySelector("strong"));
    return [...range.getClientRects()].some(rect => rect.left < boxes[i].left || rect.right > boxes[i].right
      || rect.top < boxes[i].top || rect.bottom > boxes[i].bottom);
  });
  return { overlaps: overlaps.length, outside: outside.length, overflowingLabels: overflowingLabels.length,
    count: pills.length, lines: map.querySelectorAll("line").length,
    pageOverflow: document.documentElement.scrollWidth > innerWidth };
}

for (const theme of ["union-ground"]) {
  it.each(["multipart", "unbroken"])(`contains full %s names without pill collisions across reflow in ${theme}`, async labels => {
    const page = await localPage(`theme=${theme}${labels === "unbroken" ? "&unbroken=1" : ""}`);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.getByRole("button", { name: "Neuro Map" }).click();
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.evaluate(graphGeometry)).toEqual({
          overlaps: 0, outside: 0, overflowingLabels: 0, count: 101, lines: 100, pageOverflow: false,
        });
      }
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  }, 30000);
}

// Ordinary names: the seven-person ring put its two lowest pills 27.8% of the
// width apart, closer than a 30% pill (#3992).
it.each([5, 7])("keeps a %i-person ring of ordinary names clear of collisions at phone widths", async people => {
  const page = await localPage(`theme=union-ground&people=${people}`);
  try {
    await page.getByRole("button", { name: "Neuro Map" }).click();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(graphGeometry)).toEqual({
        overlaps: 0, outside: 0, overflowingLabels: 0, count: people, lines: people - 1, pageOverflow: false,
      });
    }
  } finally { await page.close(); }
}, 30000);

it("scrolls the row frame back to the top so a focused person is in view", async () => {
  const page = await localPage("theme=union-ground&hub=1");
  try {
    await page.getByRole("button", { name: "Neuro Map" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    const frame = page.getByRole("region", { name: "Relationship map rows" });
    await expect.poll(() => frame.evaluate(node => node.querySelectorAll(".oi-map__person").length)).toBe(200);
    expect(await frame.evaluate(node => { node.scrollTop = 600; return node.scrollTop; })).toBeGreaterThan(400);
    await page.getByLabel("Focus the map on one person").fill("Williamson 7");
    await page.getByRole("button", { name: "Focus on Alexandra Stephanie Montgomery Williamson 7", exact: true }).click();
    await expect.poll(() => frame.evaluate(node => {
      const focus = node.querySelector(".oi-map__person--focus");
      const box = focus?.getBoundingClientRect(); const view = node.getBoundingClientRect();
      return { scrollTop: node.scrollTop, name: focus?.querySelector("strong")?.textContent ?? null, count: node.querySelectorAll(".oi-map__person").length,
        inView: Boolean(box) && box.top >= view.top - 1 && box.bottom <= view.bottom + 1 };
    })).toEqual({ scrollTop: 0, name: "Alexandra Stephanie Montgomery Williamson 7", count: 200, inView: true });
    // Choosing the person already in focus scrolls back up as well.
    expect(await frame.evaluate(node => { node.scrollTop = 600; return node.scrollTop; })).toBeGreaterThan(400);
    await page.getByLabel("Focus the map on one person").fill("Williamson 7");
    await page.getByRole("button", { name: "Focus on Alexandra Stephanie Montgomery Williamson 7", exact: true }).click();
    await expect.poll(() => frame.evaluate(node => ({ scrollTop: node.scrollTop, name: node.querySelector(".oi-map__person--focus strong").textContent }))).toEqual({ scrollTop: 0, name: "Alexandra Stephanie Montgomery Williamson 7" });
  } finally { await page.close(); }
}, 30000);

// The relationship rows list already makes this card about 20px wider than a
// 320px viewport (its own record); the search result and the legend must not
// widen it further and must stay inside the viewport.
it("keeps a long unbroken name inside the card in the search results and the legend", async () => {
  const page = await localPage("theme=union-ground&long=1");
  try {
    await page.getByRole("button", { name: "Neuro Map" }).click();
    await page.setViewportSize({ width: 320, height: 900 });
    await page.getByLabel("Focus the map on one person").fill("AAAAAA");
    const match = page.getByRole("button", { name: /^Focus on AAAA/ });
    await expect.poll(() => match.evaluate(node => { const box = node.getBoundingClientRect(); const card = node.closest(".oi-card").getBoundingClientRect(); return { fits: box.right <= card.right + 1 && box.left >= card.left - 1, inViewport: box.right <= innerWidth + 1, tall: box.height >= 48, pageOverflow: document.documentElement.scrollWidth > innerWidth }; })).toEqual({ fits: true, inViewport: true, tall: true, pageOverflow: false });
    await match.click();
    await expect.poll(() => page.evaluate(() => { const legend = [...document.querySelectorAll(".oi-map-hint")].at(-1); const box = legend.getBoundingClientRect(); const card = legend.closest(".oi-card").getBoundingClientRect(); return { focused: legend.textContent.startsWith("The map shows AAAA"), fits: box.right <= card.right + 1, inViewport: box.right <= innerWidth + 1, pageOverflow: document.documentElement.scrollWidth > innerWidth }; })).toEqual({ focused: true, fits: true, inViewport: true, pageOverflow: false });
  } finally { await page.close(); }
}, 30000);

it.each([2, 3, 7])("keeps tall labels contained in a %i-person connected map", async people => {
  const page = await localPage(`theme=union-ground&people=${people}&unbroken=1`);
  try {
    await page.getByRole("button", { name: "Neuro Map" }).click();
    await page.setViewportSize({ width: 320, height: 900 });
    await expect.poll(() => page.evaluate(graphGeometry)).toEqual({
      overlaps: 0, outside: 0, overflowingLabels: 0, count: people, lines: people - 1, pageOverflow: false,
    });
  } finally { await page.close(); }
}, 30000);

it.each(["member", "staff"])("opens the %s chart centred and fitted without overlaps", async surface => {
  const page = await localPage(`theme=union-ground&titles=1${surface === "member" ? "&member=1" : ""}`, 390);
  try {
    const frames = page.locator(".oi-chart-fit, .oi-map-scroll");
    for (const width of [390, 768, 1680]) {
      await page.setViewportSize({ width, height: 900 });
      const geometry = await frames.evaluateAll(elements => elements.map(frame => {
        const bounds = frame.getBoundingClientRect();
        const cards = [...frame.querySelectorAll(".oi-map__node")];
        const boxes = cards.map(card => card.getBoundingClientRect());
        const root = cards.find(card => /Human Services Agency|Statewide Council/.test(card.querySelector("strong").textContent)).getBoundingClientRect();
        return {
          count: cards.length,
          fitted: frame.scrollWidth <= frame.clientWidth + 1 && boxes.every(box => box.left >= bounds.left - 1 && box.right <= bounds.right + 1),
          centred: Math.abs(root.left + root.right - bounds.left - bounds.right) < 3,
          overlaps: boxes.flatMap((a, i) => boxes.slice(i + 1).filter(b =>
            Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1 && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1)).length,
          fillsSection: !frame.closest(".oi-shell") || bounds.width >= frame.closest(".oi-shell").clientWidth * .8,
        };
      }));
      expect(geometry).toEqual(Array.from({ length: surface === "member" ? 1 : 2 }, () => ({
        count: 25, fitted: true, centred: true, overlaps: 0, fillsSection: true,
      })));
    }
    await page.setViewportSize({ width: 390, height: 900 });
    const frame = frames.first();
    await frame.focus();
    await page.keyboard.press("End");
    await expect.poll(() => frame.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return element.querySelector(".oi-chart-fit__cards > :last-child").getBoundingClientRect().bottom <= rect.bottom;
    })).toBe(true);
  } finally { await page.close(); }
}, 30000);

it("uses the staff workspace width for the Spanish heading", async () => {
  const page = await localPage("theme=union-ground&lang=es", 1680);
  try {
    const heading = await page.locator(".oi-hero h1").evaluate(element => ({
      width: element.clientWidth,
      height: element.clientHeight,
      shell: element.closest(".oi-shell").clientWidth,
    }));
    expect(heading.width).toBeGreaterThanOrEqual(heading.shell * .9);
    expect(heading.height).toBeLessThan(80);
    expect(await page.locator(".oi-chart-fit__reporting").first().textContent()).toContain("Reporta a: Human Services Agency");
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(2200);
    const outline = page.locator(".oi-chart-outline").first();
    expect(await outline.locator(".oi-tree__node").first().isVisible()).toBe(false);
    await outline.locator("summary").press("Enter");
    expect(await outline.locator(".oi-tree__node").first().isVisible()).toBe(true);
  } finally { await page.close(); }
}, 30000);

it("names the actual manager after cards wrap into other rows", async () => {
  const page = await localPage("theme=union-ground&managers=1", 390);
  try {
    const cards = page.getByRole("group", { name: "Agency", exact: true }).locator(".oi-map__node");
    for (const [report, manager] of [["03", "02"], ["04", "01"]]) {
      const card = cards.filter({ has: page.getByText(`Regional operations division ${report}`, { exact: true }) });
      expect(await card.locator(".oi-chart-fit__reporting").textContent()).toBe(`Reports to: Regional operations division ${manager}`);
    }
  } finally { await page.close(); }
}, 30000);

it.each(["member", "staff"])("follows the %s outline across three chart levels", async surface => {
  const page = await localPage(`theme=union-ground&threeLevels=1${surface === "member" ? "&member=1" : ""}`, 1280);
  try {
    if (surface === "staff") await openChartOutline(page, "three-level staff chart at 1280 px");
    const outline = surface === "member"
      ? page.locator(".orgstructure-tree__node > strong")
      : page.locator(".oi-chart-outline").first().locator(".oi-tree__node > strong");
    const expected = [
      surface === "member" ? "Harbor County Council" : "Harbor County Services",
      "Member Services", "Intake coordinator", "Case advisor", "Member liaison",
      "Field Operations", "Worksite organizer", "Chapter liaison", "Field coordinator",
      "Training & Development", "Training facilitator", "Program coordinator", "Learning advisor",
    ];
    expect(await outline.allTextContents()).toEqual(expected);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.locator(".oi-chart-fit").first().locator(".oi-map__node > strong").allTextContents()).toEqual(expected);
    }
  } finally { await page.close(); }
}, 30000);

it("keeps both chart roots visible when their mounted frames narrow", async () => {
  const page = await localPage("theme=union-ground");
  try {
    for (const button of await page.getByRole("button", { name: "Diagram view" }).all()) await button.click();
    expect(await page.locator(".oi-map-scroll").count()).toBe(2);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.locator(".oi-map-scroll").evaluateAll(frames => frames.every((frame, index) => {
        const name = ["Human Services Agency", "Statewide Council"][index];
        const root = [...frame.querySelectorAll(".oi-map__node")].find(node => node.textContent.includes(name));
        const bounds = frame.getBoundingClientRect(), box = root.getBoundingClientRect();
        return box.left >= bounds.left && box.right <= bounds.right;
      }))).toBe(true);
    }
  } finally { await page.close(); }
}, 30000);

it("opens a rootless chart on a visible card and keeps horizontal panning", async () => {
  const page = await localPage("theme=union-ground&rootless=1", 320);
  try {
    await page.getByRole("button", { name: "Diagram view" }).click();
    const frame = page.getByRole("group", { name: "Saved chart layout: Agency" });
    const initial = await frame.evaluate(element => {
      const view = element.getBoundingClientRect();
      const card = element.querySelector(".oi-map__node").getBoundingClientRect();
      return {
        centered: Math.abs(view.left + view.right - card.left - card.right) < 3,
        scrollable: element.scrollWidth > element.clientWidth,
      };
    });
    expect(initial).toEqual({ centered: true, scrollable: true });
    await frame.evaluate(element => { element.scrollLeft = 0; });
    await page.setViewportSize({ width: 390, height: 900 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await frame.evaluate(element => element.scrollLeft)).toBe(0);
  } finally { await page.close(); }
}, 30000);

it.each([1280, 320])("shows staff chart labels and full subtitles at %i px", async width => {
  const page = await localPage("theme=union-ground&titles=1", width);
  try {
    const roots = page.locator(".oi-chart-fit__root .oi-map__node");
    expect(await roots.evaluateAll(cards => cards.map(card => {
      const title = card.querySelector("small");
      const range = document.createRange();
      range.selectNodeContents(title);
      const bounds = title.getBoundingClientRect();
      const text = [...range.getClientRects()];
      return {
        minFont: Math.min(...[...card.querySelectorAll("span, strong, small")].map(label => parseFloat(getComputedStyle(label).fontSize))),
        fullTitle: text.length > 1 && text.every(rect => rect.left >= bounds.left && rect.right <= bounds.right + 1
          && rect.top >= bounds.top && rect.bottom <= bounds.bottom + 1),
      };
    }))).toEqual([{ minFont: 11, fullTitle: true }, { minFont: 11, fullTitle: true }]);
    await openChartOutline(page, `staff chart with titles at ${width} px`);
    const outlineBadge = page.locator(".oi-tree__node").filter({ hasText: "Human Services Agency" }).locator(".oi-badge").first();
    expect(await outlineBadge.evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(11);
  } finally { await page.close(); }
}, 30000);

// #12841 (U07-111): every organization badge is 12 px, never the 9 px micro size.
it("keeps collective-action kind and status badges at least 12px", async () => {
  const page = await localPage("theme=union-ground&actions=1");
  try {
    const badges = page.locator(".oi-action-card :is(.oi-badge, .oi-status)");
    await expect.poll(() => badges.allTextContents()).toEqual(["Petition", "Published", "Other", "Published", "Picket", "Closed"]);
    expect(await badges.evaluateAll(elements =>
      Math.min(...elements.map(element => parseFloat(getComputedStyle(element).fontSize))))).toBeGreaterThanOrEqual(12);
    const closed = page.locator(".oi-action-card .oi-status--closed");
    expect(await closed.evaluate(element => {
      const { fontSize, color, backgroundColor } = getComputedStyle(element);
      return { fontSize, color, backgroundColor };
    })).toEqual({
      fontSize: "12px",
      color: "rgb(61, 74, 68)",
      backgroundColor: "rgb(235, 231, 220)",
    });
  } finally { await page.close(); }
}, 30000);

// #12790 (U06-115, U06-120): a member's chart grows to its cards. The shared
// min(34rem, 65vh) box cut the fourth row of people through the middle, with
// no sign that the box scrolled. The staff organization map keeps its box.
it("grows the member chart to its cards so no row is cut at the box's edge", async () => {
  const page = await localPage("theme=union-ground&titles=1&member=1", 1440);
  try {
    for (const height of [900, 700]) {
      await page.setViewportSize({ width: 1440, height });
      const frame = await page.locator(".orgstructure .oi-chart-fit").evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const cards = [...element.querySelectorAll(".oi-map__node")];
        return {
          cards: cards.length,
          innerScroll: element.scrollHeight > element.clientHeight + 1,
          cut: cards.filter(card => card.getBoundingClientRect().bottom > bounds.bottom + 0.5).length,
        };
      });
      expect(frame).toEqual({ cards: 25, innerScroll: false, cut: 0 });
    }
  } finally { await page.close(); }
}, 30000);

// #12790 (U07-87, U07-94): the staff organization map keeps its box, and a
// chart taller than it fades out at the bottom edge while cards remain below,
// instead of cutting the last visible row through the middle with no sign that
// the box scrolls. At the end of the box there is no fade.
it("fades a staff chart's bottom edge while more cards are below it", async () => {
  const page = await localPage("theme=union-ground&titles=1", 1440);
  try {
    await page.setViewportSize({ width: 1440, height: 700 });
    const frame = page.locator(".oi-chart-fit").first();
    const read = () => frame.evaluate(element => ({
      scrolls: element.scrollHeight > element.clientHeight + 1,
      fade: getComputedStyle(element).getPropertyValue("--oi-chart-fade").trim(),
    }));
    await frame.evaluate(element => { element.scrollTop = 0; });
    await expect.poll(read).toEqual({ scrolls: true, fade: "56px" });
    await frame.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect.poll(read).toEqual({ scrolls: true, fade: "0px" });
  } finally { await page.close(); }
}, 30000);

// Tooling ledger 1511: the measurements above hold only in the app's own
// faces; with the host's fallback fonts they changed from machine to machine.
it("lays the map out in the app's own faces, not the host's fallback fonts", async () => {
  const page = await localPage("theme=union-ground&long=1");
  try {
    const faces = await page.evaluate(async () => {
      await document.fonts.load('16px "Public Sans"');
      return [...document.fonts].filter((face) => face.status === "loaded").map((face) => face.family.replace(/"/g, ""));
    });
    expect(faces).toContain("Public Sans");
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".oi-card")).fontFamily)).toMatch(/^"?Public Sans"?/);
  } finally { await page.close(); }
}, 30000);
