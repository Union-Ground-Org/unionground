// @vitest-environment node
import { afterAll, beforeAll, it } from 'vitest';
import { chromium } from '@playwright/test';
import { expect } from './helpers/browser-expect.js';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadLanguage, t } from '../src/lib/i18n.js';
import { BROWSER_HOOK_TIMEOUT } from './helpers/browser-hook-timeout.js';
let server, browser, origin, cache;
beforeAll(async () => {
  await loadLanguage('es');
  cache = await mkdtemp(join(tmpdir(), 'pay-publish-card-'));
  server = await createServer({ configFile: false, envFile: false, root: process.cwd(), cacheDir: cache,
    plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
  await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
  if (process.env.C986_PAGE8_PROOF_DIR) await mkdir(process.env.C986_PAGE8_PROOF_DIR, { recursive: true });
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); await server?.close(); if (cache) await rm(cache, { recursive: true, force: true }); });
const cases = [390, 1280].flatMap(width => ['advisor', 'admin', 'vp'].flatMap(role => ['en', 'es'].map(lang => [width, role, lang])));
it.each(cases)('page 8 option 5A keeps two usable cards at %s px for %s (%s)', async (width, role, lang) => {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce', colorScheme: 'dark' });
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/tests/fixtures/pay-publish-card.html?role=${role}&lang=${lang}`, { waitUntil: 'commit' });
    await page.getByRole('button', { name: t(lang, 'pay.tablesTab'), exact: true }).click();
    const publisher = page.getByRole('region', { name: t(lang, 'pay.publisherTitle'), exact: true });
    await expect(publisher).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const table = page.locator('.plane-card').filter({ has: page.getByRole('table') });
    const [reading, writing] = await Promise.all([table.boundingBox(), publisher.boundingBox()]);
    expect(writing.y - reading.y - reading.height).toBeGreaterThanOrEqual(15);
    expect(Math.abs(writing.x - reading.x)).toBeLessThan(1);
    expect(Math.abs(writing.width - reading.width)).toBeLessThan(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(publisher.locator('form')).toHaveCount(2);
    const first = publisher.locator('input').first();
    await first.focus(); await expect(first).toBeFocused();
    await page.keyboard.press('Tab'); await expect(publisher.locator('input').nth(1)).toBeFocused();
    const contrast = await publisher.evaluate((node) => {
      const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
      const luminance = value => rgb(value).map(v => { const n = v / 255; return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      const background = getComputedStyle(node).backgroundColor;
      return [...node.querySelectorAll('h2, .xus-note, button[type="submit"]')].map(element => {
        const css = getComputedStyle(element);
        const bg = css.backgroundColor === 'rgba(0, 0, 0, 0)' ? background : css.backgroundColor;
        const values = [luminance(css.color), luminance(bg)].sort((a, b) => b - a);
        return (values[0] + .05) / (values[1] + .05);
      });
    });
    for (const ratio of contrast) expect(ratio).toBeGreaterThanOrEqual(4.5);
    if (process.env.C986_PAGE8_PROOF_DIR) await page.screenshot({ path: join(process.env.C986_PAGE8_PROOF_DIR, `pick5-${width}-${role}-${lang}.png`), fullPage: true });
  } finally { await page.close(); }
}, 90_000);
