// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import { chromium } from "@playwright/test";
import { expect as browserExpect } from "./helpers/browser-expect.js";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
let browser, server, origin, cache;
beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), "organization-groups-"));
  server = await createServer({ configFile: false, envFile: false, root: process.cwd(), cacheDir: cache, plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null } });
  await server.listen(); origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); await server?.close(); if (cache) await rm(cache, { recursive: true, force: true }); });

// Runs in the page: the words, controls and reflow of what `scope` shows.
function measure(scope) {
  const linear = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  const rgb = s => s.match(/[\d.]+/g).map(Number);
  const lum = a => a.slice(0, 3).map(linear).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const bg = node => { for (let n = node; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length === 3 || c[3] >= .999) return c; } return [255, 255, 255]; };
  const ratio = (fg, back) => { const a = lum(fg), b = lum(back); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); };
  const nodes = [...document.querySelectorAll(`${scope} *`)].filter(n => n.getClientRects().length && [...n.childNodes].some(c => c.nodeType === Node.TEXT_NODE && c.textContent.trim()));
  const text = nodes.map(n => ({ label: n.textContent.trim(), ratio: ratio(rgb(getComputedStyle(n).color), bg(n)), size: parseFloat(getComputedStyle(n).fontSize) }));
  const controls = [...document.querySelectorAll(`${scope} :is(button,input,select)`)].filter(n => n.getClientRects().length).map(n => ({ label: n.textContent || `${n.tagName} ${n.type} ${n.closest("label")?.textContent ?? n.getAttribute("aria-label") ?? ""}`, height: (n.type === "checkbox" ? n.closest("label") ?? n : n).getBoundingClientRect().height }));
  return { text, controls, overflow: document.documentElement.scrollWidth > innerWidth, focus: document.activeElement?.matches(":focus-visible") };
}
function readable(metrics) {
  expect(metrics.overflow).toBe(false);
  for (const row of metrics.text) { expect(row.ratio, row.label).toBeGreaterThanOrEqual(4.5); expect(row.size, row.label).toBeGreaterThanOrEqual(11); }
  for (const row of metrics.controls) expect(row.height, row.label).toBeGreaterThanOrEqual(48);
}

for (const theme of ["union-ground", "fern", "aubergine-gold", "cobalt-signal"]) for (const lang of ["en", "es"]) {
  it(`adds a fictional group with keyboard, readable controls and narrow reflow in ${theme}/${lang}`, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const words = lang === "en" ? { name: "Group name", kind: "Group kind", add: "Add group", saved: "Group added: Night crew." } : { name: "Nombre del grupo", kind: "Tipo de grupo", add: "Añadir grupo", saved: "Grupo añadido: Night crew." };
    const evidence = [], errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.goto(`${origin}/tests/fixtures/organization-groups-browser.html?theme=${theme}&lang=${lang}`);
      await page.getByRole("button", { name: "Fictional organization / Organización ficticia", exact: true }).click();
      await page.getByRole("button", { name: "Transportation / Transporte", exact: true }).click();
      await page.getByRole("button", { name: "Garage / Garaje", exact: true }).click();
      await browserExpect(page.getByLabel(words.name)).toBeVisible();
      for (const width of [1440, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.getByLabel(words.name).focus();
        const metrics = await page.evaluate(measure, "article");
        readable(metrics);
        evidence.push({ width, ...metrics });
      }
      await page.getByLabel(words.name).fill("Night crew");
      await page.keyboard.press("Tab"); await browserExpect(page.getByLabel(words.kind)).toBeFocused();
      await page.keyboard.type("Shift team");
      await page.keyboard.press("Tab"); await browserExpect(page.getByRole("button", { name: words.add, exact: true })).toBeFocused();
      await page.keyboard.press("Enter"); await browserExpect(page.getByText(words.saved, { exact: true })).toBeVisible();
      await browserExpect(page.getByRole("button", { name: "Night crew", exact: true })).toBeVisible();
      expect(errors).toEqual([]);
      if (process.env.GROUPS_UI_PROOF_DIR) {
        await mkdir(process.env.GROUPS_UI_PROOF_DIR, { recursive: true });
        await page.screenshot({ path: join(process.env.GROUPS_UI_PROOF_DIR, `${theme}-${lang}-320.png`), fullPage: true });
        await writeFile(join(process.env.GROUPS_UI_PROOF_DIR, `${theme}-${lang}.json`), JSON.stringify(evidence, null, 2));
      }
    } finally { await page.close(); }
  }, 60000);
}

// #9491: the check before a move, and who covers a region.
for (const theme of ["union-ground", "fern"]) for (const lang of ["en", "es"]) {
  it(`moves a chapter and assigns a President with readable controls in ${theme}/${lang}`, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const words = lang === "en" ? { open: "Move Lakeview", move: "Move campaign", moved: "Lakeview is now in North region / Región norte.", add: "Add someone", assign: "Assign Mei Tran to North region / Región norte", done: "Mei Tran now covers North region / Región norte." }
      : { open: "Mover Lakeview", move: "Mover campaña", moved: "Lakeview ahora está en North region / Región norte.", add: "Añadir a alguien", assign: "Asignar a Mei Tran a North region / Región norte", done: "Mei Tran ahora cubre North region / Región norte." };
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.goto(`${origin}/tests/fixtures/organization-groups-browser.html?regions=1&theme=${theme}&lang=${lang}`);
      const open = page.getByRole("button", { name: words.open, exact: true });
      await open.focus(); await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await dialog.locator("select").selectOption("north");
      await browserExpect(dialog.locator(".chapter-move__effect")).toHaveCount(5);
      for (const width of [1440, 320]) { await page.setViewportSize({ width, height: 1000 }); readable(await page.evaluate(measure, "[role=dialog]")); }
      const move = dialog.getByRole("button", { name: words.move, exact: true });
      await move.focus(); await page.keyboard.press("Enter");
      await browserExpect(page.getByText(words.moved, { exact: true })).toBeVisible();
      await browserExpect(dialog).toHaveCount(0);
      await page.getByRole("button", { name: "North region / Región norte", exact: true }).click();
      await page.getByLabel(words.add).fill("mei");
      await browserExpect(page.getByRole("button", { name: words.assign, exact: true })).toBeVisible();
      for (const width of [1440, 320]) { await page.setViewportSize({ width, height: 1000 }); readable(await page.evaluate(measure, "article")); }
      await page.getByRole("button", { name: words.assign, exact: true }).click();
      await browserExpect(page.getByText(words.done, { exact: true })).toBeVisible();
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  }, 60000);
}

// #9491: people in a department, and the settings a region's chapters start from.
for (const theme of ["union-ground", "fern"]) for (const lang of ["en", "es"]) {
  it(`places a person and changes a region's settings with readable controls in ${theme}/${lang}`, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const words = lang === "en"
      ? { add: "Add someone", addOne: "Add Benjamin Ortiz-Castellanos to Fleet / Flota", added: "Benjamin Ortiz-Castellanos is now in Fleet / Flota.", move: "Move Ana Ruiz", confirm: "Move", moved: "Ana Ruiz is now in Workshop.", all: "All groups", change: "Change Workload categories", name: "Category name", save: "Save", saved: "Workload categories saved for North region / Región norte." }
      : { add: "Añadir a alguien", addOne: "Añadir a Benjamin Ortiz-Castellanos a Fleet / Flota", added: "Benjamin Ortiz-Castellanos ahora está en Fleet / Flota.", move: "Mover a Ana Ruiz", confirm: "Mover", moved: "Ana Ruiz ahora está en Workshop.", all: "Todos los grupos", change: "Cambiar Categorías de carga de trabajo", name: "Nombre de categoría", save: "Guardar", saved: "Categorías de carga de trabajo: guardado para North region / Región norte." };
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const looks = async (scope, name) => { for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 1000 }); readable(await page.evaluate(measure, scope));
      if (process.env.GROUPS_UI_PROOF_DIR) { await mkdir(process.env.GROUPS_UI_PROOF_DIR, { recursive: true }); await page.screenshot({ path: join(process.env.GROUPS_UI_PROOF_DIR, `${name}-${theme}-${lang}-${width}.png`), fullPage: true }); }
    } };
    try {
      await page.goto(`${origin}/tests/fixtures/organization-groups-browser.html?regions=1&theme=${theme}&lang=${lang}`);
      for (const name of ["Millbrook", "Depot", "Fleet / Flota"]) await page.getByRole("button", { name, exact: true }).click();
      await page.getByLabel(words.add).fill("o");
      const add = page.getByRole("button", { name: words.addOne, exact: true });
      await browserExpect(add).toBeVisible();
      await looks("article", "people");
      await add.focus(); await page.keyboard.press("Enter");
      await browserExpect(page.getByText(words.added, { exact: true })).toBeVisible();
      const move = page.getByRole("button", { name: words.move, exact: true });
      await move.focus(); await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await dialog.locator("select").selectOption("shop");
      await looks("[role=dialog]", "people-move");
      await dialog.getByRole("button", { name: words.confirm, exact: true }).click();
      await browserExpect(page.getByText(words.moved, { exact: true })).toBeVisible();
      await page.getByRole("button", { name: words.all, exact: true }).click();
      await page.getByRole("button", { name: "North region / Región norte", exact: true }).click();
      await looks("article", "settings");
      await page.getByRole("button", { name: words.change, exact: true }).click();
      await page.getByLabel(words.name).first().fill("Phone calls");
      await looks("article", "settings-change");
      await page.getByRole("button", { name: words.save, exact: true }).click();
      await browserExpect(page.getByText(words.saved, { exact: true })).toBeVisible();
      expect(errors).toEqual([]);
    } finally { await page.close(); }
  }, 60000);
}

// #9491: the same form where a Coordinator or President opens it, in Your groups.
for (const theme of ["union-ground", "fern"]) for (const lang of ["en", "es"]) {
  it(`shows a department's people in Your groups in ${theme}/${lang}`, async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    const words = lang === "en" ? { open: "Browse groups", title: "People in this group", take: "Take Ana Ruiz out of Fleet / Flota" } : { open: "Explorar grupos", title: "Personas en este grupo", take: "Sacar a Ana Ruiz de Fleet / Flota" };
    try {
      await page.goto(`${origin}/tests/fixtures/organization-groups-browser.html?directory=1&theme=${theme}&lang=${lang}`);
      await page.getByRole("button", { name: words.open, exact: true }).click();
      await page.getByRole("button", { name: "Fleet / Flota", exact: true }).click();
      await browserExpect(page.getByRole("heading", { name: words.title })).toBeVisible();
      await browserExpect(page.getByRole("button", { name: words.take, exact: true })).toBeVisible();
      for (const width of [1440, 320]) {
        await page.setViewportSize({ width, height: 1000 }); readable(await page.evaluate(measure, ".chapter-access"));
        if (process.env.GROUPS_UI_PROOF_DIR) { await mkdir(process.env.GROUPS_UI_PROOF_DIR, { recursive: true }); await page.screenshot({ path: join(process.env.GROUPS_UI_PROOF_DIR, `directory-${theme}-${lang}-${width}.png`), fullPage: true }); }
      }
    } finally { await page.close(); }
  }, 60000);
}
