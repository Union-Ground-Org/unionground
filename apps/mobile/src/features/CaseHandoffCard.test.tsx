// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { nativeCatalogLabel, type NativeLanguage } from '../lib/nativeUiCopy';
import { caseHandoffWords, fillHandoffWords as fill } from '../../../../src/lib/caseHandoffWords.js';
import { dayCheckWords } from '../../../../src/lib/i18n/caseDayCheck.js';

type Reply = { data: unknown; error: { code: string; details?: string; hint?: string } | null };
const port = vi.hoisted(() => ({
  language: 'en' as NativeLanguage,
  rpc: vi.fn<(name: string, params?: Record<string, unknown>) => Promise<Reply>>(),
  push: vi.fn<(href: string) => void>(),
  focus: () => {},
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return { useRouter: () => ({ push: port.push }), useFocusEffect: (effect: () => void) => { port.focus = effect; useEffect(effect, [effect]); } };
});
vi.mock('../state/AppProvider', () => ({ useApp: () => ({}) }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => [{ key: 'grid_shift', labelEn: 'Shift swap', labelEs: 'Cambio de turno' }] }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language, locale: `${port.language}-US`, regionalFormats: null, catalogLabel: (label: string) => nativeCatalogLabel(port.language, label) }) }));
vi.mock('../lib/useNativeGroupClock', () => ({ useNativeGroupClock: () => ({ viewerZone: 'America/Chicago', formatMoment: (value: string) => `on ${value.slice(0, 10)}` }) }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => ({ client: async () => ({ rpc: port.rpc }) }) }));

const { CaseHandoffCard, CaseHandoffOffersCard, StewardOwnLoad } = await import('./CaseHandoffCard');

// #14158 (AS3): one Steward hands a case to another, in both phone apps.
let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; port.rpc.mockReset(); port.push.mockReset(); });
const ok = (data: unknown): Reply => ({ data, error: null });
const desk = { mine: true, blocked: null, pending: null, notes: [], reminders: 1, candidates: [{ id: 'ben', name: 'Ben Osei', open: 1 }, { id: 'cy', name: 'Cy Lam', open: 4 }] };
const text = () => screen!.container.textContent ?? '';
const tap = (name: string) => press(getExposed(screen!.container, name));

const runs: { platform: 'ios' | 'android'; language: NativeLanguage }[] = [
  { platform: 'ios', language: 'en' }, { platform: 'ios', language: 'es' }, { platform: 'android', language: 'en' }, { platform: 'android', language: 'es' },
];
describe.each(runs)('issue handoff on $platform ($language)', ({ platform, language }) => {
  const words = caseHandoffWords(language);
  const open = async (element: Parameters<typeof render>[0]) => { setPlatform(platform); port.language = language; screen = await render(element); };

  it('offers the issue with a note and the reminders, then says it waits for an answer and can be taken back', async () => {
    port.rpc.mockResolvedValueOnce(ok(desk)).mockResolvedValueOnce(ok({ id: 'h1', status: 'pending' }))
      .mockResolvedValueOnce(ok({ ...desk, candidates: [], pending: { id: 'h1', to: 'Cy Lam', sentAt: '2029-12-24T15:00:00Z' } }))
      .mockResolvedValueOnce(ok({ id: 'h1', status: 'cancelled' })).mockResolvedValue(ok(desk));
    await open(h(CaseHandoffCard, { caseID: 'case-1' }));
    expect(text()).toContain(words.stays);
    expect(exposedNames(screen!.container)).not.toContain(words.offer);
    await tap(words.open);
    await tap(fill(words.load, { name: 'Cy Lam', count: 4 }));
    await type(getExposed(screen!.container, words.note), 'Call the witness.');
    // A yes-or-no choice: a switch, which can be turned off again.
    const reminders = () => getExposed(screen!.container, fill(words.reminders, { count: 1 }));
    expect(reminders().getAttribute('role')).toBe('switch');
    for (const checked of ['true', 'false', 'true']) {
      await press(reminders());
      expect(reminders().getAttribute('aria-checked')).toBe(checked);
    }
    await tap(words.offer);
    expect(port.rpc).toHaveBeenNthCalledWith(1, 'get_case_handoff', { p_case_id: 'case-1' });
    expect(port.rpc).toHaveBeenNthCalledWith(2, 'save_case_handoff', { p_action: 'offer', p_case_id: 'case-1', p_to: 'cy', p_note: 'Call the witness.', p_share_reminders: true });
    expect(text()).toContain(fill(words.offered, { name: 'Cy Lam' }));
    expect(text()).toContain(fill(words.pending, { name: 'Cy Lam', date: 'on 2029-12-24' }));
    await tap(words.takeBack);
    expect(port.rpc).toHaveBeenCalledWith('save_case_handoff', { p_action: 'cancel', p_handoff_id: 'h1' });
    expect(text()).toContain(words.takenBack);
    expect(text()).not.toContain(fill(words.offered, { name: 'Cy Lam' }));
  });

  it('keeps the note when the server refuses, and says why', async () => {
    port.rpc.mockResolvedValueOnce(ok(desk)).mockResolvedValueOnce({ data: null, error: { code: '22023', details: 'case_handoff_receiver' } })
      .mockResolvedValueOnce({ data: null, error: { code: '42501', hint: 'shared-demo-practice-only' } });
    await open(h(CaseHandoffCard, { caseID: 'case-1' }));
    await tap(words.open);
    await tap(fill(words.loadOne, { name: 'Ben Osei' }));
    await type(getExposed(screen!.container, words.note), 'Call the witness.');
    await tap(words.offer);
    expect(text()).toContain(words.errors.case_handoff_receiver);
    await tap(words.offer);
    expect(text()).toContain(words.errors.practice);
    expect((getExposed(screen!.container, words.note) as HTMLTextAreaElement).value).toBe('Call the witness.');
  });

  it('shows a campaign lead the notes without the form, and a restricted issue without an offer', async () => {
    const notes = [{ id: 'n1', from: null, to: 'Cy Lam', note: 'Older note', at: '2029-11-20T15:00:00Z' }];
    port.rpc.mockResolvedValue(ok({ ...desk, mine: false, candidates: [], notes }));
    await open(h(CaseHandoffCard, { caseID: 'case-1' }));
    expect(text()).toContain(fill(words.noteFromGone, { to: 'Cy Lam', date: 'on 2029-11-20' }));
    expect(text()).toContain('Older note');
    expect(exposedNames(screen!.container)).not.toContain(words.open);
    await screen!.unmount();
    port.rpc.mockResolvedValue(ok({ ...desk, blocked: 'restricted', candidates: [] }));
    await open(h(CaseHandoffCard, { caseID: 'case-1' }));
    expect(text()).toContain(words.restricted);
  });

  it('accepts an issue from the caseload and opens it only then', async () => {
    const offer = { id: 'h1', from: 'Ana Ruiz', caseType: 'discipline', step: 'Step 2', dueOn: '2030-01-09', sentAt: '2029-12-24T15:00:00Z' };
    port.rpc.mockResolvedValueOnce(ok([offer, { ...offer, id: 'h2', from: 'Jo Park', dueOn: null }]))
      .mockResolvedValueOnce(ok({ id: 'h1', status: 'accepted', caseId: 'case-1' })).mockResolvedValue(ok([]));
    const onAccepted = vi.fn<() => void>();
    await open(h(CaseHandoffOffersCard, { onAccepted }));
    expect(text()).toContain(words.offersHelp);
    expect(text()).toContain(fill(words.offerFrom, { name: 'Ana Ruiz' }));
    expect(text()).toContain('2030');
    expect(text()).toContain(`${words.due}: ${words.noDue}`);
    await tap(words.accept);
    expect(port.rpc).toHaveBeenCalledWith('save_case_handoff', { p_action: 'accept', p_handoff_id: 'h1' });
    expect(onAccepted).toHaveBeenCalledOnce();
    expect(text()).toContain(fill(words.accepted, { name: 'Ana Ruiz' }));
    await tap(words.openCase);
    expect(port.push).toHaveBeenCalledWith('/issue/case-1');
  });

  // #16894: two offers can name the same day; an offer without a date has none to check.
  it('says which offered date to check, beside that offer only', async () => {
    const offer = { id: 'h1', from: 'A', caseType: 'discipline', step: 'Step 2', dueOn: '2030-01-09', sentAt: '2029-12-24T15:00:00Z' };
    port.rpc.mockResolvedValue(ok([{ ...offer, checkDue: false }, { ...offer, id: 'h2', checkDue: true }, { ...offer, id: 'h3' },
      { ...offer, id: 'h4', checkDue: null }, { ...offer, id: 'h5', dueOn: null, checkDue: true }]));
    await open(h(CaseHandoffOffersCard, { onAccepted: () => {} }));
    const rows = text().split(fill(words.offerFrom, { name: 'A' })).slice(1);
    expect(rows.map((row) => row.includes('2030'))).toEqual([true, true, true, true, false]);
    expect(rows.map((row) => row.includes(dayCheckWords(language).check))).toEqual([false, true, false, false, false]);
  });

  it('reads the offers again on coming back, and names the kind of issue as the organization does', async () => {
    const offer = { id: 'h1', from: 'Ana Ruiz', caseType: 'grid_shift', step: 'Step 2', dueOn: null, sentAt: '2029-12-24T15:00:00Z' };
    port.rpc.mockResolvedValueOnce(ok([])).mockResolvedValue(ok([offer]));
    const onReturn = vi.fn<() => void>();
    await open(h(CaseHandoffOffersCard, { onAccepted: () => {}, onReturn }));
    expect(port.rpc).toHaveBeenCalledOnce();
    expect(text()).toBe('');
    await act(async () => { port.focus(); });
    expect(onReturn).toHaveBeenCalledOnce();
    expect(text()).toContain(`${words.kind}: ${language === 'es' ? 'Cambio de turno' : 'Shift swap'}`);
    expect(text()).not.toContain('grid_shift');
  });

  it('reads nothing again on coming back where the database has no handoffs', async () => {
    port.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    const onReturn = vi.fn<() => void>();
    await open(h(CaseHandoffOffersCard, { onAccepted: () => {}, onReturn }));
    await act(async () => { port.focus(); });
    expect(port.rpc).toHaveBeenCalledOnce();
    expect(onReturn).not.toHaveBeenCalled();
  });

  it('asks for a committee member again when the chosen one can no longer take the issue', async () => {
    port.rpc.mockResolvedValueOnce(ok(desk)).mockResolvedValueOnce({ data: null, error: { code: '22023', details: 'case_handoff_receiver' } })
      .mockResolvedValue(ok({ ...desk, candidates: [desk.candidates[0]] }));
    await open(h(CaseHandoffCard, { caseID: 'case-1' }));
    await tap(words.open);
    await tap(fill(words.load, { name: 'Cy Lam', count: 4 }));
    await tap(words.offer);
    expect(text()).toContain(words.errors.case_handoff_receiver);
    const send = () => getExposed(screen!.container, words.offer);
    expect(send().getAttribute('aria-description')).toBeNull();
    await tap(words.refresh);
    expect(send().getAttribute('aria-disabled')).toBe('true');
    expect(send().getAttribute('aria-description')).toBe(words.pickFirst);
    expect(text()).not.toContain('Cy Lam');
  });

  it('reads the caseload again when an acceptance could not be confirmed', async () => {
    const offer = { id: 'h1', from: 'Ana Ruiz', caseType: 'Pay', step: 'Step 2', dueOn: null, sentAt: '2029-12-24T15:00:00Z' };
    port.rpc.mockResolvedValueOnce(ok([offer])).mockResolvedValueOnce({ data: null, error: { code: 'offline' } }).mockResolvedValue(ok([]));
    const onAccepted = vi.fn<() => void>();
    await open(h(CaseHandoffOffersCard, { onAccepted }));
    await tap(words.accept);
    expect(text()).toContain(words.errors.save);
    expect(onAccepted).not.toHaveBeenCalled();
    await tap(words.refresh);
    expect(onAccepted).toHaveBeenCalledOnce();
    expect(text()).toBe('');
  });

  it('says the committee member’s own load beside the campaign’s average', async () => {
    port.rpc.mockResolvedValue(ok({ open: 9, overdue: 2, average: 4 }));
    await open(h(StewardOwnLoad));
    expect(port.rpc).toHaveBeenCalledWith('get_my_caseload_balance');
    expect(text()).toBe([fill(words.ownLoad, { count: 9 }), fill(words.loadOverdue, { count: 2 }), fill(words.loadAverage, { average: 4 }), words.loadHigh].join(' '));
  });

  it('shows nothing before the database has it, and says so when a read fails', async () => {
    for (const code of ['PGRST202', '42883', '42501']) {
      port.rpc.mockResolvedValue({ data: null, error: { code } });
      await open(h('div', null, h(CaseHandoffCard, { caseID: 'case-1' }), h(CaseHandoffOffersCard, { onAccepted: () => {} }), h(StewardOwnLoad)));
      expect(text(), code).toBe('');
      await screen!.unmount();
    }
    port.rpc.mockResolvedValueOnce({ data: null, error: { code: '57014' } }).mockResolvedValue(ok(desk));
    await open(h(CaseHandoffCard, { caseID: 'case-1' }));
    expect(text()).toContain(words.errors.load);
    await tap(words.retry);
    expect(text()).not.toContain(words.errors.load);
    expect(exposedNames(screen!.container)).toContain(words.open);
  });
});
