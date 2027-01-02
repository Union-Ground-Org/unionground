// @vitest-environment jsdom
import { act, createElement, useEffect, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { aloud } from '../testing/uiStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import { clearHeldDrafts, syncedApp } from '../testing/retainedDraftHarness';
import { WriterSessionChanged } from '../../../../src/lib/sessionBoundWriter.js';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import { AdvisorChapterScreen, AdvisorLocal, AdvisorRoles } from './AdvisorLocal';
import { emptyRoleDraft, roleSurface, submitRole } from './advisorAccess';
import { retainedDraftKey, writeRetainedDraft } from '../lib/resumeDraftHolder';

type Reply = { data: unknown; error: unknown; status?: number };
const port = vi.hoisted(() => ({
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Reply | Promise<Reply>>(),
  focus: new Set<() => void>(), hidden: false, failBeforeSend: false, push: vi.fn(), back: vi.fn(), replace: vi.fn(), canGoBack: true,
  workloadConfig: null as unknown, holdWorkloadConfig: null as Promise<unknown> | null,
  user: 'self', org: 'local', hat: 'advisor', chapter: 'north', verified: true, language: 'en' as 'en' | 'es',
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({ BottomSheet: ({ open, children }: { open: boolean; children: ReactNode }) => open ? children : null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: port.push, back: port.back, replace: port.replace, canGoBack: () => port.canGoBack }),
  useFocusEffect: (effect: () => void) => useEffect(() => { port.focus.add(effect); if (!port.hidden) effect(); return () => { port.focus.delete(effect); }; }, [effect]) }));
vi.mock('../services/unitSettings', () => ({
  loadNativeOrganizationWorkload: async () => {
    if (port.holdWorkloadConfig) return port.holdWorkloadConfig;
    if (!port.workloadConfig) throw new Error('unavailable');
    return port.workloadConfig;
  },
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn(), success: vi.fn() } }));
vi.mock('../state/AppProvider', () => ({ useApp: () => syncedApp({
  mode: 'authenticated', memberLanguage: port.language, session: { access_token: 'fixture', user: { id: port.user } },
  organizationID: port.org, authorizedRoles: [port.hat], chosenStaffRole: port.hat,
  organizationRoles: [port.hat], chapterRoles: [], chapterMemberships: [{ chapterID: port.chapter, selected: true }],
  resumeDraftReads: { dashboard: port.verified, memberships: port.verified, staff: port.verified },
}) }));
vi.mock('../services/privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://sample.unionground.example' }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: () => stubSessionWriter(() => {
  if (port.failBeforeSend) {
    port.failBeforeSend = false;
    throw new WriterSessionChanged();
  }
  return { rpc: port.rpc };
}, port.user) }));

let view: Rendered;
// The page names the person; a sentence handed to VoiceOver cannot be taken back, so it does not.
const heard = (role: Parameters<ReturnType<typeof nativeUiText>>[0], line: 'Gave {role} to {name}.' | 'Removed {role} from {name}.', name: string, t: ReturnType<typeof nativeUiText>) => {
  expect(aloud).toContain(t(line, { role: t(role), name: t('this person') }));
  expect(aloud.filter((words) => words.includes(name))).toEqual([]);
};
beforeEach(() => {
  aloud.length = 0;
  clearHeldDrafts();
  Object.assign(port, { hidden: false, failBeforeSend: false, canGoBack: true, workloadConfig: null, holdWorkloadConfig: null, user: 'self', org: 'local', hat: 'advisor', chapter: 'north', verified: true });
  port.push.mockReset();
  port.back.mockReset();
  port.replace.mockReset();
});
afterEach(async () => { vi.useRealTimers(); await view?.unmount(); port.rpc.mockReset(); });
const tap = async (label: string) => press(getExposed(view.container, label));

const chapter = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, hidden: false, memberCount: 40, hasOverdueCases: false, noSteward: false,
  score: 71, measuredOn: '2026-11-01', latestVote: null, ...extra,
});
const smallChapter = { hidden: true, memberCount: null, hasOverdueCases: null, score: null, measuredOn: null, latestVote: null };

it.each<'en' | 'es'>(['en', 'es'])('loads Your organization automatically with overdue issues, missing committee members, turnout and campaign links (%s)', async language => {
  port.language = language;
  port.push.mockReset();
  const t = nativeUiText(language);
  port.rpc.mockReturnValue({
    data: {
      organizationId: 'local', floor: 25, chapters: [
        chapter('a', 'Alder'),
        chapter('b', 'Birch', smallChapter),
        chapter('c', 'Cedar', { hasOverdueCases: true, latestVote: { votes: 213, quorumTarget: 300, closedOn: '2026-11-03', wholeUnion: false } }),
        chapter('d', 'Dogwood', { noSteward: true, score: null }),
      ],
    },
    error: null,
  });
  view = await render(createElement(AdvisorLocal, { organization: 'local' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain('Cedar'));
  expect(port.rpc).toHaveBeenCalledWith('get_advisor_local_overview', { p_chapter_id: null });
  const content = view.container.textContent ?? '';
  // Attention-first: Cedar (overdue) and Dogwood (no Steward) come before Alder and Birch.
  expect(content.indexOf('Cedar')).toBeLessThan(content.indexOf('Alder'));
  expect(content.indexOf('Dogwood')).toBeLessThan(content.indexOf('Alder'));
  expect(content).toContain(t('Has overdue issues'));
  expect(content).toContain(t('No committee member'));
  expect(content).toContain(t('No overdue issues'));
  expect(content).toContain(t('Too few workers: figures hidden'));
  expect(content).toContain(t('Latest vote: {turnout}', { turnout: t('{percent}% of quorum', { percent: 71 }) }));
  // Tapping a chapter opens its own page without switching chapters.
  const cedarButton = view.container.querySelector('[role="button"][aria-label*="Cedar"]');
  expect(cedarButton).toBeTruthy();
  await press(cedarButton!);
  expect(port.push).toHaveBeenCalledWith('/feature/advisor?source=chapter&chapter=c');
  await tap(t('Open Analytics'));
  expect(port.push).toHaveBeenCalledWith('/feature/analytics');
});

it.each<'en' | 'es'>(['en', 'es'])('says Your organization could not be checked on error and retries cleanly (%s)', async language => {
  port.language = language;
  const t = nativeUiText(language);
  port.rpc
    .mockReturnValueOnce({ data: null, error: { code: '42501', message: 'refused' } })
    .mockReturnValueOnce({ data: { organizationId: 'local', floor: 25, chapters: [chapter('a', 'Alder', { hasOverdueCases: 9 })] }, error: null });
  view = await render(createElement(AdvisorLocal, { organization: 'local' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain(t("We couldn't load your organization, so we couldn't check for overdue issues.")));
  expect(view.container.textContent).not.toContain(t('No overdue issues'));
  await tap(t('Try again'));
  await vi.waitFor(() => expect(view.container.textContent).toContain('Alder'));
  // Non-boolean overdue answer is never rendered as a number or "No overdue cases".
  expect(view.container.textContent).toContain(t("Couldn't check for overdue issues"));
  expect(view.container.textContent).not.toContain(t('No overdue issues'));
});

it.each<'en' | 'es'>(['en', 'es'])('opens a campaign page with overdue status, vote turnout, workload and campaign links (%s)', async language => {
  port.language = language;
  port.push.mockReset();
  const t = nativeUiText(language);
  port.rpc.mockImplementation((name) => {
    if (name === 'get_advisor_local_overview') {
      return {
        data: {
          organizationId: 'local', floor: 25,
          chapters: [chapter('c', 'Cedar', {
            hasOverdueCases: true,
            latestVote: { votes: 213, quorumTarget: 300, closedOn: '2026-11-03', wholeUnion: true },
          })],
          workload: { enoughData: false, reason: 'anonymity_floor', minSubmitters: 25 },
        },
        error: null,
      };
    }
    throw new Error(name);
  });
  view = await render(createElement(AdvisorChapterScreen, { chapterId: 'c', ownChapterName: 'Alder' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain('Cedar'));
  expect(port.rpc).toHaveBeenCalledWith('get_advisor_local_overview', { p_chapter_id: 'c' });
  const content = view.container.textContent ?? '';
  expect(content).toContain(t('This page covers one campaign. You do not join it, and your own campaign stays {chapter}.', { chapter: 'Alder' }));
  expect(content).toContain(t('This campaign has overdue issues.'));
  expect(content).toContain(t('Their committee members and the campaign lead follow them up in Issue work.'));
  expect(content).toContain(t('A vote of the whole organization, not of this campaign alone'));
  expect(content).toContain(t('{votes} of {target} votes needed for quorum', { votes: 213, target: 300 }));
  await tap(t('Roles in this campaign'));
  expect(port.push).toHaveBeenCalledWith(expect.stringMatching(/^\/feature\/advisor\?source=roles&chapter=c&visit=\d+$/u));
  await tap(t('Invite people to this campaign'));
  expect(port.push).toHaveBeenCalledWith(expect.stringMatching(/^\/feature\/advisor\?source=invite&chapter=c&visit=\d+$/u));
  await tap(t('Back to your organization'));
  expect(port.back).toHaveBeenCalledTimes(1);
  port.canGoBack = false;
  await tap(t('Back to your organization'));
  expect(port.replace).toHaveBeenCalledWith('/feature/advisor');
});

it.each<'en' | 'es'>(['en', 'es'])('names an adjusted workload period instead of saying too few logged (#16328, %s)', async language => {
  port.language = language;
  const t = nativeUiText(language);
  port.rpc.mockImplementation((name) => {
    if (name === 'get_advisor_local_overview') return { data: { organizationId: 'local', floor: 25, chapters: [chapter('c', 'Cedar')], workload: {
      enoughData: false, reason: 'adjusted_period', minSubmitters: 25,
      adjusted: { comparable: false, submittersBand: '25-49', timeZone: 'America/Chicago', startsAt: '2026-10-01T04:00:00Z', endsAt: '2027-01-01T06:00:00Z' },
    } }, error: null };
    throw new Error(name);
  });
  view = await render(createElement(AdvisorChapterScreen, { chapterId: 'c', ownChapterName: 'Alder' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain(language === 'es' ? 'Período ajustado:' : 'Adjusted period:'));
  expect(view.container.textContent).toContain('25-49');
  expect(view.container.textContent).not.toContain(t('Not enough submissions yet — stats unlock once at least {min} workers have logged.', { min: 25 }));
});

it.each<'en' | 'es'>(['en', 'es'])('reads Your local and the chapter page again on return from Roles (#16328, %s)', async language => {
  port.language = language;
  const t = nativeUiText(language);
  let noSteward = true;
  let fails = false;
  port.rpc.mockImplementation((name) => {
    if (name === 'get_advisor_local_overview') return fails ? { data: null, error: { code: '', message: 'offline' } }
      : { data: { organizationId: 'local', floor: 25, workload: null, chapters: [chapter('d', 'Dogwood', { noSteward })] }, error: null };
    throw new Error(name);
  });
  const back = () => act(async () => { for (const effect of port.focus) effect(); });
  const pages: [ReactElement, string, string][] = [
    [createElement(AdvisorLocal, { organization: 'local' }), t('No committee member'), t('No overdue issues')],
    [createElement(AdvisorChapterScreen, { chapterId: 'd', ownChapterName: 'Alder' }), t('No committee members assigned'), t('Committee members in place')],
  ];
  for (const [element, before, after] of pages) {
    noSteward = true;
    view = await render(element);
    await vi.waitFor(() => expect(view.container.textContent).toContain(before));
    const reads = () => port.rpc.mock.calls.filter(([name]) => name === 'get_advisor_local_overview').length;
    const first = reads();
    noSteward = false;
    await back();
    await vi.waitFor(() => expect(view.container.textContent).toContain(after));
    expect(view.container.textContent).not.toContain(before);
    expect(reads()).toBe(first + 1);
    // A read on return that fails keeps no old answer on the page.
    fails = true;
    await back();
    await vi.waitFor(() => expect(view.container.textContent).not.toContain(after));
    expect(getExposed(view.container, t('Try again'))).toBeTruthy();
    fails = false;
    await view.unmount();

    // The app came back from the background with Roles on top: this page is
    // mounted out of view, a Steward is added, and Back shows it.
    noSteward = true;
    port.hidden = true;
    view = await render(element);
    await vi.waitFor(() => expect(view.container.textContent).toContain(before));
    noSteward = false;
    await back();
    await vi.waitFor(() => expect(view.container.textContent).toContain(after));
    port.hidden = false;
    await view.unmount();
  }
});

it('reads the campaign page again when a role change is answered after Roles was left (#16328)', async () => {
  port.language = 'en';
  const t = nativeUiText('en');
  let noSteward = true;
  let answerWrite: ((reply: Reply) => void) | null = null;
  port.rpc.mockImplementation((name) => {
    if (name === 'get_advisor_local_overview') return { data: { organizationId: 'local', floor: 25, workload: null, chapters: [chapter('d', 'Dogwood', { noSteward })] }, error: null };
    if (name === 'set_member_access_role') return new Promise<Reply>((resolve) => { answerWrite = resolve; });
    throw new Error(name);
  });
  view = await render(createElement(AdvisorChapterScreen, { chapterId: 'd', ownChapterName: 'Alder' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain(t('No committee members assigned')));
  const key = retainedDraftKey(syncedApp({
    mode: 'authenticated', memberLanguage: 'en', session: { access_token: 'fixture', user: { id: port.user } },
    organizationID: port.org, authorizedRoles: [port.hat], chosenStaffRole: port.hat,
    organizationRoles: [port.hat], chapterRoles: [], chapterMemberships: [{ chapterID: port.chapter, selected: true }],
    resumeDraftReads: { dashboard: true, memberships: true, staff: true },
  }), roleSurface, 'answered-late', 'organization');
  const draft = writeRetainedDraft(key, { ...emptyRoleDraft, chapter: 'd', person: 'p', role: 'steward', unit: 'u' });
  const sent = submitRole(stubSessionWriter(() => ({ rpc: port.rpc }), port.user), draft!);
  await vi.waitFor(() => expect(answerWrite).toBeTruthy());
  noSteward = false;
  await act(async () => { answerWrite!({ data: { updated: true }, error: null }); await sent; });
  await vi.waitFor(() => expect(view.container.textContent).toContain(t('Committee members in place')));
  clearHeldDrafts();
});

it.each<'en' | 'es'>(['en', 'es'])('says a passed quorum was reached, as the website does (#16328, %s)', async language => {
  port.language = language;
  const t = nativeUiText(language);
  port.rpc.mockImplementation((name) => {
    if (name === 'get_advisor_local_overview') {
      return { data: { organizationId: 'local', floor: 25, workload: null, chapters: [chapter('c', 'Cedar', {
        latestVote: { votes: 330, quorumTarget: 300, closedOn: '2026-11-03', wholeUnion: false },
      })] }, error: null };
    }
    throw new Error(name);
  });
  view = await render(createElement(AdvisorChapterScreen, { chapterId: 'c', ownChapterName: 'Alder' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain(t('Quorum reached: {votes} votes, {target} needed', { votes: 330, target: 300 })));
  expect(view.container.textContent).toContain(t('{percent}% of quorum', { percent: 110 }));
  expect(view.container.textContent).not.toContain(t('{votes} of {target} votes needed for quorum', { votes: 330, target: 300 }));
});

it('renders the campaign page without waiting for optional workload configuration (#16328)', async () => {
  port.language = 'en';
  const t = nativeUiText('en');
  port.holdWorkloadConfig = new Promise<never>(() => {});
  port.rpc.mockImplementation((name) => {
    if (name === 'get_advisor_local_overview') {
      return { data: { organizationId: 'local', floor: 25, chapters: [chapter('c', 'Cedar', { hasOverdueCases: true })], workload: null }, error: null };
    }
    throw new Error(name);
  });
  view = await render(createElement(AdvisorChapterScreen, { chapterId: 'c', ownChapterName: 'Alder' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain(t('This campaign has overdue issues.')));
});

it('applies configured workload categories and shows the quarterly survey gate message on the campaign page (#16328)', async () => {
  port.language = 'en';
  const t = nativeUiText('en');
  port.workloadConfig = {
    organizationId: 'local',
    version: 2,
    definition: {
      title: 'Workload',
      period: 'quarter',
      statuses: [],
      fields: [
        { key: 'todos', label: 'Daily follow-ups', type: 'number', kind: 'category', required: false, visible: true, retired: false, unit: '', summary: 'average', options: [] },
        { key: 'priority', label: 'workload.cat.priority', type: 'number', kind: 'category', required: false, visible: false, retired: false, unit: '', summary: 'average', options: [] },
        { key: 'pending', label: 'workload.cat.pending', type: 'number', kind: 'category', required: false, visible: true, retired: false, unit: '', summary: 'average', options: [] },
      ],
    },
  };
  port.rpc.mockImplementation((name) => {
    if (name === 'get_advisor_local_overview') {
      return {
        data: {
          organizationId: 'local', floor: 25,
          chapters: [chapter('c', 'Cedar')],
          workload: {
            enoughData: true, period: '2026-Q3', submittersBand: '25–49',
            categories: [
              { key: 'priority', avg: 18 },
              { key: 'pending', avg: 11 },
              { key: 'todos', avg: 7 },
            ],
            tiles: { pctFullTime: 82 },
          },
        },
        error: null,
      };
    }
    throw new Error(name);
  });
  view = await render(createElement(AdvisorChapterScreen, { chapterId: 'c', ownChapterName: 'Alder' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain('Daily follow-ups: 7'));
  const content = view.container.textContent ?? '';
  expect(content).toContain('Pending: 11');
  expect(content.indexOf('Daily follow-ups: 7')).toBeLessThan(content.indexOf('Pending: 11'));
  expect(content).not.toContain('Priority');
  await view.unmount();

  // Quarterly survey gate shows the survey prompt instead of the not-enough-submissions fallback.
  port.workloadConfig = null;
  port.rpc.mockImplementation((name) => {
    if (name === 'get_advisor_local_overview') {
      return {
        data: {
          organizationId: 'local', floor: 25,
          chapters: [chapter('c', 'Cedar')],
          workload: { enoughData: false, reason: 'quarterly_survey_gate', locked: true, minSubmitters: 25 },
        },
        error: null,
      };
    }
    throw new Error(name);
  });
  view = await render(createElement(AdvisorChapterScreen, { chapterId: 'c', ownChapterName: 'Alder' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain(t('Complete the quarterly survey to see collective workload figures.')));
  expect(view.container.textContent).not.toContain(t('Not enough submissions yet — stats unlock once at least {min} workers have logged.', { min: 25 }));
});

it('hides figures, overdue issues and settlements for a small campaign on its page (#16328)', async () => {
  port.language = 'en';
  const t = nativeUiText('en');
  port.rpc.mockReturnValue({
    data: {
      organizationId: 'local', floor: 25,
      chapters: [chapter('b', 'Birch', { ...smallChapter, hasOverdueCases: true, noSteward: true })],
      workload: { enoughData: false, reason: 'anonymity_floor', minSubmitters: 25 },
    },
    error: null,
  });
  view = await render(createElement(AdvisorChapterScreen, { chapterId: 'b', ownChapterName: 'Alder' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain('Birch'));
  expect(view.container.textContent).toContain(t('This campaign has too few workers to show its workers, health score, turnout and overdue issues without identifying people.'));
  expect(view.container.textContent).toContain(t('No committee members assigned'));
  expect(view.container.textContent).not.toContain(t('This campaign has overdue issues.'));
  expect(view.container.textContent).not.toContain(t('No overdue issues'));
  expect(port.rpc).not.toHaveBeenCalledWith('get_case_settlement_summary', expect.anything());
});

it.each<'en' | 'es'>(['en', 'es'])('retains a refused committee member choice, grants with one unit and removes only the campaign role (%s)', async language => {
  port.language = language;
  const t = nativeUiText(language);
  const chapterId = 'north';
  let granted = false;
  let refused = true;
  const writes: Record<string, unknown>[] = [];
  port.rpc.mockImplementation((name, args) => {
    if (name === 'get_member_invitations') return { data: { chapters: [
      { id: chapterId, name: 'North', grantsAccess: true },
      { id: 'south', name: 'Other campaign', grantsAccess: true },
    ], items: [] }, error: null };
    if (name === 'list_chapter_units') return { data: [{ chapterId, id: 'unit', name: 'Night' }], error: null };
    if (name === 'get_chapter_access_workspace') return { data: {
      chapterId, memberPage: 0, grantableRoles: ['admin', 'advisor', 'steward', 'vp', 'coordinator'],
      members: [{ id: 'self', name: 'Myself' }, { id: 'person', name: 'Robin' }],
      grants: granted ? [{ userId: 'person', role: 'steward', unitId: 'unit', scopeName: 'Night' }] : [],
    }, error: null };
    if (name !== 'set_member_access_role') throw new Error(name);
    writes.push(args);
    if (refused) return { data: null, status: 403, error: { code: '42501', message: 'own chapter required', details: null, hint: null } };
    granted = args.p_enabled === true;
    return { data: { updated: true }, error: null };
  });
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: false, chapterId } }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Worker'))).toBeTruthy());
  await type(getExposed(view.container, t('Worker name')), 'Rob');
  await tap(t('Find workers'));
  expect(port.rpc).toHaveBeenCalledWith('get_chapter_access_workspace', expect.objectContaining({ p_query: 'Rob' }));
  // The search answers on the page itself, with nothing more to open.
  expect(view.container.textContent).toContain(t('Workers whose name matches “{query}”', { query: 'Rob' }));
  expect(() => getExposed(view.container, t('Worker'))).toThrow();
  expect(view.container.textContent).not.toMatch(/Other chapter|Myself/);
  await tap('Robin');
  await tap(t('Role'));
  expect(() => getExposed(view.container, t('Admin'))).toThrow();
  await tap(t('Committee'));
  await tap(t('Unit'));
  await tap('Night');
  await tap(t('Give role'));
  expect(view.container.textContent).toContain(t('That campaign is outside the campaigns you manage.'));
  expect(view.container.textContent).toContain('Night');
  refused = false;
  await tap(t('Give role'));
  expect(writes[1]).toEqual({ p_user: 'person', p_chapter: 'north', p_role: 'steward', p_unit: 'unit', p_committee: null, p_enabled: true });
  await tap(t('Role'));
  await tap(t('Committee'));
  await tap(t('Remove role'));
  expect(writes[2]).toMatchObject({ p_enabled: false, p_unit: null });
});

const systems: Array<'ios' | 'android'> = ['ios', 'android'];
const languages: Array<'en' | 'es'> = ['en', 'es'];
const phones = systems.flatMap(os => languages.map(language => ({ os, language })));
async function desk({ os, language }: typeof phones[number], removing = false, startPage = 0) {
  setPlatform(os);
  port.language = language;
  const t = nativeUiText(language);
  const chapterId = 'south';
  const data = {
    chapterId, memberPage: 0, grantableRoles: ['advisor', 'steward'],
    members: [{ id: 'person', name: 'Robin' }],
    grants: removing ? [{ userId: 'person', role: 'steward', unitId: 'unit', scopeName: 'Night' }] : [],
  };
  const fixture = {
    chapters: [{ id: 'north', name: 'North', grantsAccess: true }, { id: chapterId, name: 'South', grantsAccess: true }],
    units: [{ chapterId, id: 'unit', name: 'Night' }], refused: false, page: startPage, refusedPage: -1,
  };
  let complete!: (result: Reply) => void;
  const write = new Promise<Reply>(resolve => { complete = resolve; });
  const writes = vi.fn(() => write);
  port.rpc.mockImplementation((name, args) => {
    if (name === 'get_member_invitations') return { data: { chapters: fixture.chapters, items: [] }, error: null };
    if (name === 'list_chapter_units') return { data: fixture.units, error: null };
    if (name === 'get_chapter_access_workspace') return fixture.refused || args.p_member_page === fixture.refusedPage
      ? { data: null, error: { code: '42501' } }
      : { data: {
        ...data, chapterId: args.p_chapter, memberPage: args.p_member_page,
        hasMoreMembers: Number(args.p_member_page) < fixture.page,
        members: args.p_member_page === fixture.page ? data.members : [{ id: 'namesake', name: 'Robin' }],
        grants: args.p_member_page === fixture.page ? data.grants : [],
      }, error: null };
    if (name === 'set_member_access_role') return writes();
    throw new Error(name);
  });
  const screen = () => createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: port.chapter } });
  const field = () => getExposed(view.container, t('Worker name')) as HTMLInputElement;
  const resume = async () => {
    await view.rerender(null);
    port.verified = false;
    await view.rerender(screen());
    expect(view.container.textContent).not.toMatch(/Robin|Night/);
    port.verified = true;
    await view.rerender(screen());
  };
  view = await render(screen());
  await vi.waitFor(() => expect(field()).toBeTruthy());
  await tap(t('Campaign') + ': North');
  await tap('South');
  await type(field(), 'Rob');
  await tap(t('Find workers'));
  for (let page = 0; page < startPage; page++) await tap(t('Next workers'));
  await tap('Robin');
  await tap(t('Role'));
  await tap(t('Committee'));
  if (!removing) {
    await tap(t('Unit'));
    await tap('Night');
  }
  return { t, resume, field, writes, fixture, data, complete, screen };
}

it.each(phones)('restores only verified choices without submitting ($os, $language)', async phone => {
  const { t, field, resume, writes, fixture, data } = await desk(phone);
  await resume();
  expect(field().value).toBe('Rob');
  for (const label of [t('Campaign') + ': South', 'Robin', t('Role') + ': ' + t('Committee'), t('Unit') + ': Night']) {
    expect(getExposed(view.container, label)).toBeTruthy();
  }
  fixture.units = [];
  await resume();
  expect(view.container.textContent).not.toContain('Night');
  expect(() => getExposed(view.container, t('Give role'))).toThrow();
  data.grantableRoles = ['advisor'];
  await resume();
  expect(view.container.textContent).not.toContain(t('Role') + ': ' + t('Committee'));
  data.members = [];
  await resume();
  expect(view.container.textContent).not.toContain('Robin');
  fixture.refused = true;
  await resume();
  expect(() => field()).toThrow();
  fixture.refused = false;
  await resume();
  expect(field().value).toBe('');
  expect(writes).not.toHaveBeenCalled();
});

const scopeKeys: Array<'user' | 'org' | 'chapter' | 'hat'> = ['user', 'org', 'chapter', 'hat'];
for (const key of scopeKeys) {
  it.each(phones)(`drops the draft on a changed ${key} ($os, $language)`, async phone => {
    const { resume, writes } = await desk(phone);
    port[key] = 'different';
    await resume();
    expect(view.container.textContent).not.toMatch(/Robin|Night/);
    expect(view.container.querySelector('input')?.value ?? '').toBe('');
    expect(writes).not.toHaveBeenCalled();
  });
}

for (const removing of [false, true]) {
  it.each(phones)(`finds a moved worker before confirming a ${removing ? 'removal' : 'grant'} ($os, $language)`, async phone => {
    const { t, writes, complete, data, fixture, field } = await desk(phone, removing, removing ? 2 : 0);
    await tap(t(removing ? 'Remove role' : 'Give role'));
    fixture.page = removing ? 0 : 2;
    data.members = [{ id: 'person', name: 'Robin Lee' }];
    await act(async () => complete({ data: { updated: true }, error: null }));
    expect(getExposed(view.container, t('Check again'))).toBeTruthy();
    expect(view.container.textContent).toContain('Robin Lee');
    expect(view.container.textContent).not.toContain(t('Loading'));
    data.grants = removing ? [] : [{ userId: 'person', role: 'steward', unitId: 'unit', scopeName: 'Night' }];
    await tap(t('Check again'));
    expect(view.container.textContent).toContain(t(removing ? 'Removed {role} from {name}.' : 'Gave {role} to {name}.',
      { role: t('Committee'), name: 'Robin Lee' }));
    heard('Committee', removing ? 'Removed {role} from {name}.' : 'Gave {role} to {name}.', 'Robin', t);
    expect(field().value).toBe('Rob');
    expect(Boolean(view.container.textContent?.includes(t('Previous workers')))).toBe(!removing);
    await tap(t('Role'));
    await tap(t('Committee'));
    expect(getExposed(view.container, t(removing ? 'Give role' : 'Remove role'))).toBeTruthy();
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it.each(phones)(`reconciles a late ${removing ? 'removal' : 'grant'} without reissuing it ($os, $language)`, async phone => {
    const { t, writes, complete, data, resume } = await desk(phone, removing);
    vi.useFakeTimers();
    const action = t(removing ? 'Remove role' : 'Give role');
    await tap(action);
    await act(() => vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1));
    const unknown = t('The change could not be confirmed. Check the current roles before trying again.');
    expect(view.container.textContent).toContain(unknown);
    expect(() => getExposed(view.container, action)).toThrow();
    await resume();
    await tap(t('Check again'));
    expect(view.container.textContent).toContain(unknown);
    expect(() => getExposed(view.container, action)).toThrow();
    data.grants = removing ? [] : [{ userId: 'person', role: 'steward', unitId: 'unit', scopeName: 'Night' }];
    await act(async () => complete({ data: { updated: true }, error: null }));
    expect(view.container.textContent).not.toContain(unknown);
    expect(view.container.textContent).toContain(t(removing ? 'Removed {role} from {name}.' : 'Gave {role} to {name}.',
      { role: t('Committee'), name: 'Robin' }));
    heard('Committee', removing ? 'Removed {role} from {name}.' : 'Gave {role} to {name}.', 'Robin', t);
    await tap(t('Role'));
    await tap(t('Committee'));
    expect(getExposed(view.container, t(removing ? 'Give role' : 'Remove role'))).toBeTruthy();
    expect(writes).toHaveBeenCalledTimes(1);
  });
}

it.each(phones)('hides the old campaign and stops on access refusal during a page scan ($os, $language)', async phone => {
  const { t, writes, fixture, complete, data } = await desk(phone, true);
  await tap(t('Remove role'));
  fixture.page = 2;
  fixture.refusedPage = 1;
  data.grants = [];
  await act(async () => complete({ data: { updated: true }, error: null }));
  expect(view.container.textContent).not.toMatch(/Robin|Night|South/);
  expect(getExposed(view.container, t('Try again'))).toBeTruthy();
  expect(port.rpc).not.toHaveBeenCalledWith('get_chapter_access_workspace', expect.objectContaining({ p_member_page: 2 }));
  expect(writes).toHaveBeenCalledTimes(1);
});

it.each(phones)('checks campaign reach again before searching for a pending role ($os, $language)', async phone => {
  const { t, writes, fixture, complete, data } = await desk(phone, true);
  await tap(t('Remove role'));
  await act(async () => complete({ data: null, error: { message: 'Connection lost' } }));
  fixture.chapters = fixture.chapters.slice(0, 1);
  data.grants = [];
  port.rpc.mockClear();
  await tap(t('Check again'));
  expect(view.container.textContent).not.toMatch(/Robin|Night|South/);
  expect(port.rpc).not.toHaveBeenCalledWith('get_chapter_access_workspace', expect.objectContaining({ p_chapter: 'south' }));
  expect(writes).toHaveBeenCalledTimes(1);
});

it.each(phones)('drops a lost campaign instead of moving its draft to another campaign ($os, $language)', async phone => {
  const { resume, fixture, field, writes } = await desk(phone);
  fixture.chapters = fixture.chapters.slice(0, 1);
  port.rpc.mockClear();
  await resume();
  expect(field().value).toBe('');
  expect(port.rpc).not.toHaveBeenCalledWith('get_chapter_access_workspace', expect.objectContaining({ p_query: 'Rob' }));
  expect(writes).not.toHaveBeenCalled();
});

it.each(phones)('ignores a late grant after an account switch ($os, $language)', async phone => {
  const { t, writes, complete, resume, field } = await desk(phone);
  await tap(t('Give role'));
  port.user = 'other';
  await resume();
  await type(field(), 'Lee');
  port.rpc.mockClear();
  await act(async () => complete({ data: { updated: true }, error: null }));
  expect(field().value).toBe('Lee');
  expect(view.container.textContent).not.toMatch(/Robin|Night/);
  expect(port.rpc).not.toHaveBeenCalled();
  expect(writes).toHaveBeenCalledTimes(1);
});

it.each(phones)('checks the exact grant after a lost response, never inferring removal from a missing worker ($os, $language)', async phone => {
  const { t, writes, complete, data } = await desk(phone, true);
  await tap(t('Remove role'));
  data.members = [];
  data.grants = [];
  await act(async () => complete({ data: null, error: { code: '', message: 'Connection lost' } }));
  expect(getExposed(view.container, t('Check again'))).toBeTruthy();
  expect(view.container.textContent).not.toContain('Robin');
  data.members = [{ id: 'person', name: 'Robin' }];
  await tap(t('Check again'));
  expect(view.container.textContent).toContain(t('Removed {role} from {name}.', { role: t('Committee'), name: 'Robin' }));
  heard('Committee', 'Removed {role} from {name}.', 'Robin', t);
  expect(writes).toHaveBeenCalledTimes(1);
});

it.each(phones)('keeps an unsent choice retryable if the session check fails before dispatch ($os, $language)', async phone => {
  const { t, writes, complete } = await desk(phone);
  port.failBeforeSend = true;
  await tap(t('Give role'));
  expect(writes).not.toHaveBeenCalled();
  expect(view.container.textContent).toContain(t('Check your sign-in and campaign before trying again.'));
  expect(getExposed(view.container, t('Unit') + ': Night')).toBeTruthy();
  await tap(t('Give role'));
  expect(writes).toHaveBeenCalledTimes(1);
  await act(async () => complete({ data: null, status: 403, error: { code: '42501', message: 'own chapter required', details: null, hint: null } }));
});

it.each(phones)('distinguishes a verified statement rollback from a gateway timeout ($os, $language)', async phone => {
  const error = { code: '57014', message: 'canceling statement due to statement timeout', details: null, hint: null };
  const { t, complete, writes } = await desk(phone);
  await tap(t('Give role'));
  await act(async () => complete({ data: null, status: 500, error }));
  expect(view.container.textContent).toContain(t('That change was not saved. Try again.'));
  expect(getExposed(view.container, t('Unit') + ': Night')).toBeTruthy();
  expect(getExposed(view.container, t('Give role'))).toBeTruthy();
  expect(writes).toHaveBeenCalledTimes(1);
  await view.unmount();
  clearHeldDrafts();
  const gateway = await desk(phone);
  await tap(t('Give role'));
  await act(async () => gateway.complete({ data: null, status: 504, error: { ...error } }));
  await tap(t('Check again'));
  expect(() => getExposed(view.container, t('Give role'))).toThrow();
  expect(gateway.writes).toHaveBeenCalledTimes(1);
});

// #16151: the press takes the chapter and leads to the member search, also when
// another chapter has to be read first.
it.each<'en' | 'es'>(['en', 'es'])('leads from a campaign without a committee member to its worker search (%s)', async language => {
  port.language = language;
  const t = nativeUiText(language);
  const row = { shows: 'some', forms: null, units: [] };
  const grants: object[] = [];
  port.rpc.mockImplementation((name, args) => {
    if (name === 'list_chapter_units') return { data: [{ chapterId: 'north', id: 'unit', name: 'Night' }], error: null };
    if (name === 'set_member_access_role') { grants.push({ userId: 'person', role: 'steward', unitId: 'unit', scopeName: 'Night' }); return { data: null, error: null }; }
    if (name === 'get_forms_without_steward') return { data: [{ ...row, chapterId: 'north', chapterName: 'North' }, { ...row, chapterId: 'south', chapterName: 'South' }], error: null };
    if (name === 'get_member_invitations') return { data: { chapters: [{ id: 'north', name: 'North', grantsAccess: true }, { id: 'south', name: 'South', grantsAccess: true }], items: [] }, error: null };
    if (name === 'get_chapter_access_workspace') return { data: { chapterId: args.p_chapter, memberPage: 0, grantableRoles: ['steward'], members: [{ id: 'person', name: 'Robin' }], grants }, error: null };
    throw new Error(name);
  });
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null } }));
  for (const chapter of ['South', 'North']) {
    const label = t('Assign a committee member in {chapter}', { chapter });
    await vi.waitFor(() => expect(getExposed(view.container, label)).toBeTruthy());
    await tap(label);
    await vi.waitFor(() => expect(document.activeElement).toBe(getExposed(view.container, t('Worker name'))));
    expect(view.container.textContent).toContain(t('Assigning a committee member in {chapter}. Find the worker first.', { chapter }));
  }
  // Once the role is saved the line has done its job; a new press starts it again.
  const line = t('Assigning a committee member in {chapter}. Find the worker first.', { chapter: 'North' });
  for (const label of [t('Worker'), 'Robin', t('Role'), t('Committee'), t('Unit'), 'Night', t('Give role')]) await tap(label);
  await vi.waitFor(() => expect(grants).toHaveLength(1));
  await vi.waitFor(() => expect(view.container.textContent).not.toContain(line));
  await tap(t('Assign a committee member in {chapter}', { chapter: 'North' }));
  expect(view.container.textContent).toContain(line);
});

it('opens the campaign named by Roles in this campaign over a settled role draft for another campaign (#16328)', async () => {
  port.language = 'en';
  const t = nativeUiText('en');
  const grantsByChapter: Record<string, object[]> = { north: [], south: [] };
  const writes: Array<Record<string, unknown>> = [];
  port.rpc.mockImplementation((name, args) => {
    if (name === 'get_member_invitations') return { data: { chapters: [{ id: 'north', name: 'North', grantsAccess: true }, { id: 'south', name: 'South', grantsAccess: true }], items: [] }, error: null };
    if (name === 'get_forms_without_steward') return { data: [], error: null };
    if (name === 'list_chapter_units') return { data: [{ chapterId: args.p_chapter, id: `u-${String(args.p_chapter)}`, name: 'Day' }], error: null };
    if (name === 'get_chapter_access_workspace') {
      const ch = String(args.p_chapter);
      return { data: { chapterId: ch, memberPage: 0, grantableRoles: ['advisor', 'steward'], members: [{ id: `p-${ch}`, name: ch === 'north' ? 'North worker' : 'South worker' }], grants: grantsByChapter[ch] ?? [] }, error: null };
    }
    if (name === 'set_member_access_role') {
      writes.push(args);
      grantsByChapter[String(args.p_chapter)]?.push({ userId: args.p_user, role: args.p_role, unitId: null, scopeName: null });
      return { data: { updated: true }, error: null };
    }
    throw new Error(name);
  });
  // First visit: grant a role in North, leaving a settled draft with chapter='north'.
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'north', initialChapterVisit: 'role-v1' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Worker'))).toBeTruthy());
  for (const label of [t('Worker'), 'North worker', t('Role'), t('Advisor'), t('Give role')]) await tap(label);
  await vi.waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ p_chapter: 'north', p_user: 'p-north' });
  await view.unmount();

  // Second visit (new tap): "Roles in this chapter" for South replaces the idle North draft and opens South.
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'south', initialChapterVisit: 'role-v2' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Campaign') + ': South')).toBeTruthy());
  // Foreground resume (same visit id) after picking North manually on South's link preserves the manual pick and unsent draft.
  await tap(t('Campaign') + ': South');
  await tap('North');
  await vi.waitFor(() => expect(getExposed(view.container, t('Worker'))).toBeTruthy());
  await tap(t('Worker'));
  await tap('North worker');
  await view.unmount();

  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'south', initialChapterVisit: 'role-v2' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Campaign') + ': North')).toBeTruthy());
  expect(getExposed(view.container, t('Worker') + ': North worker')).toBeTruthy();

  // Even a consumed lower visit remounted after a general-page edit never retires the upper screen's draft.
  await view.unmount();
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null } }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Campaign') + ': North')).toBeTruthy());
  await tap(t('Role'));
  await tap(t('Advisor'));
  await view.unmount();

  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'south', initialChapterVisit: 'role-v2' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Campaign') + ': North')).toBeTruthy());
  expect(getExposed(view.container, t('Role') + ': Advisor')).toBeTruthy();
  await view.unmount();

  // A fresh tap on the SAME chapter link (new visit id) opens South cleanly.
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'south', initialChapterVisit: 'role-v3' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Campaign') + ': South')).toBeTruthy());
  for (const label of [t('Worker'), 'South worker', t('Role'), t('Advisor'), t('Give role')]) await tap(label);
  await vi.waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1]).toMatchObject({ p_chapter: 'south', p_user: 'p-south' });
});

it('lifts a pending cross-chapter refusal or confirmation on switch to initialChapter and clears earlier refusals on a new tap (#16328)', async () => {
  port.language = 'en';
  const t = nativeUiText('en');
  let grantedNorth = false;
  let resolveWrite: ((reply: Reply) => void) | null = null;
  port.rpc.mockImplementation((name, args) => {
    if (name === 'get_member_invitations') return { data: { chapters: [{ id: 'north', name: 'North', grantsAccess: true }, { id: 'south', name: 'South', grantsAccess: true }], items: [] }, error: null };
    if (name === 'get_forms_without_steward') return { data: [], error: null };
    if (name === 'list_chapter_units') return { data: [], error: null };
    if (name === 'get_chapter_access_workspace') {
      const ch = String(args.p_chapter);
      return {
        data: {
          chapterId: ch, memberPage: 0, grantableRoles: ['advisor'],
          members: [{ id: `p-${ch}`, name: ch === 'north' ? 'North worker' : 'South worker' }],
          grants: ch === 'north' && grantedNorth ? [{ userId: 'p-north', role: 'advisor', unitId: null, scopeName: null }] : [],
        },
        error: null,
      };
    }
    if (name === 'set_member_access_role') {
      return new Promise<Reply>((resolve) => { resolveWrite = resolve; });
    }
    throw new Error(name);
  });
  // 1. Server refusal arriving while South's link is waiting on a pending North write lifts the refusal with North's chapter name and switches to South.
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'north', initialChapterVisit: 'pending-v1' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Worker'))).toBeTruthy());
  for (const label of [t('Worker'), 'North worker', t('Role'), t('Advisor'), t('Give role')]) await tap(label);
  expect(resolveWrite).toBeTruthy();
  await view.unmount();

  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'south', initialChapterVisit: 'pending-v2' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain(t('Campaign: {chapter}', { chapter: 'North' })));
  // The wait is explained aloud, and the answer says it is about the chapter before, both without a name.
  expect(aloud).toContain(t('The campaign you opened will be shown after the pending role change finishes.'));
  await act(async () => resolveWrite!({ data: null, status: 403, error: { code: '42501', message: 'own chapter required', details: null, hint: null } }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Campaign') + ': South')).toBeTruthy());
  expect(aloud).toContain(t('In the previous campaign: {outcome}', { outcome: t('That campaign is outside the campaigns you manage.') }));
  expect(aloud.filter((words) => /North/u.test(words))).toEqual([]);
  expect(view.container.textContent).toContain(t('That campaign is outside the campaigns you manage.'));
  expect(view.container.textContent).toContain(t('Campaign: {chapter}', { chapter: 'North' }));
  await view.unmount();
  clearHeldDrafts();

  // 1b. The same refusal, landing before South's chapter list: told as well.
  resolveWrite = null;
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'north', initialChapterVisit: 'early-v1' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Worker'))).toBeTruthy());
  for (const label of [t('Worker'), 'North worker', t('Role'), t('Advisor'), t('Give role')]) await tap(label);
  await view.unmount();
  let answerList: (() => void) | null = null;
  const answers = port.rpc.getMockImplementation()!;
  port.rpc.mockImplementation((name, args) => name === 'get_member_invitations'
    ? new Promise<Reply>((resolve) => { answerList = () => resolve(answers(name, args) as Reply); }) : answers(name, args));
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'south', initialChapterVisit: 'early-v2' }));
  await vi.waitFor(() => expect(answerList).toBeTruthy());
  await act(async () => resolveWrite!({ data: null, status: 403, error: { code: '42501', message: 'own chapter required', details: null, hint: null } }));
  await act(async () => answerList!());
  await vi.waitFor(() => expect(getExposed(view.container, t('Campaign') + ': South')).toBeTruthy());
  expect(view.container.textContent).toContain(`${t('That campaign is outside the campaigns you manage.')} ${t('Campaign: {chapter}', { chapter: 'North' })}`);
  await view.unmount();
  clearHeldDrafts();
  port.rpc.mockImplementation(answers);

  // 1c. The refusal lands while no roles page is open: the next link tells it, once.
  resolveWrite = null;
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'north', initialChapterVisit: 'away-v1' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Worker'))).toBeTruthy());
  for (const label of [t('Worker'), 'North worker', t('Role'), t('Advisor'), t('Give role')]) await tap(label);
  await view.unmount();
  await act(async () => resolveWrite!({ data: null, status: 403, error: { code: '42501', message: 'own chapter required', details: null, hint: null } }));
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'south', initialChapterVisit: 'away-v2' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Campaign') + ': South')).toBeTruthy());
  expect(view.container.textContent).toContain(`${t('That campaign is outside the campaigns you manage.')} ${t('Campaign: {chapter}', { chapter: 'North' })}`);
  await view.unmount();
  clearHeldDrafts();

  // 1d. The same, when North has also left the Advisor's list: told without a name.
  resolveWrite = null;
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'north', initialChapterVisit: 'gone-v1' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Worker'))).toBeTruthy());
  for (const label of [t('Worker'), 'North worker', t('Role'), t('Advisor'), t('Give role')]) await tap(label);
  await view.unmount();
  await act(async () => resolveWrite!({ data: null, status: 403, error: { code: '42501', message: 'own chapter required', details: null, hint: null } }));
  port.rpc.mockImplementation((name, args) => name === 'get_member_invitations'
    ? { data: { chapters: [{ id: 'south', name: 'South', grantsAccess: true }], items: [] }, error: null } : answers(name, args));
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'south', initialChapterVisit: 'gone-v2' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain(t('That campaign is outside the campaigns you manage.')));
  expect(view.container.textContent).toContain('South');
  expect(view.container.textContent).not.toContain(t('Campaign: {chapter}', { chapter: '' }).trim() + ' ');
  await view.unmount();
  clearHeldDrafts();
  port.rpc.mockImplementation(answers);

  // 2. An already-read refusal from an earlier visit does not block opening a new chapter link.
  resolveWrite = null;
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'north', initialChapterVisit: 'pending-v3' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Worker'))).toBeTruthy());
  for (const label of [t('Worker'), 'North worker', t('Role'), t('Advisor'), t('Give role')]) await tap(label);
  await act(async () => resolveWrite!({ data: null, status: 403, error: { code: '42501', message: 'own chapter required', details: null, hint: null } }));
  await vi.waitFor(() => expect(view.container.textContent).toContain(t('That campaign is outside the campaigns you manage.')));
  await view.unmount();

  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'south', initialChapterVisit: 'pending-v4' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Campaign') + ': South')).toBeTruthy());
  await view.unmount();
  clearHeldDrafts();

  // 3. Confirmed North write switches to South and surfaces the lifted receipt with North's chapter name.
  resolveWrite = null;
  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'north', initialChapterVisit: 'pending-v5' }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Worker'))).toBeTruthy());
  for (const label of [t('Worker'), 'North worker', t('Role'), t('Advisor'), t('Give role')]) await tap(label);
  expect(resolveWrite).toBeTruthy();
  await view.unmount();

  view = await render(createElement(AdvisorRoles, { scope: { organizationWide: true, chapterId: null }, initialChapter: 'south', initialChapterVisit: 'pending-v6' }));
  await vi.waitFor(() => expect(view.container.textContent).toContain(t('Campaign: {chapter}', { chapter: 'North' })));
  grantedNorth = true;
  await act(async () => resolveWrite!({ data: { updated: true }, error: null }));
  await vi.waitFor(() => expect(getExposed(view.container, t('Campaign') + ': South')).toBeTruthy());
  expect(view.container.textContent).toContain(t('Gave {role} to {name}.', { role: t('Advisor'), name: 'North worker' }));
  expect(view.container.textContent).toContain(t('Campaign: {chapter}', { chapter: 'North' }));
  heard('Advisor', 'Gave {role} to {name}.', 'North', t);
});
