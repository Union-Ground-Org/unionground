// @vitest-environment jsdom
// #15864: what was written when a case was opened, on the phone case page.
import { createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { exposedNames, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';

const app = vi.hoisted(() => ({ memberLanguage: 'en' as string, dashboard: null, regionalFormats: null }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
const fitted = vi.hoisted((): string[] => []);
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  return { ...ui, Body: (props: { children?: ReactNode; fitWords?: boolean }) => { if (props.fitWords) fitted.push(String(props.children)); return h(ui.Body, null, props.children); } };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => app }));
vi.mock('../services/memberCaseActions', () => ({ isCivilDate: (value: string) => /^\d{4}-\d{2}-\d{2}$/u.test(value) }));

const { CASE_INTAKE_PREVIEW, CaseIntakeCard, caseIntakePreview } = await import('./CaseIntakeCard');

const empty = { description: null, incidentDate: null, remedySought: null, filingStatus: null };
let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; });
const words = () => screen!.container.textContent ?? '';

describe.each<[NativeLanguage, string]>([['en', 'Dec 12, 2026'], ['es', '12 dic 2026']])('issue details in %s', (language, day) => {
  const t = nativeUiText(language);
  const show = async (props: Parameters<typeof CaseIntakeCard>[0]) => {
    app.memberLanguage = language;
    screen = await render(h(CaseIntakeCard, props));
  };

  it('shows what happened, the day, the remedy and the filing status in the website’s order', async () => {
    await show({ intake: { description: 'Three overtime hours are missing.\nPayroll did not answer.', incidentDate: '2026-12-12', remedySought: 'Pay the three hours.', filingStatus: 'informal' } });
    expect(words()).toBe([
      t('Issue details'), t('What happened'), 'Three overtime hours are missing.\nPayroll did not answer.',
      t('Date it happened'), day, t('Remedy sought'), 'Pay the three hours.',
      t('Informal or filed'), t('Informal: not filed with the employer'),
    ].join(''));
    expect(words()).not.toContain(t('Contract clause'));
  });

  it('says which part was left empty, and names the worker’s contract articles', async () => {
    await show({ intake: { ...empty, filingStatus: 'filed' }, articles: ' Article 21 ' });
    expect(words()).toContain(`${t('What happened')}${t('Not recorded')}${t('Date it happened')}${t('Not recorded')}${t('Remedy sought')}${t('Not recorded')}`);
    expect(words()).toContain(t('Filed with the employer'));
    expect(words()).toContain(`${t('Contract clause')}Article 21`);
  });

  it('says that nothing was recorded instead of showing nothing', async () => {
    await show({ intake: { ...empty, description: '  ' }, articles: null });
    expect(words()).toBe([t('Issue details'), t('What happened, the date and the remedy were not recorded when this issue was opened.'), t('Contract clause'), t('Not recorded')].join(''));
  });

  it('opens a long text in place', async () => {
    const long = `${'The shift list changed again. '.repeat(120)}Last words.`;
    await show({ intake: { ...empty, description: long, remedySought: 'Short.' } });
    const open = `${t('Show the full text')}: ${t('What happened')}`;
    expect(words()).not.toContain('Last words.');
    expect(exposedNames(screen!.container)).toContain(open);
    await press(getExposed(screen!.container, open));
    expect(words()).toContain('Last words.');
    await press(getExposed(screen!.container, `${t('Show less')}: ${t('What happened')}`));
    expect(words()).not.toContain('Last words.');
  });
});

describe('text size', () => {
  // fitWords sizes a text by its longest word: a pasted link would shrink all of it.
  it('fits only the app’s own short values, never the words a person typed', async () => {
    app.memberLanguage = 'en'; fitted.length = 0;
    await render(h(CaseIntakeCard, { intake: { description: 'See https://example.org/a-very-long-address', incidentDate: '2026-12-12', remedySought: null, filingStatus: 'filed' }, articles: 'Article 21' })).then((drawn) => { screen = drawn; });
    expect(fitted).toEqual(['Dec 12, 2026', 'Not recorded', 'Filed with the employer']);
  });
});

describe('the start of a long text', () => {
  it('ends between words, keeps a text just over the limit whole, and never cuts a character in two', () => {
    expect(caseIntakePreview('a'.repeat(CASE_INTAKE_PREVIEW + 200))).toBeNull();
    const start = caseIntakePreview('overtime '.repeat(200))!;
    expect(start.length).toBeLessThanOrEqual(CASE_INTAKE_PREVIEW + 1);
    expect(start).toMatch(/overtime…$/u);
    expect(caseIntakePreview(`x${'😀'.repeat(900)}`)).toMatch(/^x😀+…$/u);
  });
});
