// @vitest-environment node
// UX-UG-WEB-RELOAD-NOTICE-LIES-BEHIND-AN-OPEN-WINDOWS-SHADE-20261224
// (#15989): in a real browser, because it is about what a person can see: with
// a conversation window open, the notice of a failed refresh is drawn over the
// shade, inside the window, and lies over no control.
import { afterAll, beforeAll, describe, it, vi } from 'vitest';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../src/lib/i18n/allLanguages.js';
import { t } from '../src/lib/i18n.js';
import { BROWSER_HOOK_TIMEOUT } from './helpers/browser-hook-timeout.js';

// A real browser on a busy runner.
vi.setConfig({ testTimeout: 90_000 });
let server, browser, origin, cache;
beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), 'open-window-notice-'));
  server = await createServer({ configFile: false, envFile: false, root: process.cwd(), cacheDir: cache,
    plugins: [react()], logLevel: 'error', optimizeDeps: { entries: ['tests/fixtures/web-messages-ready.html'] },
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
  await server.listen();
  await server.warmupRequest('/tests/fixtures/web-messages-ready.jsx');
  await server.waitForRequestsIdle();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); await server?.close(); if (cache) await rm(cache, { recursive: true, force: true }); });

const SIZES = { 1280: 800, 390: 844, 320: 568 };
const NOTE = 'A half written reply';

// Every control of the window that can be seen, and whether the notice lies
// over it: the topmost thing at its centre must be the control itself.
const covered = (notice) => notice.evaluate((bar) => {
  const frame = bar.closest('[role="dialog"]');
  const mine = bar.getBoundingClientRect();
  return [...frame.querySelectorAll('button, textarea, input, select, a[href]')].filter((node) => {
    if (bar.contains(node)) return false;
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height || box.bottom <= mine.top || box.top >= mine.bottom || box.right <= mine.left || box.left >= mine.right) return false;
    let clip = window.innerHeight;
    for (let parent = node.parentElement; parent && parent !== frame.parentElement; parent = parent.parentElement) {
      if (/(auto|scroll|hidden)/.test(getComputedStyle(parent).overflowY)) clip = Math.min(clip, parent.getBoundingClientRect().bottom);
    }
    return clip > mine.top + 1;
  }).map(node => node.textContent || node.getAttribute('aria-label') || node.name);
});

const PLACES = [['classic', 1280], ['classic', 390], ['classic', 320], ['alt', 1280], ['alt', 390]];
describe.each(['en', 'es'])('a failed refresh under an open conversation in %s', (lang) => {
  it.each(PLACES)('is seen in the window and covers no control (%s, %i px)', async (shell, width) => {
    const page = await browser.newPage({ viewport: { width, height: SIZES[width] }, colorScheme: 'light', reducedMotion: 'reduce' });
    try {
      await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await page.goto(`${origin}/tests/fixtures/web-messages-ready.html?${new URLSearchParams({ lang, shell, page: 'steward' })}`);
      await page.getByRole('button', { name: /Example Person/ }).first().click();
      const dialog = page.getByRole('dialog');
      const reply = dialog.getByPlaceholder(t(lang, 'steward.threadPlaceholder'));
      await reply.fill(NOTE);
      await page.evaluate(() => window.failRefresh(true));

      const alert = dialog.getByRole('alert').filter({ hasText: t(lang, 'toast.reloadFailed') });
      await expect(alert).toHaveCount(1);
      const seen = (locator) => expect.poll(() => locator.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return box.top >= 0 && box.bottom <= window.innerHeight && box.left >= 0 && box.right <= window.innerWidth && (node === top || node.contains(top));
      })).toBe(true);
      const again = dialog.getByRole('button', { name: t(lang, 'app.tryAgain') });
      await seen(alert);
      await seen(again);
      expect(await covered(alert.locator('..'))).toEqual([]);
      await seen(reply);
      // On a short phone Send is reached by scrolling; it comes to rest above the notice.
      const send = dialog.getByRole('button', { name: t(lang, 'steward.threadSend'), exact: true });
      await send.scrollIntoViewIfNeeded();
      await seen(send);
      await seen(alert);
      await expect(reply).toBeFocused();
      await expect(reply).toHaveValue(NOTE);
      if (process.env.OPEN_WINDOW_NOTICE_SHOTS) await page.screenshot({ path: join(process.env.OPEN_WINDOW_NOTICE_SHOTS, `${shell}-${width}-${lang}.png`) });

      // Closed: the same notice stands on the page, once, and is not read again.
      await reply.fill('');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByText(t(lang, 'toast.reloadFailed'))).toHaveCount(1);
      await expect(page.getByText(t(lang, 'toast.reloadFailed'))).toBeVisible();
      await expect(page.getByRole('alert').filter({ hasText: t(lang, 'toast.reloadFailed') })).toHaveCount(0);
    } finally { await page.close(); }
  });
});

// The alternate shell's own window scrolls as a whole and has no body part.
it.each([[1280, 'en'], [390, 'es'], [320, 'es']])('the alternate window keeps its last control and its own failure message clear of the notice (%i px, %s)', async (width, lang) => {
  const page = await browser.newPage({ viewport: { width, height: SIZES[width] }, colorScheme: 'light', reducedMotion: 'reduce' });
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/tests/fixtures/web-messages-ready.html?${new URLSearchParams({ lang, shell: 'alt', page: 'window' })}`);
    const dialog = page.getByRole('dialog');
    const save = dialog.getByRole('button', { name: 'Save the new case' });
    await dialog.getByLabel('Field 1', { exact: true }).fill('Typed');
    await page.evaluate(() => window.failRefresh(true));
    const bar = dialog.getByText(t(lang, 'toast.reloadFailed')).locator('..');
    const clear = (locator) => expect.poll(async () => {
      const [mine, notice] = [await locator.boundingBox(), await bar.boundingBox()];
      return mine.y + mine.height <= notice.y + 1 || notice.y + notice.height <= mine.y + 1;
    }).toBe(true);
    await save.focus();
    await clear(save);
    await page.evaluate(() => window.failSave('The new case was not saved. Try again.'));
    const failure = dialog.getByText('The new case was not saved. Try again.');
    await failure.scrollIntoViewIfNeeded();
    await clear(failure);
    if (process.env.OPEN_WINDOW_NOTICE_SHOTS) await page.screenshot({ path: join(process.env.OPEN_WINDOW_NOTICE_SHOTS, `window-${width}-${lang}.png`) });
  } finally { await page.close(); }
});
