// @vitest-environment jsdom
// #15633: the member's filing deadlines card on a case. Use default clears the
// saved work state, and a refused schedule says why.
import { act, createElement as h, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { caseworkDeadlinesCatalogue } from '../../../../src/lib/i18n/caseworkDeadlines.js';
import { exposedNames, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';

type Answer = { data: unknown; error: unknown };
const port = vi.hoisted(() => ({ rpc: vi.fn<(name: string, args: Record<string, unknown>) => Promise<Answer>>() }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('./ui', () => import('../testing/uiStandIn'));
vi.mock('./BottomSheet', () => import('../testing/bottomSheetStandIn'));
vi.mock('./SourceLine', () => ({ SourceLine: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({ statusDue: '#8a5a00', card: '#ffffff' }) }));
vi.mock('../services/memberSwitches', () => ({ useMemberOrganizationSwitchRead: () => true }));
// The list is read with the shared client; the reminders are saved with the client of the person who pressed.
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => ({ rpc: (name: string, args: Parameters<typeof port.rpc>[1]) => { if (name === 'casework_sync_case_filing_deadlines') throw new Error('a save with the shared client'); return port.rpc(name, args); } }),
}));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => ({ client: async () => ({ rpc: port.rpc }) }) }));
import { WageClaimDeadlinesCard } from './WageClaimDeadlinesCard';

const federal = { jurisdiction: 'US', ruleKind: 'wage_agency', periodValue: 2, periodUnit: 'year', deadline: '2028-12-01', agencyName: 'WHD', statute: '29 U.S.C. § 255(a)',
  verificationStatus: 'verified', provenance: { capture: { method: 'http-get' }, review: { status: 'reviewed' } } };
let saved: string | null = 'NJ';
let organization: string | null = null;
const session = { user: { id: 'member-a' } } as Session;
let screen: Rendered | null = null;
const names = () => exposedNames(screen!.container);
const named = (label: string) => [...screen!.container.querySelectorAll<HTMLElement>('[aria-label]')].find((node) => node.getAttribute('aria-label') === label)!;
const text = () => screen!.container.textContent ?? '';
const calls = (name: string) => port.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args.p_state);
async function open(language: 'en' | 'es' = 'en') {
  screen = await render(h(WageClaimDeadlinesCard, { caseID: 'case-1', caseType: 'Pay', session, language }));
  await act(async () => { await vi.dynamicImportSettled(); });
}

beforeEach(() => {
  saved = 'NJ';
  organization = null;
  port.rpc.mockReset().mockImplementation(async (name, args) => {
    if (name === 'casework_sync_case_filing_deadlines') {
      if (args.p_state === '') saved = null;
      return { data: { caseId: 'case-1', created: 1, state: saved, federalOnly: saved === null }, error: null };
    }
    const picked = args.p_state === '' ? null : args.p_state ?? saved;
    const state = picked ?? organization;
    return { data: { enabled: true, applicable: true, caseId: 'case-1', incidentOn: '2026-12-01', timeZone: 'America/New_York', country: 'US',
      state, stateSource: args.p_state ? 'selected' : picked ? 'case_selected' : state ? 'organization_jurisdiction' : null, savedFilingState: saved, windows: [federal] }, error: null };
  });
});
afterEach(async () => { await screen?.unmount(); screen = null; setPlatform('ios'); });

describe.each<'ios' | 'android'>(['ios', 'android'])('filing deadlines card on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('previews Use default, says what it clears, and clears the saved state on schedule in %s', async (language) => {
    setPlatform(platform);
    const web = caseworkDeadlinesCatalogue[language];
    const hint = web['caseworkDeadlines.filingWindows.clearSavedHint'].replace('{state}', 'New Jersey').replace('en este caso', 'en este asunto');
    await open(language);
    expect(calls('get_case_filing_windows')).toEqual([null]);
    expect(text()).toContain('New Jersey');
    expect(text()).not.toContain(hint);
    await press(named(language === 'es' ? 'Cambiar el estado donde trabajas (New Jersey)' : 'Change work state (New Jersey)'));
    await press(named(web['caseworkDeadlines.filingWindows.stateNone']));
    expect(calls('get_case_filing_windows')).toEqual([null, '']);
    expect(text()).toContain(hint);
    expect(calls('casework_sync_case_filing_deadlines')).toEqual([]);
    await press(named(language === 'es' ? 'Programar solo recordatorios federales' : 'Schedule federal deadline reminders only'));
    expect(calls('casework_sync_case_filing_deadlines')).toEqual(['']);
    expect(saved).toBeNull();
    expect(text()).not.toContain(hint);
    expect(names()).toContain(language === 'es' ? 'Elegir el estado donde trabajas' : 'Choose work state');
  });

  it.each<'en' | 'es'>(['en', 'es'])('says the reminders stay when the organization has the saved state, in %s', async (language) => {
    setPlatform(platform);
    organization = 'NJ';
    const web = caseworkDeadlinesCatalogue[language];
    await open(language);
    await press(named(language === 'es' ? 'Cambiar el estado donde trabajas (New Jersey)' : 'Change work state (New Jersey)'));
    await press(named(web['caseworkDeadlines.filingWindows.stateNone']));
    expect(text()).toContain(web['caseworkDeadlines.filingWindows.clearSavedSameHint'].replace('{state}', 'New Jersey').replace('en este caso', 'en este asunto'));
    expect(text()).not.toContain(web['caseworkDeadlines.filingWindows.clearSavedHint'].replace('{state}', 'New Jersey').replace('en este caso', 'en este asunto'));
  });

  it('schedules nothing until the windows for the picked state are on screen', async () => {
    setPlatform(platform);
    await open();
    const answer = port.rpc.getMockImplementation()!;
    let release = () => {};
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    port.rpc.mockImplementationOnce(async (name, args) => { await waiting; return answer(name, args); });
    await press(named('Change work state (New Jersey)'));
    await press(named(caseworkDeadlinesCatalogue.en['caseworkDeadlines.filingWindows.stateNone']));
    await press(named('Schedule federal and New Jersey reminders'));
    expect(calls('casework_sync_case_filing_deadlines')).toEqual([]);
    await act(async () => { release(); await waiting; });
    await press(named('Schedule federal deadline reminders only'));
    expect(calls('casework_sync_case_filing_deadlines')).toEqual(['']);
  });

  it.each<[string, keyof typeof caseworkDeadlinesCatalogue.en]>([
    ['55000', 'caseworkDeadlines.filingWindows.remindersOff'],
    ['P0002', 'caseworkDeadlines.filingWindows.remindersCaseGone'],
    ['XX000', 'caseworkDeadlines.filingWindows.remindersFailed'],
  ])('says why a schedule refused with %s changed nothing', async (code, key) => {
    setPlatform(platform);
    await open();
    port.rpc.mockResolvedValueOnce({ data: null, error: { code, message: 'internal text' } });
    await press(named('Schedule federal and New Jersey reminders'));
    expect(text()).toContain(caseworkDeadlinesCatalogue.en[key]);
    expect(text()).not.toContain('internal text');
    expect(calls('casework_sync_case_filing_deadlines')).toEqual([null]);
  });
});
