// @vitest-environment jsdom
// BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: the phone's own reads, the sentence in the filing sheet and the
// lines on the Admin's Home. Fictional people only.
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { caseReadersCatalogue } from '../../../../src/lib/i18n/caseReaders.js';
import { caseReadersCopy, caseReadersText } from '../lib/caseReadersCopy';
import { render, type Rendered } from '../testing/reactNativeStandIn';

const port = vi.hoisted(() => ({ app: {} as Record<string, unknown>, rpc: vi.fn<(name: string, args?: unknown) => Promise<{ data: unknown; error: unknown }>>() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ useIsFocused: () => port.app.focused !== false, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => ({ rpc: port.rpc }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));

const { CaseReaderFilingNotice } = await import('./CaseReaderNotice');
const { ChapterCaseReadersCard } = await import('./home/ChapterCaseReadersCard');

const app = (over: Record<string, unknown> = {}) => ({
  mode: 'authenticated', session: { user: { id: 'u1' } }, sessionRestricted: false, chosenStaffRole: null, authorizedRoles: ['admin'],
  memberLanguage: 'en', dashboard: { member: { id: 'u1', language: 'en' } }, ...over,
});
let screen: Rendered | null = null;
const flush = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
const show = async (node: Parameters<typeof render>[0]) => { screen = await render(node); await flush(); return screen.container.textContent; };
beforeEach(() => { port.app = app(); port.rpc.mockReset(); });
afterEach(async () => { await screen?.unmount(); screen = null; });
const answers = (data: unknown, error: unknown = null) => port.rpc.mockResolvedValue({ data, error });
const gap = (id: string, reason = 'none') => ({ chapterId: id, chapterName: `Local ${id}`, reason, stewardReading: false });

it("says the website's words, in both languages", () => {
  expect(caseReadersCatalogue.en).toMatchObject(caseReadersCopy.en);
  const web: Record<string, string> = caseReadersCatalogue.es;
  const same = (text: string | undefined) => text;
  for (const [key, line] of Object.entries(caseReadersCopy.es)) expect(same(line), key).toBe(same(web[key]));
});

describe('while filing', () => {
  const say = caseReadersText('en');
  it.each([null, 'case-1'])('rechecks a retained review or receipt on focus and campaign changes (%s)', async (caseId) => {
    const notice = () => h(CaseReaderFilingNotice, { caseId });
    const first = app();
    port.app = first;
    answers({ canOpen: true });
    expect(await show(notice())).toBe('');
    port.app = app({ dashboard: { ...first.dashboard, conversations: [{ id: 'new' }] } });
    await screen!.rerender(notice());
    await flush();
    expect(port.rpc).toHaveBeenCalledTimes(1);
    port.app.focused = false;
    await screen!.rerender(notice());
    answers({ canOpen: false, stewardMessages: true });
    port.app.focused = true;
    await screen!.rerender(notice());
    await flush();
    expect(screen!.container.textContent).toContain('Nobody in your campaign');
    answers({ canOpen: true });
    port.app = app({ dashboard: { member: { id: 'u1', chapterID: 'next' } } });
    await screen!.rerender(notice());
    await flush();
    expect(screen!.container.textContent).toBe('');
    expect(port.rpc).toHaveBeenCalledTimes(3);
  });
  it('says nothing when somebody can open it, and the true sentence when nobody can or it could not be checked', async () => {
    answers({ canOpen: true, stewardMessages: false });
    expect(await show(h(CaseReaderFilingNotice))).toBe('');
    expect(port.rpc).toHaveBeenCalledExactlyOnceWith('get_my_case_reader_status', { p_case_id: null });
    await screen?.unmount();
    answers({ canOpen: false, stewardMessages: true });
    expect(await show(h(CaseReaderFilingNotice, { caseId: 'case-1' }))).toBe(say('caseReaders.nobody', { contact: 'a committee member in Messages' }));
    await screen?.unmount();
    answers(null, { code: '42501' });
    expect(await show(h(CaseReaderFilingNotice))).toBe(say('caseReaders.unknown'));
  });

  it('asks nothing in practice and in the sample union', async () => {
    expect(await show(h(CaseReaderFilingNotice, { practice: true }))).toBe('');
    await screen?.unmount();
    port.app = app({ sampleHat: 'member' });
    expect(await show(h(CaseReaderFilingNotice))).toBe('');
    expect(port.rpc).not.toHaveBeenCalled();
  });
});

describe("the Admin's Home", () => {
  it('ignores a new conversation but clears the warning after a dashboard refresh', async () => {
    const first = app();
    port.app = first;
    answers([gap('1')]);
    expect(await show(h(ChapterCaseReadersCard))).toContain('Local 1');
    answers([]);
    port.app = app({ dashboard: { ...first.dashboard, conversations: [{ id: 'new' }] } });
    await screen!.rerender(h(ChapterCaseReadersCard));
    await flush();
    expect(port.rpc).toHaveBeenCalledTimes(1);
    expect(screen!.container.textContent).toContain('Local 1');
    port.app = app();
    await screen!.rerender(h(ChapterCaseReadersCard));
    await flush();
    expect(port.rpc).toHaveBeenCalledTimes(2);
    expect(screen!.container.textContent).toBe('');
  });

  it('names the campaigns and where to change it, in both languages', async () => {
    answers([gap('1'), gap('2', 'part'), gap('3', 'single')]);
    expect(await show(h(ChapterCaseReadersCard))).toBe("Needs your attentionNobody is set up to open issues in Local 1. Name a campaign lead, or let committee members read issues."
      + 'Some workers of Local 2 have nobody who can open their issues. Name a campaign lead for the whole campaign, or for the units without one.Change it on the website, under campaign access.');
    await screen?.unmount();
    port.app = app({ memberLanguage: 'es', dashboard: { member: { id: 'u1', language: 'es' } } });
    answers(['1', '2', '3', '4', '5'].map((id) => gap(id)));
    const words = await show(h(ChapterCaseReadersCard));
    expect(words).toContain('Requiere tu atención');
    expect(words).toContain('Y 2 campañas más.');
    expect(words).not.toContain('Local 4');
  });

  it('is gone without a gap, says when it could not check, and asks nothing for another role', async () => {
    answers([gap('3', 'single')]);
    expect(await show(h(ChapterCaseReadersCard))).toBe('');
    await screen?.unmount();
    answers(null, { code: 'PGRST202' });
    expect(await show(h(ChapterCaseReadersCard))).toContain("We couldn't check who can open workers' issues.");
    await screen?.unmount();
    port.rpc.mockClear();
    port.app = app({ authorizedRoles: ['steward'] });
    expect(await show(h(ChapterCaseReadersCard))).toBe('');
    expect(port.rpc).not.toHaveBeenCalled();
  });
});
