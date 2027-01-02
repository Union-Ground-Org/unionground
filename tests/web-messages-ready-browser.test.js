// @vitest-environment node
// UX-UG-WEB-MESSAGES-OPENS-AT-OLDEST-MESSAGE-AND-READY-LIST-20261224
// (#15727), second part, on the real page in a real browser: keyboard focus,
// what a screen reader is given, the search inside conversations, More at phone
// width and the message box that grows.
import { afterAll, beforeAll, describe, it, vi } from 'vitest';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../src/lib/i18n/allLanguages.js';
import { countKey, t } from '../src/lib/i18n.js';
import { BROWSER_HOOK_TIMEOUT } from './helpers/browser-hook-timeout.js';
import { runnerTimeout } from '../scripts/lib/runner-timeout.mjs';

// Playwright's own limit is 5 s on every machine (#15800).
const expect = playwrightExpect.configure({ timeout: runnerTimeout(5_000) });

// A real browser on a busy runner.
vi.setConfig({ testTimeout: 90_000 });
let server, browser, origin, cache;
beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), 'web-messages-list-'));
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

async function withPage(width, query, work) {
  const page = await browser.newPage({ viewport: { width, height: width === 320 ? 568 : 844 }, colorScheme: 'light', reducedMotion: 'reduce' });
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/tests/fixtures/web-messages-ready.html?${new URLSearchParams(query)}`);
    await work(page);
  } finally { await page.close(); }
}
const row = (page, name) => page.getByRole('button', { name }).first();
const box = (page, lang) => page.getByPlaceholder(t(lang, 'inbox.composerPlaceholder'));
const search = (page, lang) => page.getByPlaceholder(t(lang, 'inbox.searchPlaceholder'));
const moreName = lang => t(lang, countKey('inbox.moreWithRequests', 1), { page: t(lang, 'nav.messages'), n: 1 });

it('opens a task conversation at the message a search found', async () => {
  await withPage(1280, {}, async (page) => {
    await search(page, 'en').fill('BINDER 2');
    await expect(row(page, /Example task/)).toContainText('bínder 2');
    await row(page, /Example task/).click();
    const found = page.getByRole('dialog', { name: 'Example task' }).getByRole('article').filter({ hasText: 'bínder 2.' });
    await expect(found).toBeFocused();
    await expect(found).toBeInViewport();
  });
});

describe.each(['en', 'es'])('Messages in %s', (lang) => {
  it.each([390, 1280])('keeps the pending attachment notice in view beside Send (%i px)', async (width) => {
    await withPage(width, { lang, attachment: 'pending' }, async (page) => {
      if (width === 390) await page.setViewportSize({ width, height: 667 });
      await row(page, /Example Steward/).click();
      await row(page, lang === 'en' ? 'Attach a task or form' : 'Adjuntar una tarea o formulario').click();
      await row(page, /Example schedule follow-up/).click();
      const send = page.getByRole('button', { name: t(lang, 'inbox.send'), exact: true });
      await box(page, lang).fill('Ready');
      await send.click();
      await expect.poll(() => page.evaluate(() => window.attachmentSends)).toBe(1);
      await box(page, lang).fill('More to say');
      await page.evaluate(() => window.fixture.reopen());
      await expect(box(page, lang)).toHaveValue('More to say');
      const notice = page.getByRole('alert').filter({ hasText: t(lang, 'inbox.earlierOnItsWay') });
      await send.click();
      await expect(notice).toBeVisible();
      // The first press can scroll to the alert. Return to the draft and try again.
      await box(page, lang).evaluate(node => node.scrollIntoView({ block: 'end' }));
      await send.click();
      await expect(notice).toBeInViewport({ ratio: 1 });
      await expect(send).toBeInViewport({ ratio: 1 });
      expect((await notice.boundingBox()).y).toBeLessThan((await page.locator('.conversation-item-attach').boundingBox()).y);
      await expect(box(page, lang)).toHaveValue('More to say');
      expect(await page.evaluate(() => window.attachmentSends)).toBe(1);
    });
  });

  it.each([['classic', 1280], ['classic', 390], ['classic', 320], ['alt', 1280], ['alt', 390]])('asks in the app, above the open window, before a move that would lose typed text (%s, %i px)', async (shell, width) => {
    await withPage(width, { lang, shell }, async (page) => {
      await row(page, /Example task/).click();
      const field = page.getByRole('dialog', { name: 'Example task' }).getByRole('textbox');
      await field.fill('Words worth keeping');
      // A string: vitest rewrites an import inside a function.
      const leave = () => page.evaluate(`import('/src/lib/navigationGuard.js').then(guard => guard.allowWorkspaceNavigation('/m/cases', { retry: () => { document.title = 'moved'; } }))`);
      expect(await leave()).toBe(false);
      const question = page.getByRole('dialog', { name: t(lang, 'leave.title', { list: t(lang, 'leave.message') }) });
      const keep = question.getByRole('button', { name: t(lang, 'confirmAction.cancel') });
      const drop = question.getByRole('button', { name: t(lang, 'leave.discard') });
      for (const button of [keep, drop]) {
        await expect(button).toBeInViewport({ ratio: 1 });
        expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/leave-${shell}-${width}-${lang}.png` });
      await keep.click();
      await expect(question).toHaveCount(0);
      await expect(field).toHaveValue('Words worth keeping');
      await expect(field).toBeFocused();
      expect(await leave()).toBe(false);
      await drop.click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(await page.title()).toBe('moved');
    });
  });

  it.each(['classic', 'alt'])('moves the keyboard to the conversation, with one step to the message box (%s)', async (shell) => {
    await withPage(1280, { lang, shell }, async (page) => {
      await row(page, /Example Steward/).focus();
      await page.keyboard.press('Enter');
      const heading = page.getByRole('heading', { name: 'Example Steward', exact: true });
      await expect(heading).toBeFocused();
      const skip = page.getByRole('button', { name: t(lang, 'inbox.skipToMessageBox') });
      expect((await skip.boundingBox()).width).toBeLessThanOrEqual(2);
      await page.keyboard.press('Tab');
      await expect(skip).toBeFocused();
      expect((await skip.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await page.keyboard.press('Enter');
      await expect(box(page, lang)).toBeFocused();
      // The same row again also leads to the heading.
      await row(page, /Example Steward/).focus();
      await page.keyboard.press('Enter');
      await expect(heading).toBeFocused();
    });
  });

  it.each([['alt', 390], ['alt', 1280], ['classic', 1280]])('Message your Steward leads to the conversation as a row does (%s, %i px)', async (shell, width) => {
    await withPage(width, { lang, shell }, async (page) => {
      await page.getByRole('button', { name: t(lang, 'inbox.messageSteward'), exact: true }).first().press('Enter');
      await expect(page.getByRole('heading', { name: 'Example Steward', exact: true })).toBeFocused();
    });
  });

  it('rests at one line in a two-person conversation, and keeps Send in view at 200% zoom', async () => {
    await withPage(390, { lang }, async (page) => {
      await row(page, /Example Colleague/).click();
      expect((await page.getByPlaceholder(t(lang, 'inbox.peerComposerPlaceholder')).boundingBox()).height).toBeLessThanOrEqual(52);
      await expect(page.getByRole('textbox', { name: t(lang, 'inbox.peerComposer') })).toBeVisible();
    });
    await withPage(640, { lang }, async (page) => {
      await page.setViewportSize({ width: 640, height: 400 });
      await row(page, /Example Steward/).click();
      await box(page, lang).fill(Array.from({ length: 14 }, (_, index) => `Line ${index + 1}`).join('\n'));
      await expect(page.getByRole('button', { name: t(lang, 'inbox.send'), exact: true })).toBeInViewport({ ratio: 1 });
      await expect(box(page, lang)).toBeInViewport({ ratio: 1 });
    });
  });

  it('gives the focus back to the row on Back, and offers the same step in the phone dialog', async () => {
    await withPage(390, { lang, shell: 'alt' }, async (page) => {
      await row(page, /Example Steward/).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: 'Example Steward', exact: true })).toBeFocused();
      await page.getByRole('button', { name: t(lang, 'altShell.msgBack') }).click();
      await expect(row(page, /Example Steward/)).toBeFocused();
    });
    await withPage(390, { lang }, async (page) => {
      await row(page, /Example Steward/).click();
      await page.getByRole('button', { name: t(lang, 'inbox.skipToMessageBox') }).focus();
      await page.keyboard.press('Enter');
      await expect(box(page, lang)).toBeFocused();
    });
  });

  it('tells a screen reader who wrote each message, what arrived and the filter counts', async () => {
    await withPage(1280, { lang }, async (page) => {
      await expect(page.getByRole('toolbar').getByRole('button', { name: t(lang, 'inbox.filter.direct'), exact: true })).toHaveAccessibleDescription('2');
      await row(page, /Example Steward/).click();
      const you = t(lang, 'inbox.archive.you');
      await expect(page.getByRole('article').filter({ hasText: 'Example message 23.' })).toContainText(`${you}:`);
      await expect(page.getByRole('article').filter({ hasText: 'Example message 24.' })).toContainText('Example Steward');
      const arrived = page.getByText(t(lang, 'inbox.messageArrived', { name: 'Example Steward' }));
      await expect(arrived).toHaveCount(0);
      await page.evaluate(() => window.fixture.arrive('An answer that arrived'));
      await expect(arrived).toHaveCount(1);
      expect(await arrived.evaluate(node => Boolean(node.closest('[aria-live="polite"]')))).toBe(true);
      await row(page, /Example Colleague/).click();
      await expect(page.getByRole('article').filter({ hasText: 'Example message 13.' })).toContainText(`${you}:`);
      await expect(page.getByRole('article').filter({ hasText: 'Example message 14.' })).toContainText('Example Colleague:');
    });
  });

  it.each(['classic', 'alt'])('finds words inside the loaded messages and opens at the one that matched (%s)', async (shell) => {
    await withPage(1280, { lang, shell }, async (page) => {
      await search(page, lang).fill('message 12.');
      await expect(row(page, /Example Steward/)).toContainText('Example message 12.');
      await expect(page.getByText(t(lang, 'inbox.searchOlderNotSearched'))).toBeVisible();
      await row(page, /Example Steward/).click();
      const found = page.getByRole('article').filter({ hasText: 'Example message 12.' });
      await expect(found).toBeFocused();
      await expect(found).toBeInViewport();
      await search(page, lang).fill('message 12.');
      await row(page, /Example Colleague/).click();
      await expect(found).toBeFocused();
      await search(page, lang).fill('no such words');
      await expect(page.getByText(t(lang, 'inbox.noSearchResults'))).toBeVisible();
      await expect(page.getByText(t(lang, 'inbox.searchOlderNotSearched'))).toBeVisible();
    });
  });

  it.each([['classic', 390], ['classic', 320], ['alt', 390]])('puts Contacts and All reminders behind one More button (%s, %i px)', async (shell, width) => {
    await withPage(width, { lang, shell }, async (page) => {
      const contacts = page.getByRole('button', { name: t(lang, countKey('inbox.contactsWithRequests', 1), { n: 1 }), exact: true });
      const reminders = page.locator('.connected-reminders-disclosure > summary');
      await expect(contacts).toHaveCount(0);
      await expect(reminders).toHaveCount(0);
      const first = await row(page, /Example Steward/).boundingBox();
      expect(first.y).toBeLessThan(420);
      const more = page.getByRole('button', { name: moreName(lang), exact: true });
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      expect((await more.boundingBox()).height).toBeGreaterThanOrEqual(48);
      await more.press('Enter');
      await expect(contacts).toBeVisible();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(reminders).toBeFocused();
      expect(await reminders.evaluate(node => [getComputedStyle(node).outlineStyle, getComputedStyle(node).outlineWidth])).toEqual(['solid', '3px']);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await contacts.click();
      await expect(page.getByRole('dialog')).toBeVisible();
    });
  });

  it.each([['classic', 1280], ['classic', 390], ['classic', 320], ['alt', 1280]])('grows the message box to about five lines, then keeps Send in view (%s, %i px)', async (shell, width) => {
    await withPage(width, { lang, shell }, async (page) => {
      await row(page, /Example Steward/).click();
      const height = async () => (await box(page, lang).boundingBox()).height;
      const one = await height();
      expect(one).toBeLessThanOrEqual(52);
      await box(page, lang).focus();
      await page.keyboard.type('One');
      await page.keyboard.press('Shift+Enter');
      await page.keyboard.type('Two');
      await page.keyboard.press('Shift+Enter');
      await page.keyboard.type('Three');
      await expect.poll(height).toBeGreaterThan(one + 35);
      const three = await height();
      await box(page, lang).fill(Array.from({ length: 14 }, (_, index) => `Line ${index + 1}`).join('\n'));
      await expect.poll(height).toBeGreaterThan(three + 30);
      expect(await height()).toBeLessThanOrEqual(150);
      await expect(page.getByRole('button', { name: t(lang, 'inbox.send'), exact: true })).toBeInViewport({ ratio: 1 });
      await box(page, lang).fill('One\nTwo');
      await page.keyboard.press('Enter');
      const sent = page.getByRole('article').last();
      await expect(sent).toContainText('One');
      expect(await sent.locator('.inbox-msg__copy').evaluate(node => node.innerText)).toBe('One\nTwo');
      await expect(box(page, lang)).toHaveValue('');
      await expect.poll(height).toBe(one);
    });
  });
});
