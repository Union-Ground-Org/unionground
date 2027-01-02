// @vitest-environment node
// UX-UG-WEB-MESSAGES-OPENS-AT-OLDEST-MESSAGE-AND-READY-LIST-20261224
// (#15727): in a real browser, because each of these is about where things are
// drawn: which message a conversation opens at, whether the message box, Send
// and a failure stay in view, and whether a button can be read.
import { afterAll, beforeAll, describe, it, vi } from 'vitest';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../src/lib/i18n/allLanguages.js';
import { t } from '../src/lib/i18n.js';
import { runnerTimeout } from '../scripts/lib/runner-timeout.mjs';
import { BROWSER_HOOK_TIMEOUT } from './helpers/browser-hook-timeout.js';

// Playwright's own limit is 5 s on every machine (#15800).
const expect = playwrightExpect.configure({ timeout: runnerTimeout(5_000) });

// A real browser on a busy runner.
vi.setConfig({ testTimeout: 90_000 });
let server, browser, origin, cache;
beforeAll(async () => {
  cache = await mkdtemp(join(tmpdir(), 'web-messages-ready-'));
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

const SIZES = { 1280: 800, 768: 1024, 390: 844, 320: 568 };
const LIST = '.inbox-thread, .thread-list';

async function withPage(width, query, work) {
  const page = await browser.newPage({ viewport: { width, height: SIZES[width] }, colorScheme: 'light', reducedMotion: 'reduce' });
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/tests/fixtures/web-messages-ready.html?${new URLSearchParams(query)}`);
    await work(page);
  } finally { await page.close(); }
}
async function open(page, name) {
  await page.getByRole('button', { name }).first().click();
  await expect(page.locator(LIST).locator('article').last()).toBeVisible();
}
const box = (page, lang, key = 'inbox.composerPlaceholder') => page.getByPlaceholder(t(lang, key));
// In view: inside the window and inside everything that scrolls around it.
const inView = (locator, { whole = true } = {}) => expect.poll(() => locator.evaluate((node, all) => {
  const rect = node.getBoundingClientRect();
  let top = 0; let bottom = window.innerHeight;
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    if (!/(auto|scroll|hidden)/.test(getComputedStyle(parent).overflowY)) continue;
    const edge = parent.getBoundingClientRect();
    top = Math.max(top, edge.top); bottom = Math.min(bottom, edge.bottom);
  }
  return rect.height > 0 && rect.top >= top - 1 && (all ? rect.bottom <= bottom + 1 : rect.top + 24 <= bottom);
}, whole)).toBe(true);
const newest = page => page.locator(LIST).locator('article').last();
const place = page => page.locator('.message-thread__scroll').evaluate(node => node.scrollTop);
const toTop = page => page.locator('.message-thread__scroll').evaluate(async node => {
  node.scrollTop = 0;
  await new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(resolve)); });
});

const PLACES = [
  ['classic', 1280], ['classic', 768], ['classic', 390], ['classic', 320], ['alt', 1280], ['alt', 390],
];

describe.each(['en', 'es'])('Messages in %s', (lang) => {
  it.each(PLACES)('opens at the newest message with the message box in view (%s, %i px)', async (shell, width) => {
    await withPage(width, { lang, shell }, async (page) => {
      await open(page, /Example Steward/);
      await inView(newest(page).locator('.inbox-msg__copy'), { whole: false });
      await inView(box(page, lang));
      await inView(page.getByRole('button', { name: t(lang, 'inbox.send'), exact: true }));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

      // The reader's own message comes into view, also from the first message.
      await toTop(page);
      await box(page, lang).fill('My own example reply');
      await box(page, lang).press('Enter');
      await expect(newest(page)).toContainText('My own example reply');
      await inView(newest(page).locator('.inbox-msg__copy'));

      // At the end, an arriving message is followed.
      await page.evaluate(() => window.fixture.arrive('An answer that arrived'));
      await expect(newest(page)).toContainText('An answer that arrived');
      await inView(newest(page).locator('.inbox-msg__copy'));

      // A reader who scrolled up keeps their place.
      await toTop(page);
      await page.evaluate(() => window.fixture.arrive('A second answer'));
      await expect(newest(page)).toContainText('A second answer');
      expect(await place(page)).toBe(0);
    });
  });

  it.each([1280, 390])('opens a two-person conversation at its newest message (%i px)', async (width) => {
    await withPage(width, { lang }, async (page) => {
      await open(page, /Example Colleague/);
      await inView(newest(page).locator('.inbox-msg__copy'), { whole: false });
      await inView(box(page, lang, 'inbox.peerComposerPlaceholder'));
      await toTop(page);
      await box(page, lang, 'inbox.peerComposerPlaceholder').fill('Hello from me');
      await box(page, lang, 'inbox.peerComposerPlaceholder').press('Enter');
      await expect(newest(page)).toContainText('Hello from me');
      await inView(newest(page).locator('.inbox-msg__copy'));
      await toTop(page);
      await page.evaluate(() => window.fixture.arrive('A colleague wrote'));
      await expect(newest(page)).toContainText('A colleague wrote');
      expect(await place(page)).toBe(0);
    });
  });

  it.each([1280, 390, 320])('says a send with no answer could not be confirmed, in view (%i px)', async (width) => {
    await withPage(width, { lang }, async (page) => {
      await open(page, /Example Steward/);
      for (const mode of ['dropped', 'slow', 'gateway']) {
        await page.evaluate(value => window.fixture.setMode(value), mode);
        await box(page, lang).fill('Did this arrive?');
        await box(page, lang).press('Enter');
        const alert = page.getByRole('alert').filter({ hasText: t(lang, 'offline.unconfirmedMessage') });
        await inView(alert);
        await expect(page.getByText(t(lang, 'inbox.notSent'))).toHaveCount(0);
        await expect(page.getByRole('button', { name: t(lang, 'inbox.notSentRetry') })).toHaveCount(1);
        await inView(page.getByRole('button', { name: t(lang, 'inbox.notSentRetry') }));
        await expect(box(page, lang)).toHaveValue('Did this arrive?');
      }
      // The server's own refusal still says it was not sent, and why.
      await page.evaluate(() => window.fixture.setMode('refused'));
      await box(page, lang).press('Enter');
      const refused = page.getByRole('alert').filter({ hasText: t(lang, 'inbox.notSent') });
      await expect(refused).toContainText(t(lang, 'rpcError.no_steward_assigned'));
      await inView(refused);
      await inView(page.getByRole('button', { name: t(lang, 'inbox.notSentRetry') }));
    });
  });

  it.each([1280, 390, 320])('opens the Steward desk at the newest message with the reply box under it (%i px)', async (width) => {
    await withPage(width, { lang, page: 'steward' }, async (page) => {
      await open(page, /Example Person/);
      const reply = box(page, lang, 'steward.threadPlaceholder');
      await inView(newest(page).locator('p').first(), { whole: false });
      if (width === 1280) await inView(reply);
      await reply.fill('A steward’s example reply');
      await page.getByRole('button', { name: t(lang, 'steward.threadSend'), exact: true }).click();
      await expect(newest(page)).toContainText('A steward’s example reply');
      await inView(newest(page).locator('p').first(), { whole: false });
      for (const mode of ['slow', 'dropped']) {
        await page.evaluate(value => window.fixture.setMode(value), mode);
        await reply.fill('Did this arrive?');
        await page.getByRole('button', { name: t(lang, 'steward.threadSend'), exact: true }).click();
        await inView(page.getByRole('alert').filter({ hasText: t(lang, 'offline.unconfirmedMessage') }));
        await expect(page.getByText(t(lang, 'inbox.notSent'))).toHaveCount(0);
        await expect(page.getByRole('button', { name: t(lang, 'inbox.notSentRetry') })).toHaveCount(1);
        await expect(reply).toHaveValue('Did this arrive?');
      }
    });
  });
});

it.each([1280, 390])('a link that names a message still opens at that message (%i px)', async (width) => {
  await withPage(width, { message: 12 }, async (page) => {
    const named = page.locator(LIST).locator('article').filter({ hasText: 'Example message 12.' });
    await expect(named).toBeFocused();
    await inView(named.locator('.inbox-msg__copy'));
    const before = await place(page);
    await page.evaluate(() => window.fixture.arrive('While reading an older one'));
    await expect(newest(page)).toContainText('While reading an older one');
    expect(await place(page)).toBe(before);
  });
});

// A reader sees the newest messages of a conversation and the older ones wait
// in Archived, so from the tenth on each arrival takes one away at the top.
it.each(PLACES.filter(([, width]) => width !== 768))('follows each arrival while older messages leave at the top (%s, %i px)', async (shell, width) => {
  await withPage(width, { shell, window: 'on' }, async (page) => {
    await open(page, /Example Steward/);
    await expect(page.locator(LIST).locator('article')).toHaveCount(10);
    for (const words of ['First answer', 'Second answer', 'Third answer']) {
      await page.evaluate(value => window.fixture.arrive(value), words);
      await expect(newest(page)).toContainText(words);
      await inView(newest(page).locator('.inbox-msg__copy'));
    }
    await expect(page.locator(LIST).locator('article')).toHaveCount(10);
    // In the middle, the message being read stays where it is.
    await page.locator('.message-thread__scroll').evaluate(async node => {
      node.scrollTop = Math.round((node.scrollHeight - node.clientHeight) / 2);
      await new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(resolve)); });
    });
    const reading = page.locator(LIST).locator('article').nth(5);
    const id = await reading.getAttribute('id');
    const before = (await reading.boundingBox()).y;
    await page.evaluate(() => window.fixture.arrive('While reading'));
    await expect(newest(page)).toContainText('While reading');
    await expect.poll(async () => Math.abs((await page.locator(`[id="${id}"]`).boundingBox()).y - before)).toBeLessThan(3);
  });
});

it.each([1280, 390, 320].flatMap(width => ['en', 'es'].map(lang => [width, lang])))('keeps the Steward desk’s line in view when the reply did arrive (%i px, %s)', async (width, lang) => {
  await withPage(width, { lang, page: 'steward' }, async (page) => {
    await open(page, /Example Person/);
    await page.evaluate(() => window.fixture.setMode('lost'));
    const reply = box(page, lang, 'steward.threadPlaceholder');
    await reply.fill('A reply whose answer was lost');
    await page.getByRole('button', { name: t(lang, 'steward.threadSend'), exact: true }).click();
    await expect(newest(page)).toContainText('A reply whose answer was lost');
    const alert = page.getByRole('alert').filter({ hasText: t(lang, 'offline.unconfirmedMessage') });
    await inView(alert);
    await expect(reply).toHaveValue('A reply whose answer was lost');
    // #15782: the line says a second send is not a second reply, and it is not.
    const again = page.getByRole('button', { name: t(lang, 'inbox.notSentRetry') });
    await inView(again);
    await page.evaluate(() => window.fixture.setMode('ok'));
    await again.click();
    await expect(reply).toHaveValue('');
    await expect(alert).toHaveCount(0);
    await expect(page.locator(LIST).locator('article').filter({ hasText: 'A reply whose answer was lost' })).toHaveCount(1);
  });
});

it.each([1280, 390])('showing earlier messages on the Steward desk keeps the message on screen where it was (%i px)', async (width) => {
  await withPage(width, { page: 'steward', earlier: 'on' }, async (page) => {
    await open(page, /Example Person/);
    const body = page.locator('.app-dialog__body');
    await body.evaluate(async node => { node.scrollTop = 0; await new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }); });
    const first = page.locator(LIST).locator('article').filter({ hasText: 'Example message 11.' });
    const before = (await first.boundingBox()).y;
    await page.getByRole('button', { name: t('en', 'steward.threadEarlier') }).click();
    await expect(page.locator(LIST).locator('article')).toHaveCount(24);
    // The button and the count line above the list go once everything is loaded.
    await expect.poll(async () => Math.abs((await first.boundingBox()).y - before)).toBeLessThan(120);
  });
});

// The window listens for the first use of a field. Heard too early, that made
// the page draw again before the field had stored the first character.
it('keeps the first character a Steward types from the keyboard, and asks before the reply is dropped', async () => {
  await withPage(1280, { page: 'steward' }, async (page) => {
    await open(page, /Example Person/);
    const reply = box(page, 'en', 'steward.threadPlaceholder');
    await reply.focus();
    await page.keyboard.type('Hello');
    await expect(reply).toHaveValue('Hello');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: t('en', 'casework.workspace.keepEditing') })).toBeFocused();
    await expect(page.getByRole('button', { name: t('en', 'casework.workspace.discardAndClose') })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Enter');
    await expect(reply).toBeFocused();
    await expect(reply).toHaveValue('Hello');
  });
});

it.each([1280, 390])('showing earlier messages keeps the message on screen where it was (%i px)', async (width) => {
  await withPage(width, {}, async (page) => {
    await open(page, /Example Steward/);
    await toTop(page);
    const first = page.locator(LIST).locator('article').filter({ hasText: 'Example message 11.' });
    const before = (await first.boundingBox()).y;
    await page.getByRole('button', { name: t('en', 'threadHistory.showEarlier') }).click();
    await expect(page.locator(LIST).locator('article')).toHaveCount(24);
    // The line that says how many were loaded may move it by its own height.
    await expect.poll(async () => Math.abs((await first.boundingBox()).y - before)).toBeLessThan(40);
  });
});

it.each([320, 390, 768])('every button on the reader’s own message can be read (%i px)', async (width) => {
  await withPage(width, {}, async (page) => {
    await open(page, /Example Steward/);
    const own = page.locator('.inbox-msg--out').last();
    const ratios = await own.evaluate((node) => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgba = value => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
      const over = (top, under) => top.slice(0, 3).map((value, index) => value * top[3] / 255 + under[index] * (1 - top[3] / 255));
      const light = color => color.map(value => { const n = value / 255; return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      return [...node.querySelectorAll('button')].map((button) => {
        const chain = []; for (let item = button; item; item = item.parentElement) chain.unshift(item);
        let ground = [255, 255, 255]; for (const item of chain) ground = over(rgba(getComputedStyle(item).backgroundColor), ground);
        const [high, low] = [light(over(rgba(getComputedStyle(button).color), ground)), light(ground)].sort((a, b) => b - a);
        return [button.textContent, (high + .05) / (low + .05)];
      });
    });
    expect(ratios.map(([name]) => name)).toContain('Actions');
    for (const [name, ratio] of ratios) expect(ratio, name).toBeGreaterThanOrEqual(4.5);
  });
});

// #8040: the drawing of a shared chart is downloaded with the first message that is one,
// and its figures come later still. Both make the conversation taller under the reader.
describe('a shared chart that arrives late, above the newest message', () => {
  const scroller = (query) => query.page === 'steward' ? '.app-dialog__body' : '.message-thread__scroll';
  const settle = page => page.evaluate(() => new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))); }));
  async function late(width, query, work) {
    await withPage(width, { ...query, chart: 'on' }, async (page) => {
      let release; const held = new Promise(resolve => { release = resolve; });
      await page.route('**/pulse/ui/LiveSharedChart.jsx*', async route => { await held; await route.continue(); });
      await open(page, query.page === 'steward' ? /Example Person/ : /Example Steward/);
      await expect(page.locator(LIST).getByText(t('en', 'pager.loading'))).toBeVisible();
      await settle(page);
      const height = () => page.locator(LIST).evaluate(node => node.getBoundingClientRect().height);
      const steps = [
        async () => { release(); await expect(page.locator('.shared-chart')).toBeAttached(); },
        async () => { await page.evaluate(() => window.answerChart()); await expect(page.locator('.shared-chart [role="img"]')).toBeAttached(); },
      ];
      await work(page, async () => {
        for (const step of steps) {
          const before = await height();
          await step(); await settle(page);
          expect(await height(), 'the chart made the conversation taller').toBeGreaterThan(before + 20);
          await work.after(page);
        }
      });
    });
  }
  const PLACES_LATE = [[1280, {}], [390, {}], [320, {}], [1280, { shell: 'alt' }], [390, { shell: 'alt' }], [1280, { page: 'steward' }]];

  it.each(PLACES_LATE)('keeps the newest message in view (%i px, %o)', async (width, query) => {
    const words = page => newest(page).locator('p').filter({ hasText: 'Example message 24.' });
    const work = async (page, arrive) => { await inView(words(page)); await arrive(); };
    work.after = page => inView(words(page));
    await late(width, query, work);
  });

  it.each(PLACES_LATE)('never moves a reader who scrolled up (%i px, %o)', async (width, query) => {
    let reading; let before;
    const top = page => page.locator(LIST).locator('article').nth(reading).evaluate(node => node.getBoundingClientRect().top);
    const work = async (page, arrive) => {
      await page.locator(scroller(query)).evaluate(async node => {
        node.scrollTop = Math.round((node.scrollHeight - node.clientHeight) / 3);
        await new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(resolve)); });
      });
      reading = await page.locator(LIST).evaluate((list, selector) => {
        const edge = document.querySelector(selector).getBoundingClientRect().top;
        return [...list.querySelectorAll('article')].findIndex(node => node.getBoundingClientRect().top >= edge);
      }, scroller(query));
      before = await top(page);
      await arrive();
    };
    work.after = async page => { expect(Math.abs(await top(page) - before)).toBeLessThan(2); };
    await late(width, query, work);
  });

  it.each([1280, 390])('leaves what a reader pressed inside a message where it is (%i px)', async (width) => {
    let before;
    const work = async (page, arrive) => {
      // As in Safari, a press that does not move focus.
      const button = page.locator(LIST).locator('article').nth(11).getByRole('button', { name: 'Actions' });
      await button.dispatchEvent('pointerdown');
      before = await place(page);
      await arrive();
    };
    work.after = async page => { expect(await place(page)).toBe(before); };
    await late(width, {}, work);
  });
});

// A chart shared from Pulse is stored as "[pulse-chart:<id>]". Its words are dark, for a
// light card, and stood on the sender's dark green message (the demo, January 1, 2027).
describe.each(['en', 'es'])('a chart the reader sent, in %s', (lang) => {
  const OWN = [[1280, {}], [390, {}], [320, {}], [1280, { shell: 'alt' }], [390, { shell: 'alt' }], [1280, { page: 'steward' }], [390, { page: 'steward' }]];
  const named = query => query.page === 'steward' ? /Example Person/ : /Example Steward/;

  it.each(OWN)('is named in every list and can be read in the message (%i px, %o)', async (width, query) => {
    await withPage(width, { ...query, lang, chart: 'own' }, async (page) => {
      await expect(page.getByRole('button', { name: named(query) }).first()).toContainText(t(lang, 'inbox.sharedChart'));
      expect(await page.locator('body').innerText()).not.toContain('pulse-chart:');
      await page.evaluate(() => window.answerChart());
      await open(page, named(query));
      const chart = newest(page).locator('.shared-chart');
      await expect(chart.locator('[role="img"]')).toBeVisible();
      expect(await page.locator('body').innerText()).not.toContain('pulse-chart:');
      const { words, lines, wide } = await chart.evaluate((node) => {
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const rgba = value => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
        const over = (top, under) => top.slice(0, 3).map((value, index) => value * top[3] / 255 + under[index] * (1 - top[3] / 255));
        const light = color => color.map(value => { const n = value / 255; return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
        const ratio = (item, color) => {
          const chain = []; for (let up = item; up; up = up.parentElement) chain.unshift(up);
          let ground = [255, 255, 255]; for (const up of chain) ground = over(rgba(getComputedStyle(up).backgroundColor), ground);
          const [high, low] = [light(over(rgba(color), ground)), light(ground)].sort((a, b) => b - a);
          return (high + .05) / (low + .05);
        };
        const written = [...node.querySelectorAll('*')].filter(item => !item.closest('svg') && [...item.childNodes].some(child => child.nodeType === 3 && child.textContent.trim()));
        return {
          words: written.map(item => [item.textContent, ratio(item, getComputedStyle(item).color)]),
          lines: [...node.querySelectorAll('.arrive-line')].map(item => ratio(item, getComputedStyle(item).stroke)),
          wide: node.scrollWidth - node.clientWidth,
        };
      });
      expect(words.map(([text]) => text)).toEqual(expect.arrayContaining(['Example chart', t(lang, 'pulse.sharedChartRefresh')]));
      for (const [text, ratio] of words) expect(ratio, text).toBeGreaterThanOrEqual(4.5);
      expect(lines.length).toBeGreaterThan(0);
      for (const ratio of lines) expect(ratio, 'the line').toBeGreaterThanOrEqual(3);
      expect(wide, 'wider than the message').toBeLessThanOrEqual(0);
    });
  });
});
