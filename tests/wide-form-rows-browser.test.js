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
import '../src/lib/i18n/features/caseIntakeStrings.js';
import { BROWSER_HOOK_TIMEOUT } from './helpers/browser-hook-timeout.js';
let server, browser, origin, cache;
beforeAll(async () => {
  await loadLanguage('es');
  cache = await mkdtemp(join(tmpdir(), 'wide-form-rows-'));
  server = await createServer({ configFile: false, envFile: false, root: process.cwd(), cacheDir: cache,
    plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } });
  await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
  if (process.env.C986_PAGE8_PROOF_DIR) await mkdir(process.env.C986_PAGE8_PROOF_DIR, { recursive: true });
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => { await browser?.close(); await server?.close(); if (cache) await rm(cache, { recursive: true, force: true }); });
const cases = [390, 1280].flatMap(width => ['pay', 'case'].flatMap(surface => ['en', 'es'].map(lang => [width, surface, lang])));
// Exercise the two-column threshold and the three-column cap as well.
cases.push([820, 'pay', 'en'], [1920, 'pay', 'en'], [320, 'case', 'en'], [320, 'case', 'es']);
it.each(cases)('page 8 option 6A uses the card width and keeps field behavior at %s px for %s (%s)', async (width, surface, lang) => {
  const proofDir = surface === 'case' && [320, 1280].includes(width) ? process.env.C986_PAGE8_PROOF_DIR : null;
  const page = await browser.newPage({
    viewport: { width, height: 900 }, reducedMotion: 'reduce', colorScheme: 'dark',
    ...(proofDir ? { recordVideo: { dir: cache, size: { width, height: 900 } } } : {}),
  });
  try {
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/tests/fixtures/wide-form-rows.html?surface=${surface}&lang=${lang}`, { waitUntil: 'commit' });
    if (surface === 'pay') await page.getByRole('button', { name: t(lang, 'pay.compareTab'), exact: true }).click();
    const form = surface === 'pay' ? page.locator('.mi1-pay__calculation > form') : page.locator('.case-intake__body');
    await expect(form).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const contrast = await form.evaluate(node => {
      const luminance = value => value.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => { const n = v / 255; return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      return [...node.querySelectorAll('label, legend, input, select, textarea, button:not(:disabled)')].map(element => {
        let background = element;
        while (background.parentElement && getComputedStyle(background).backgroundColor === 'rgba(0, 0, 0, 0)') background = background.parentElement;
        const values = [luminance(getComputedStyle(element).color), luminance(getComputedStyle(background).backgroundColor)].sort((a, b) => b - a);
        return (values[0] + .05) / (values[1] + .05);
      });
    });
    for (const ratio of contrast) expect(ratio).toBeGreaterThanOrEqual(4.5);
    if (surface === 'pay') {
      const fields = form.locator(':scope > .xus-field');
      const boxes = await Promise.all([0, 1, 2].map(index => fields.nth(index).boundingBox()));
      if (width >= 820) {
        expect(boxes[1].x).toBeGreaterThan(boxes[0].x + boxes[0].width);
        expect(Math.abs(boxes[1].y - boxes[0].y)).toBeLessThan(1);
        const columns = await form.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length);
        expect(columns).toBeGreaterThanOrEqual(2); expect(columns).toBeLessThanOrEqual(3);
        if (width === 820) expect(columns).toBe(2);
        if (width === 1920) expect(columns).toBe(3);
      } else {
        expect(Math.abs(boxes[1].x - boxes[0].x)).toBeLessThan(1);
        expect(boxes[1].y).toBeGreaterThanOrEqual(boxes[0].y + boxes[0].height);
      }
      const first = form.getByLabel(t(lang, 'pay.leftGrade'), { exact: true });
      await first.focus(); await page.keyboard.press('Tab');
      await expect(form.getByLabel(t(lang, 'pay.leftStep'), { exact: true })).toBeFocused();
      for (const [key, value] of [['leftGrade', 'A'], ['leftStep', '1'], ['leftDate', '2026-12-01'], ['rightGrade', 'A'], ['rightStep', '2'], ['rightDate', '2026-12-01'], ['hoursPerYear', '2000'], ['checksPerYear', '25']]) {
        await form.getByLabel(t(lang, `pay.${key}`), { exact: true }).fill(value);
      }
      await form.getByRole('button', { name: t(lang, 'pay.compare'), exact: true }).click();
      await expect(page.getByText(new RegExp(`^${t(lang, 'pay.annualDelta')}:`))).toContainText(lang === 'en' ? '$2,000.00' : '2.000,00');
      await expect(first).toHaveValue('A');
      await page.setViewportSize({ width: width === 390 ? 1280 : 390, height: 900 });
      await expect(first).toHaveValue('A');
      await expect(form.getByLabel(t(lang, 'pay.leftDate'), { exact: true })).toHaveValue('2026-12-01');
      await page.setViewportSize({ width, height: 900 });
    } else {
      const region = page.getByRole('region', { name: t(lang, 'caseIntake.openForMemberTitle'), exact: true });
      const [body, card] = await Promise.all([form.boundingBox(), region.boundingBox()]);
      if (width === 1280) expect(body.width).toBeGreaterThan(card.width * .9);
      for (const pair of await form.locator('.case-intake__pair').all()) {
        const [left, right] = await Promise.all([pair.locator('label').nth(0).boundingBox(), pair.locator('label').nth(1).boundingBox()]);
        if (width === 1280) {
          expect(right.x).toBeGreaterThan(left.x + left.width);
          expect(Math.abs(right.y - left.y)).toBeLessThan(1);
          expect(left.width + right.width).toBeGreaterThan(body.width * .85);
        } else {
          expect(Math.abs(right.x - left.x)).toBeLessThan(1);
          expect(right.y).toBeGreaterThanOrEqual(left.y + left.height);
        }
      }
      await region.getByRole('searchbox').fill('Example');
      await region.getByRole('button', { name: t(lang, 'caseIntake.memberSearchButton'), exact: true }).click();
      await region.getByRole('button', { name: 'Example Person · Example chapter', exact: true }).click();
      const title = region.getByLabel(t(lang, 'caseIntake.title'), { exact: true });
      const description = region.getByLabel(t(lang, 'caseIntake.description'), { exact: true });
      await title.fill('Fixture case'); await title.focus(); await page.keyboard.press('Tab'); await expect(description).toBeFocused();
      await description.fill('Keep these details after a failed save.');
      const caseType = region.getByRole('combobox', { name: t(lang, 'cases.caseType'), exact: true });
      await expect(caseType).toHaveValue('');
      await caseType.selectOption('Discipline');
      const incident = region.getByLabel(t(lang, 'caseIntake.incidentDate'), { exact: true });
      await incident.fill('2026-12-01');
      const deadline = region.getByLabel(t(lang, 'cases.deadlineField'), { exact: true });
      await deadline.fill('2026-12-20');
      // This edition has no filing clock and no contract picker in the form.
      await expect(region.getByRole('button', { name: t(lang, 'caseIntake.procedureUseDate'), exact: true })).toHaveCount(0);
      await expect(region.getByRole('button', { name: t(lang, 'caseIntake.insertFromContract'), exact: true })).toHaveCount(0);
      await expect(deadline).toHaveValue('2026-12-20');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (proofDir) await page.screenshot({ path: join(proofDir, `staff-intake-${width}-${lang}.png`), fullPage: true });
      await deadline.fill('2026-12-20');
      const submit = region.getByRole('button', { name: t(lang, 'caseIntake.open'), exact: true });
      await submit.click(); await expect(region.getByRole('alert')).toBeVisible();
      await expect(submit).toBeDisabled();
      await expect(region.getByRole('alert')).toHaveText(t(lang, 'caseIntake.openUnconfirmed'));
      await expect(title).toHaveValue('Fixture case');
      await expect(description).toHaveValue('Keep these details after a failed save.');
      await page.setViewportSize({ width: width === 390 ? 1280 : 390, height: 900 });
      await expect(title).toHaveValue('Fixture case');
      await expect(description).toHaveValue('Keep these details after a failed save.');
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await region.getByRole('button', { name: t(lang, 'caseIntake.openAgainAnyway'), exact: true }).click();
      await expect(region.getByText(t(lang, 'caseIntake.opened', { reference: 'EX-2026-001' }), { exact: true })).toBeVisible();
      expect(await page.evaluate(() => window.fixtureWrites)).toEqual([expect.objectContaining({
        memberId: 'fixture-member', title: 'Fixture case', description: 'Keep these details after a failed save.',
        incidentDate: '2026-12-01', deadline: '2026-12-20', assignSelf: true,
      })]);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (process.env.C986_PAGE8_PROOF_DIR) await page.screenshot({ path: join(process.env.C986_PAGE8_PROOF_DIR, `pick6-${width}-${surface}-${lang}.png`), fullPage: true });
  } finally {
    await page.close();
    if (proofDir) await page.video().saveAs(join(proofDir, `staff-intake-${width}-${lang}.webm`));
  }
}, 90_000);
