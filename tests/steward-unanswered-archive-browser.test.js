// @vitest-environment node
import { afterAll, beforeAll, it } from 'vitest';
import { chromium } from '@playwright/test';
import { expect } from './helpers/browser-expect.js';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../src/lib/i18n/allLanguages.js';
import { t } from '../src/lib/i18n.js';
import { BROWSER_HOOK_TIMEOUT } from './helpers/browser-hook-timeout.js';

let server, browser, origin, cache;
beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), 'steward-unanswered-'));
  server = await createServer({ configFile: false, envFile: false, root: process.cwd(), cacheDir: cache,
    plugins: [react()], logLevel: 'error', optimizeDeps: { entries: ['tests/fixtures/steward-unanswered-archive.html'] },
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
  await server.listen();
  await server.warmupRequest('/tests/fixtures/steward-unanswered-archive.jsx');
  await server.waitForRequestsIdle();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
  if (process.env.C986_ARCHIVE_PROOF_DIR) await mkdir(process.env.C986_ARCHIVE_PROOF_DIR, { recursive: true });
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); await server?.close(); if (cache) await rm(cache, { recursive: true, force: true }); });

it.each([390, 1280].flatMap(width => ['en', 'es'].map(lang => [width, lang])))('keeps unanswered messages and archives old replies at %s px (%s)', async (width, lang) => {
  const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/tests/fixtures/steward-unanswered-archive.html?lang=${lang}`);
    await page.getByRole('button', { name: /Example Person/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Example Person', exact: true });
    const toggle = dialog.getByRole('button', { name: t(lang, 'inbox.archive.toggle', { count: 3 }), exact: true });
    await expect(toggle).toBeVisible();
    const visible = dialog.locator('.thread-list');
    await expect(visible.getByText('M06', { exact: true })).toHaveCount(1);
    await expect(visible.getByText('R01', { exact: true })).toHaveCount(0);
    await expect(visible.getByText('M02', { exact: true })).toHaveCount(0);
    await expect(visible.getByText('R03', { exact: true })).toHaveCount(1);
    await expect(visible.getByText('R04', { exact: true })).toHaveCount(1);
    await expect(visible.locator('article')).toHaveCount(32);
    const contrast = await visible.evaluate(node => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgba = value => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
      const blend = (c, b) => c.slice(0, 3).map((v, i) => v * c[3] / 255 + b[i] * (1 - c[3] / 255));
      const lum = color => color.map(v => { const n = v / 255; return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      return [...node.querySelectorAll('p, strong, time, button:not(:disabled)')].map(element => {
        const ancestors = []; for (let n = element; n; n = n.parentElement) ancestors.unshift(n);
        let bg = [255, 255, 255]; for (const n of ancestors) bg = blend(rgba(getComputedStyle(n).backgroundColor), bg);
        const fg = blend(rgba(getComputedStyle(element).color), bg);
        const values = [lum(fg), lum(bg)].sort((a, b) => b - a);
        return (values[0] + .05) / (values[1] + .05);
      });
    });
    expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const bounds = await dialog.boundingBox(); expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.width).toBeLessThanOrEqual(width);
    await toggle.focus(); await page.keyboard.press('Enter');
    const archived = dialog.getByRole('region', { name: t(lang, 'inbox.archive.title'), exact: true });
    await expect(archived.getByText('R01', { exact: true })).toBeVisible();
    await expect(archived.getByText('M02', { exact: true })).toBeVisible();
    await archived.getByRole('button', { name: t(lang, 'inbox.archive.bringBack'), exact: true }).first().click();
    await expect(visible.getByText('R01', { exact: true })).toHaveCount(1);
    await expect(dialog.getByRole('button', { name: t(lang, 'inbox.archive.toggle', { count: 2 }), exact: true })).toBeFocused();
    if (process.env.C986_ARCHIVE_PROOF_DIR) {
      await page.screenshot({ path: join(process.env.C986_ARCHIVE_PROOF_DIR, `steward-archive-${width}-${lang}.png`), fullPage: true });
      await writeFile(join(process.env.C986_ARCHIVE_PROOF_DIR, `steward-archive-${width}-${lang}.json`), JSON.stringify({ width, lang, minContrast: Math.min(...contrast) }) + '\n');
    }
  } finally { await page.close(); }
}, 90_000);
