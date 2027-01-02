// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RevealContext, type KeyboardReveal } from '../components/keyboardRevealContext';
import { OUTCOME_LAYOUT_MS } from '../components/useOutcomeInView';
import { exposedNames, getExposed, press, render, setPlatform, TextInput, type, type Rendered } from '../testing/reactNativeStandIn';
import { signIn } from '../testing/retainedDraftHarness';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { chapterBudgetCatalogue } from '../../../../src/lib/i18n/chapterBudget.js';
import { chapterBudgetCopy } from '../lib/chapterBudgetCopy';
import { noteResumeDraftReadFailure } from '../lib/resumeDraftHolder';

// #14851: on both phones the President reads the chapter budget with
// no New, Edit or Save; an Admin and the Treasurer save it. A refused save
// keeps the typed figures and says who saves budgets, in English and Spanish.
type Answer = { data: unknown; error: unknown; status?: number };
type Question = { title: string; body: string; buttons: { text: string; onPress?: () => void }[] };
const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es', roles: ['vp'] as string[], choices: [] as string[], currency: 'USD' as string | null, access: {} as Record<string, unknown>,
  followsOutcome: false,
  accessError: null as unknown, checking: false, budgets: [] as unknown[], alerts: [] as string[], questions: [] as Question[],
  refresh: vi.fn<(why: string) => Promise<void>>(), rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<unknown>>(), save: vi.fn<(args: Record<string, unknown>) => Promise<unknown>>(),
}));
vi.mock('react-native', async () => ({ ...(await import('../testing/reactNativeStandIn')),
  Alert: { alert: (title: string, body: string, buttons: Question['buttons']) => { port.questions.push({ title, body, buttons }); } } }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt' }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ destructive: '#a00', input: '#fff', border: '#ccc', foreground: '#000', primary: '#060', appearance: 'light' }) }));
vi.mock('../components/useOutcomeInView', async (original) => {
  const real: typeof import('../components/useOutcomeInView') = await original();
  return { ...real, useOutcomeInView: (...args: Parameters<typeof real.useOutcomeInView>) => port.followsOutcome ? real.useOutcomeInView(...args) : { current: null } };
});
vi.mock('../lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: (message: string | null) => { if (message) port.alerts.push(message); } }));
vi.mock('../services/memberSwitches', () => ({ useMemberOrganizationCurrency: () => port.currency, refreshMemberConfiguration: vi.fn() }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => ({ rpc: port.rpc }), 'officer-a'), createCapturedSessionRpcClient: () => ({}) }));
vi.mock('../state/AppProvider', async () => {
  // The kept drafts and the screen hear of the same person and role, as in the app.
  const { harnessApp, syncedApp } = await import('../testing/retainedDraftHarness');
  return { useApp: () => syncedApp({ ...harnessApp(), memberLanguage: port.language, authorizedRoles: port.roles, chapterRoles: port.roles, chosenStaffRole: null, staffRoleChoices: port.choices, refresh: port.refresh,
    ...(port.checking ? { resumeDraftReads: { dashboard: false, memberships: false, staff: false } } : {}) }) };
});

import { ChapterBudgets } from './ChapterBudgets';

const budget = { id: 'b-1', revision: 3, title: 'October budget', period_start: '2026-10-01', period_end: '2026-10-31', notes: 'Committee notes', items: [{ name: 'Room', planned: 125.25, actual: 99.5 }] };
const refusal: Answer = { data: null, status: 403, error: { code: '42501', message: 'budget writes belong to an Admin or the Treasurer' } };
const LANGUAGES: ('en' | 'es')[] = ['en', 'es'];
let view: Rendered | null = null;
const show = async () => { view = await render(h(ChapterBudgets)); await settle(); return view.container; };
const settle = () => act(async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); });
const has = (name: string) => exposedNames(view!.container).includes(name);
const tap = async (name: string | RegExp) => { await press(getExposed(view!.container, name)); await settle(); };
const calls = (name: string) => port.rpc.mock.calls.filter(([called]) => called === name);

beforeEach(() => {
  signIn('chapter');
  Object.assign(port, { followsOutcome: false, language: 'en', roles: ['vp'], choices: [], currency: 'USD', access: { canRead: true, canWrite: false, legacyRead: true }, accessError: null, checking: false, budgets: [budget], alerts: [], questions: [] });
  port.refresh.mockReset().mockResolvedValue(undefined);
  port.save.mockReset().mockResolvedValue({ data: {}, error: null });
  port.rpc.mockReset().mockImplementation(async (name, args) => name === 'get_chapter_budget_access' ? { data: port.accessError ? null : port.access, error: port.accessError }
    : name === 'list_chapter_budgets' ? { data: port.budgets, error: null } : port.save(args));
});
afterEach(async () => { await view?.unmount(); view = null; });
const answer = async (text: string) => { await act(async () => { port.questions.at(-1)?.buttons.find((button) => button.text === text)?.onPress?.(); }); await settle(); };

describe.each(['ios', 'android'] as const)('campaign budgets on My campaign (%s)', (os) => {
  beforeEach(() => setPlatform(os));

  it.each(['en', 'es'] as const)('shows the campaign chair the figures and no way to save (%s)', async (language) => {
    port.language = language;
    const c = chapterBudgetCopy(language);
    const container = await show();
    expect(container.textContent).toContain(c.readOnly);
    expect(calls('list_chapter_budgets')).toHaveLength(0); // figures are read once the card is opened
    await tap(c.show);
    expect(container.textContent).toContain('October budget');
    expect(container.textContent).toContain('Committee notes');
    expect(container.textContent).toContain('$125.25');
    for (const name of [c.create, c.save, c.edit.replace('{title}', 'October budget')]) expect(has(name), name).toBe(false);
  });

  it.each([
    ['an Admin', ['admin'], { canRead: true, canWrite: true, legacyRead: false }],
    ['the Treasurer, who holds no staff desk on the phone', [], { canRead: true, canWrite: true, legacyRead: false }],
    ['the Treasurer, before the server says who saves', [], { canRead: true, legacyRead: false }],
  ])('lets %s correct a budget and save it', async (_who, roles, access) => {
    Object.assign(port, { roles, access });
    await show();
    await tap('Show budgets');
    expect(view!.container.textContent).not.toContain('The campaign chair reads budgets');
    await tap('Edit October budget');
    await type(getExposed(view!.container, 'Line item 1, Planned (USD)'), '140');
    await tap('Save budget');
    expect(port.save).toHaveBeenCalledWith(expect.objectContaining({ p_expected_org: 'org-a', p_expected_chapter: 'chapter-a', p_id: 'b-1', p_revision: 3, p_items: [{ name: 'Room', planned: 140, actual: 99.5 }], p_currency: 'USD' }));
    expect(view!.container.textContent).toContain('Saved');
    expect(has('Save budget')).toBe(false);
  });

  it.each(['en', 'es'] as const)('keeps the typed figures when the server refuses a reader, and says who saves (%s)', async (language) => {
    // The role was changed after the page asked: the server refuses, the phone says why.
    Object.assign(port, { language, roles: ['vp'], access: { canRead: true, canWrite: true, legacyRead: true } });
    const c = chapterBudgetCopy(language);
    const planned = `${c.line.replace('{number}', '1')}, ${c.planned.replace('{currency}', 'USD')}`;
    await show();
    await tap(c.show);
    await tap(c.edit.replace('{title}', 'October budget'));
    await type(getExposed(view!.container, planned), '321.45');
    port.save.mockResolvedValue(refusal);
    port.access = { canRead: true, canWrite: false, legacyRead: true };
    await tap(c.save);
    expect(view!.container.textContent).toContain(c.failure.reader);
    expect(port.alerts).toContain(c.failure.reader);
    expect(getExposed(view!.container, planned)).toHaveProperty('value', '321.45');
    expect(has(c.save)).toBe(false); // the page asked again and now knows
    expect(port.save).toHaveBeenCalledTimes(1);
    await tap(c.cancel);
    await answer(c.discard);
    expect(has(c.editor)).toBe(false);
  });

  it.each(['en', 'es'] as const)('asks before Cancel erases typed figures, and closes an unchanged form at once (%s)', async (language) => {
    Object.assign(port, { language, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const c = chapterBudgetCopy(language);
    const notes = () => getExposed(view!.container, c.notes);
    await show();
    await tap(c.show);
    await tap(c.edit.replace('{title}', 'October budget'));
    await tap(c.cancel);
    expect(port.questions).toHaveLength(0);
    expect(has(c.editor)).toBe(false);

    await tap(c.edit.replace('{title}', 'October budget'));
    await type(notes(), 'Two hours of typing');
    await tap(c.cancel);
    expect(port.questions).toHaveLength(1);
    // The phone cuts a long title, so the name stands on a line of its own in the text, which wraps.
    expect(port.questions[0]).toMatchObject(language === 'es'
      ? { title: '¿Descartar los cambios sin guardar?', body: '«October budget»\n\nSe borra lo que escribiste y no guardaste. Lo que guardaste queda como lo guardaste.' }
      : { title: 'Discard unsaved changes?', body: '“October budget”\n\nWhat you typed and did not save is erased. What you saved stays as you saved it.' });
    expect(notes()).toHaveProperty('value', 'Two hours of typing');
    await answer(c.keepEditing);
    expect(notes()).toHaveProperty('value', 'Two hours of typing');
    await tap(c.cancel);
    await answer(c.discard);
    expect(has(c.editor)).toBe(false);
    expect(port.save).not.toHaveBeenCalled();
  });

  it('asks about a new budget without a name, and knows after a return what was typed', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    await show();
    await tap('Show budgets');
    await tap('New budget');
    await type(getExposed(view!.container, 'Notes'), 'Hall');
    await view!.unmount();
    await show();
    await tap('Cancel');
    expect(port.questions[0]).toMatchObject({ title: 'Discard unsaved changes?', body: chapterBudgetCopy('en').discardBody });
    expect(getExposed(view!.container, 'Notes')).toHaveProperty('value', 'Hall');
  });

  it.each([
    ['nothing', false, false], ['the budgets, as the campaign chair or with a budget office', true, true],
  ])('shows an Admin who works in another role %s', async (_what, legacyRead, shown) => {
    Object.assign(port, { roles: ['steward'], choices: ['steward', 'admin'], access: { canRead: true, canWrite: true, legacyRead } });
    expect((await show()).textContent !== '').toBe(shown);
  });

  it('keeps an unfinished budget when the page is left and opened again', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    await show();
    await tap('Show budgets');
    await tap('New budget');
    await type(getExposed(view!.container, 'Budget name'), 'November');
    expect(getExposed(view!.container, 'Save budget').getAttribute('aria-disabled')).toBe('true');
    await view!.unmount();
    await show();
    expect(getExposed(view!.container, 'Budget name')).toHaveProperty('value', 'November');
  });

  it('opens no form while the app is still checking who the person is', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false }, checking: true });
    await show();
    await tap('Show budgets');
    for (const name of ['New budget', 'Edit October budget']) expect(getExposed(view!.container, name).getAttribute('aria-disabled'), name).toBe('true');
    await tap('New budget');
    expect(has('Budget name')).toBe(false);
  });

  it('says so when that check failed, and checks again', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false }, checking: true });
    await show();
    expect(view!.container.textContent).not.toContain('could not be checked');
    await act(async () => { noteResumeDraftReadFailure({ status: 500 }); });
    expect(view!.container.textContent).toContain('Your saved work could not be checked. Try again.');
    await tap('Try again');
    expect(port.refresh).toHaveBeenCalledExactlyOnceWith('user-refresh');
  });

  it('says that nobody knows after a lost reply, and reads the list again', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    await show();
    await tap('Show budgets');
    await tap('Edit October budget');
    await type(getExposed(view!.container, 'Notes'), 'Keep this');
    port.save.mockRejectedValue(new TypeError('Network request failed'));
    const before = calls('list_chapter_budgets').length;
    await tap('Save budget');
    expect(view!.container.textContent).toContain('nobody knows yet whether this budget was saved');
    expect(getExposed(view!.container, 'Notes')).toHaveProperty('value', 'Keep this');
    expect(calls('list_chapter_budgets')).toHaveLength(before + 1);
  });

  it.each(['en', 'es'] as const)('after a lost reply to a change, shows what is saved now beside the form, and keeps saying so while somebody types (%s)', async (language) => {
    Object.assign(port, { language, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const c = chapterBudgetCopy(language);
    const planned = `${c.line.replace('{number}', '1')}, ${c.planned.replace('{currency}', 'USD')}`;
    await show();
    await tap(c.show);
    await tap(c.edit.replace('{title}', 'October budget'));
    await type(getExposed(view!.container, planned), '140');
    expect(view!.container.textContent).not.toContain(c.savedNow);
    port.save.mockRejectedValue(new TypeError('Network request failed'));
    port.budgets = [{ ...budget, revision: 4, items: [{ name: 'Room', planned: 140, actual: 99.5 }] }]; // it did arrive
    await tap(c.save);
    expect(view!.container.textContent).toContain(c.savedNow);
    expect(view!.container.textContent).toContain('$140.00');
    await type(getExposed(view!.container, c.notes), 'One more word');
    expect(view!.container.textContent).toContain(c.failure.unconfirmed);
    expect(getExposed(view!.container, planned)).toHaveProperty('value', '140');
  });

  it.each(['en', 'es'] as const)('while the connection is down, names the button to press and shows no old figures as saved (%s)', async (language) => {
    Object.assign(port, { language, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const c = chapterBudgetCopy(language);
    await show();
    await tap(c.show);
    await tap(c.edit.replace('{title}', 'October budget'));
    await type(getExposed(view!.container, c.notes), 'Hall');
    const answers = port.rpc.getMockImplementation()!;
    port.rpc.mockRejectedValue(new TypeError('Network request failed'));
    await tap(c.save);
    const words = () => view!.container.textContent;
    expect(words()).toContain(language === 'es' ? 'Pulsa «Actualizar presupuestos» y búscalo antes de volver a guardar.' : 'Press “Refresh budgets”, then look for it before you save again.');
    expect(words()).not.toMatch(/list below|lista de abajo/u);
    expect(has(c.refresh)).toBe(true);
    expect(words()).not.toContain(c.savedNow);
    expect(words()).not.toContain('$125.25');
    port.rpc.mockImplementation(answers);
    await tap(c.refresh);
    expect(words()).toContain(c.savedNow);
    expect(words()).toContain('$125.25');
    expect(getExposed(view!.container, c.notes)).toHaveProperty('value', 'Hall');
  });

  it('asks before a new budget is sent a second time after a lost reply', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false }, budgets: [] });
    await show();
    await tap('Show budgets');
    await tap('New budget');
    for (const [label, value] of [['Budget name', 'November'], ['Period starts', '2026-11-01'], ['Period ends', '2026-11-30'], ['Line item 1, Line item name', 'Hall']]) await type(getExposed(view!.container, label!), value!);
    port.save.mockRejectedValue(new TypeError('Network request failed'));
    await tap('Save budget');
    expect(port.save).toHaveBeenCalledTimes(1);
    await type(getExposed(view!.container, 'Notes'), 'One more word');
    await tap('Save budget');
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(port.questions.at(-1)?.title).toBe('Save this new budget again?');
    port.save.mockResolvedValue({ data: {}, error: null });
    await answer('Save again');
    expect(port.save).toHaveBeenCalledTimes(2);
    expect(view!.container.textContent).toContain('Saved');
  });

  const newBudget = async () => {
    await tap('New budget');
    for (const [label, value] of [['Budget name', 'November'], ['Period starts', '2026-11-01'], ['Period ends', '2026-11-30'], ['Line item 1, Line item name', 'Hall']] as const) await type(getExposed(view!.container, label), value);
  };

  it('Refresh budgets looks on the first page for a new budget that was begun on the second', async () => {
    const page = (from: number, count: number) => Array.from({ length: count }, (_, index) => ({ ...budget, id: `b-${from + index}`, title: `Budget ${from + index}` }));
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const answers = port.rpc.getMockImplementation()!;
    const pages = [page(0, 21), page(20, 5)];
    const online: typeof answers = async (name, args) => name === 'list_chapter_budgets' ? { data: pages[Number(args.p_page)], error: null } : answers(name, args);
    port.rpc.mockImplementation(online);
    await show();
    await tap('Show budgets');
    await tap('Next page');
    await newBudget();
    port.rpc.mockRejectedValue(new TypeError('Network request failed'));
    await tap('Save budget');
    pages[0] = [{ ...budget, id: 'b-new', title: 'November' }, ...page(0, 20)]; // it did arrive: a new one comes first
    port.rpc.mockImplementation(online);
    await tap('Refresh budgets');
    expect(calls('list_chapter_budgets').map(([, args]) => args.p_page)).toEqual([0, 1, 0, 0]);
    expect(exposedNames(view!.container)).toContain('Edit November');
  });

  it.each([
    ['a busy database', { data: null, status: 503, error: { code: '57014', message: 'canceling statement' } }],
    ['a sign-in that ran out', { data: null, status: 401, error: { code: 'PGRST301', message: 'JWT expired' } }],
    ['a refusal', { data: null, status: 403, error: { code: '42501', message: 'budget office required' } }],
  ])('still says that nobody knows when the second try ends in %s', async (_what, second) => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false }, budgets: [] });
    await show();
    await tap('Show budgets');
    await newBudget();
    port.save.mockRejectedValue(new TypeError('Network request failed'));
    await tap('Save budget');
    port.save.mockResolvedValue(second);
    await tap('Save budget');
    await answer('Save again');
    expect(port.save).toHaveBeenCalledTimes(2);
    expect(view!.container.textContent).toContain('nobody knows yet whether this budget was saved');
    expect(view!.container.textContent).not.toContain('This budget was not saved');
  });

  it('says that the budget changed when that is the answer to the second try', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    await show();
    await tap('Show budgets');
    await tap('Edit October budget');
    await type(getExposed(view!.container, 'Notes'), 'Hall');
    port.save.mockRejectedValue(new TypeError('Network request failed'));
    await tap('Save budget');
    port.save.mockResolvedValue({ data: null, status: 409, error: { code: 'PT409', message: 'budget conflict' } });
    await tap('Save budget');
    expect(view!.container.textContent).toContain('This budget changed or is no longer available.');
  });

  it.each(LANGUAGES)('after a conflict keeps the warning, the saved figures and the field in use while somebody types (%s)', async (language) => {
    Object.assign(port, { language, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const c = chapterBudgetCopy(language);
    await show();
    await tap(c.show);
    await tap(c.edit.replace('{title}', 'October budget'));
    await type(getExposed(view!.container, c.notes), 'Hall');
    port.save.mockResolvedValue({ data: null, status: 409, error: { code: 'PT409', message: 'budget conflict' } });
    port.budgets = [{ ...budget, revision: 4, items: [{ name: 'Room', planned: 130.75, actual: 99.5 }] }];
    await tap(c.save);
    const field = getExposed(view!.container, c.notes);
    await type(field, 'Hall and heating');
    expect(getExposed(view!.container, c.notes)).toBe(field); // the same field: the keyboard stays
    expect(view!.container.textContent).toContain(c.failure.changed);
    expect(view!.container.textContent).toContain(c.savedNow);
    expect(view!.container.textContent).toContain('130.75');
    await tap(c.cancel);
    await answer(c.discard);
    await tap(c.edit.replace('{title}', 'October budget'));
    expect(view!.container.textContent).not.toContain(c.failure.changed);
  });

  it.each(LANGUAGES)('offers Try again when a later question about access is refused, and comes back (%s)', async (language) => {
    Object.assign(port, { language, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const c = chapterBudgetCopy(language);
    await show();
    await tap(c.show);
    port.accessError = { code: '42501', message: 'budget office required' };
    await tap(c.refresh);
    expect(view!.container.textContent).toContain(c.unavailable);
    expect(view!.container.textContent).not.toContain('125.25');
    port.accessError = null;
    await tap(c.retry);
    expect(view!.container.textContent).toContain('125.25');
  });

  it('keeps a button to press beside an unknown save when the right to read has ended', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    await show();
    await tap('Show budgets');
    await tap('Edit October budget');
    await type(getExposed(view!.container, 'Notes'), 'Hall');
    port.save.mockRejectedValue(new TypeError('Network request failed'));
    await tap('Save budget');
    port.save.mockResolvedValue({ data: null, status: 403, error: { code: '42501', message: 'budget office required' } });
    port.access = { canRead: false, canWrite: false, legacyRead: false };
    await tap('Save budget');
    expect(view!.container.textContent).toContain('Press “Refresh budgets”');
    expect(view!.container.textContent).not.toContain('$125.25');
    port.access = { canRead: true, canWrite: true, legacyRead: false };
    await tap('Refresh budgets');
    expect(view!.container.textContent).toContain('$125.25');
    expect(getExposed(view!.container, 'Notes')).toHaveProperty('value', 'Hall');
  });

  it.each([false, true])('shows that a budget is saved unless another field was entered meanwhile (moved: %s)', async (moved) => {
    Object.assign(port, { followsOutcome: true, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const bringIntoView = vi.fn<KeyboardReveal['bringIntoView']>();
    const page: KeyboardReveal = { reveal: () => undefined, release: () => undefined, bringIntoView };
    view = await render(h(RevealContext.Provider, { value: page }, h(ChapterBudgets)));
    await settle();
    await tap('Show budgets');
    await tap('Edit October budget');
    await type(getExposed(view.container, 'Notes'), 'Hall');
    // React Native can still name a field of a page that was left.
    let focus = 'old field';
    Object.assign(TextInput, { State: { currentlyFocusedInput: () => focus } });
    try {
      let arrive: () => void = () => undefined;
      port.save.mockReturnValueOnce(new Promise((resolve) => { arrive = () => resolve({ data: {}, error: null }); }));
      await tap('Save budget');
      if (moved) focus = 'another field';
      await act(async () => { arrive(); });
      await settle();
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, OUTCOME_LAYOUT_MS + 40); }); });
      expect(view.container.textContent).toContain(chapterBudgetCopy('en').saved);
      expect(bringIntoView).toHaveBeenCalledTimes(moved ? 0 : 1);
    } finally {
      Reflect.deleteProperty(TextInput, 'State');
    }
  });

  it('asks before a new budget is sent again after the database connection was lost', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false }, budgets: [] });
    await show();
    await tap('Show budgets');
    await newBudget();
    port.save.mockResolvedValue({ data: null, status: 503, error: { code: '57P01', message: 'terminating connection due to administrator command' } });
    await tap('Save budget');
    expect(view!.container.textContent).toContain('nobody knows yet whether this budget was saved');
    await tap('Save budget');
    expect(port.save).toHaveBeenCalledTimes(1);
    expect(port.questions.at(-1)?.title).toBe('Save this new budget again?');
  });

  it.each(LANGUAGES)('says why Save is gone when the question about access is refused beside an open form (%s)', async (language) => {
    Object.assign(port, { language, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const c = chapterBudgetCopy(language);
    await show();
    await tap(c.show);
    await tap(c.edit.replace('{title}', 'October budget'));
    await type(getExposed(view!.container, c.notes), 'Hall');
    port.accessError = { code: '42501', message: 'MFA required' };
    await tap(c.refresh);
    expect(has(c.save)).toBe(false);
    expect(view!.container.textContent).toContain(c.unavailable);
    expect(getExposed(view!.container, c.notes)).toHaveProperty('value', 'Hall');
    port.accessError = null;
    port.access = { canRead: false, canWrite: false, legacyRead: false };
    await tap(c.refresh);
    expect(view!.container.textContent).not.toContain(c.unavailable);
    expect(view!.container.textContent).toContain(c.privacy);
    port.access = { canRead: true, canWrite: true, legacyRead: false };
    await tap(c.refresh);
    expect(has(c.save)).toBe(true);
    expect(getExposed(view!.container, c.notes)).toHaveProperty('value', 'Hall');
  });

  it('offers the Treasurer, who holds no staff desk on the phone, Try again too', async () => {
    Object.assign(port, { roles: [], access: { canRead: true, canWrite: true, legacyRead: false } });
    await show();
    await tap('Show budgets');
    port.accessError = { code: '42501', message: 'MFA required' };
    await tap('Refresh budgets');
    expect(view!.container.textContent).toContain('Campaign budgets could not be read. Try again.');
    port.accessError = null;
    await tap('Try again');
    expect(view!.container.textContent).toContain('$125.25');
  });

  it.each([
    ['en', '22023', 'money currency mismatch', 'currency'], ['es', '22023', 'money currency mismatch', 'currency'],
    ['en', '42501', 'MFA required', 'twoStep'], ['es', '42501', 'MFA required', 'twoStep'],
    ['en', 'PGRST301', 'JWT expired', 'signIn'], ['es', 'PGRST301', 'JWT expired', 'signIn'],
  ] satisfies ['en' | 'es', string, string, 'currency' | 'twoStep' | 'signIn'][])('after a lost reply also says what the next try needs (%s, %s %s)', async (language, code, message, reason) => {
    Object.assign(port, { language, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const c = chapterBudgetCopy(language);
    await show();
    await tap(c.show);
    await tap(c.edit.replace('{title}', 'October budget'));
    await type(getExposed(view!.container, c.notes), 'Hall');
    port.save.mockRejectedValue(new TypeError('Network request failed'));
    await tap(c.save);
    expect(view!.container.textContent).not.toContain(c.also[reason]);
    port.save.mockResolvedValue({ data: null, status: 400, error: { code, message } });
    await tap(c.save);
    expect(view!.container.textContent).toContain(c.failure.unconfirmed);
    expect(view!.container.textContent).toContain(c.also[reason]);
    expect(view!.container.textContent).not.toContain(c.failure[reason]);
    expect(port.alerts.at(-1)).toContain(c.also[reason]);
  });

  it('looks on the same page for the budget when the right to read comes back', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    port.budgets = Array.from({ length: 21 }, (_, index) => ({ ...budget, id: `b-${index}`, title: `Budget ${index}` }));
    await show();
    await tap('Show budgets');
    await tap('Next page');
    await tap('Edit Budget 3');
    port.accessError = { code: '42501', message: 'MFA required' };
    await tap('Refresh budgets');
    port.accessError = null;
    await tap('Refresh budgets');
    expect(calls('list_chapter_budgets').at(-1)?.[1].p_page).toBe(1);
  });

  it('never tells somebody to reopen the latest version of a budget that is new', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false }, budgets: [] });
    await show();
    await tap('Show budgets');
    await newBudget();
    port.save.mockResolvedValue({ data: null, status: 409, error: { code: '40001', message: 'could not serialize access' } });
    await tap('Save budget');
    expect(view!.container.textContent).toContain('This budget was not saved. Try again.');
    expect(view!.container.textContent).not.toContain('reopen the latest version');
    port.save.mockRejectedValue(new TypeError('Network request failed'));
    await tap('Save budget');
    port.save.mockResolvedValue({ data: null, status: 409, error: { code: '40001', message: 'could not serialize access' } });
    await tap('Save budget');
    await answer('Save again');
    expect(view!.container.textContent).toContain('nobody knows yet whether this budget was saved');
    expect(view!.container.textContent).not.toContain('reopen the latest version');
  });

  it.each(LANGUAGES)('puts nothing above the message when the page learns that somebody only reads (%s)', async (language) => {
    // The page has scrolled to the message by then: a line added above it pushed the message off the screen again.
    Object.assign(port, { language, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const c = chapterBudgetCopy(language);
    const above = () => view!.container.textContent.split(c.failure.reader)[0];
    await show();
    await tap(c.show);
    await tap(c.edit.replace('{title}', 'October budget'));
    await type(getExposed(view!.container, c.notes), 'Hall');
    port.save.mockResolvedValue(refusal);
    let arrive = (_answer: Answer) => {};
    const answers = port.rpc.getMockImplementation()!;
    port.rpc.mockImplementation(async (name, args) => name === 'get_chapter_budget_access' ? new Promise<Answer>((done) => { arrive = done; }) : answers(name, args));
    await tap(c.save);
    expect(view!.container.textContent).toContain(c.failure.reader);
    expect(has(c.save)).toBe(true); // the answer about access is still on its way
    const before = above();
    await act(async () => { arrive({ data: { canRead: true, canWrite: false, legacyRead: true }, error: null }); });
    await settle();
    expect(has(c.save)).toBe(false);
    expect(above()).toBe(before);
    expect(view!.container.textContent.split(c.readOnly)).toHaveLength(2); // said once, in the message
    // The next keystroke takes the message; the line then stands where Save was, under the fields.
    await type(getExposed(view!.container, c.notes), 'Hall and heating');
    expect(view!.container.textContent).not.toContain(c.failure.reader);
    const text = view!.container.textContent;
    expect(text.indexOf(c.readOnly)).toBeGreaterThan(text.indexOf(c.addLine));
    port.rpc.mockImplementation(answers);
    await tap(c.cancel);
    await answer(c.discard);
    expect(view!.container.textContent.indexOf(c.readOnly)).toBeLessThan(view!.container.textContent.indexOf('October budget'));
  });

  it('keeps the form and the reason when the refusal also ends the right to read', async () => {
    Object.assign(port, { roles: [], access: { canRead: true, canWrite: true, legacyRead: false } });
    await show();
    await tap('Show budgets');
    await tap('Edit October budget');
    await type(getExposed(view!.container, 'Notes'), 'Two hours of typing');
    port.save.mockResolvedValue({ data: null, status: 403, error: { code: '42501', message: 'budget office required' } });
    port.access = { canRead: false, canWrite: false, legacyRead: false };
    await tap('Save budget');
    expect(view!.container.textContent).toContain('Your role does not allow this change.');
    expect(getExposed(view!.container, 'Notes')).toHaveProperty('value', 'Two hours of typing');
    expect(view!.container.textContent).not.toContain('$125.25');
    expect(has('Save budget')).toBe(false);
    await tap('Cancel');
    await answer('Discard changes');
    expect(view!.container.textContent).toBe('');
  });

  it('tries the page again that failed, not the one on screen', async () => {
    port.budgets = Array.from({ length: 21 }, (_, index) => ({ ...budget, id: `b-${index}`, title: `Budget ${index}` }));
    await show();
    await tap('Show budgets');
    const answers = port.rpc.getMockImplementation()!;
    port.rpc.mockImplementation(async (name, args) => { if (name === 'list_chapter_budgets') throw new TypeError('Network request failed'); return answers(name, args); });
    await tap('Next page');
    port.rpc.mockImplementation(answers);
    await tap('Try again');
    expect(calls('list_chapter_budgets').map(([, args]) => args.p_page)).toEqual([0, 1, 1]);
  });

  it('shows a worker nothing, also when the question about access fails', async () => {
    Object.assign(port, { roles: [], access: { canRead: false, canAssign: false } });
    expect((await show()).textContent).toBe('');
    await view!.unmount();
    port.accessError = new TypeError('Network request failed');
    expect((await show()).textContent).toBe('');
    expect(calls('list_chapter_budgets')).toHaveLength(0);
  });

  it('tells the campaign chair that the budgets could not be read, and tries again', async () => {
    port.accessError = new TypeError('Network request failed');
    expect((await show()).textContent).toContain('Campaign budgets could not be read. Try again.');
    port.accessError = null;
    await tap('Try again');
    expect(view!.container.textContent).toContain('The campaign chair reads budgets.');
  });

  it.each(LANGUAGES)('says who saves while a kept form waits for the currency (%s)', async (language) => {
    Object.assign(port, { language, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    const c = chapterBudgetCopy(language);
    await show();
    await tap(c.show);
    await tap(c.edit.replace('{title}', 'October budget'));
    await type(getExposed(view!.container, c.notes), 'Hall');
    await view!.unmount();
    Object.assign(port, { currency: null, access: { canRead: true, canWrite: false, legacyRead: true } });
    await show();
    expect(has(c.notes)).toBe(false); // the form needs the currency
    expect(view!.container.textContent).toContain(c.currency);
    expect(view!.container.textContent).toContain(c.readOnly);
    await view!.unmount();
    port.currency = 'USD';
    await show();
    expect(getExposed(view!.container, c.notes)).toHaveProperty('value', 'Hall');
    expect(view!.container.textContent.split(c.readOnly)).toHaveLength(2);
  });

  it('looks for an edited budget on its own page after the next page could not be read', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    port.budgets = Array.from({ length: 21 }, (_, index) => ({ ...budget, id: `b-${index}`, title: `Budget ${index}` }));
    await show();
    await tap('Show budgets');
    const answers = port.rpc.getMockImplementation()!;
    port.rpc.mockImplementation(async (name, args) => { if (name === 'list_chapter_budgets') throw new TypeError('Network request failed'); return answers(name, args); });
    await tap('Next page');
    port.rpc.mockImplementation(answers);
    await tap('Edit Budget 3');
    await type(getExposed(view!.container, 'Notes'), 'Hall');
    await tap('Refresh budgets');
    expect(calls('list_chapter_budgets').at(-1)?.[1].p_page).toBe(0);
    port.save.mockRejectedValue(new TypeError('Network request failed'));
    await tap('Save budget');
    expect(calls('list_chapter_budgets').at(-1)?.[1].p_page).toBe(0);
    expect(view!.container.textContent).toContain('What is saved now:');
  });

  it('looks for an edited budget on its own page after the list was refused once', async () => {
    Object.assign(port, { roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    port.budgets = Array.from({ length: 21 }, (_, index) => ({ ...budget, id: `b-${index}`, title: `Budget ${index}` }));
    await show();
    await tap('Show budgets');
    await tap('Next page');
    await tap('Edit Budget 3');
    await type(getExposed(view!.container, 'Notes'), 'Hall');
    const answers = port.rpc.getMockImplementation()!;
    port.rpc.mockImplementation(async (name, args) => name === 'list_chapter_budgets' ? { data: null, error: { code: '42501', message: 'budget office required' } } : answers(name, args));
    await tap('Refresh budgets');
    port.rpc.mockImplementation(answers);
    port.save.mockRejectedValue(new TypeError('Network request failed'));
    await tap('Save budget');
    expect(calls('list_chapter_budgets').at(-1)?.[1].p_page).toBe(1);
  });

  it('takes no amounts until the organization’s currency is known', async () => {
    Object.assign(port, { currency: null, roles: ['admin'], access: { canRead: true, canWrite: true, legacyRead: false } });
    await show();
    await tap('Show budgets');
    expect(view!.container.textContent).toContain('currency is not known yet');
    expect(view!.container.textContent).not.toContain('125.25');
    expect(has('New budget')).toBe(false);
  });
});

it('says what the website says, word for word, where both have the sentence', () => {
  for (const language of ['en', 'es'] as const) {
    const web = chapterBudgetCatalogue[language] as Record<string, string>;
    const c = chapterBudgetCopy(language);
    expect([c.title, c.readOnly, c.create, c.edit, c.empty, c.save, c.failure.reader, c.planned, c.actual, c.editorOpen])
      .toEqual(['title', 'readOnly', 'new', 'edit', 'empty', 'save', 'writerRefused', 'planned', 'actual', 'editorOpen'].map((key) => web[`budget.${key}`]));
  }
});
