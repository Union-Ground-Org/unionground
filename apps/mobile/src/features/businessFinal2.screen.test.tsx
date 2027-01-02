// @vitest-environment jsdom
// Family 1 (finance/settings) of part B, record 9254: extracted without changing assertions from businessFinal2.screen.test.tsx
// at e3e2edf61c6383a861124363beb7cdd770b5d3ad. Only Part B families retained; all selected cases keep their original assertions. Part A cases already shipped independently.
import { act, createContext, createElement as h, useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal, RevealPage } from '../testing/keyboardRevealStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import palette from '../theme/palette.json';
import { buildNativeQaActor, qaText } from '../lib/mi1QaShared';
import {
  notificationPreferencesCopy, notificationPreferencesFromRow,
  type NotificationPreferencesPatch, type NotificationPreferencesRow,
} from '../lib/notificationPreferences';
import { learningPeriodText as lp } from '../lib/learningPeriodCopy';
import { createLearningPeriodApi } from '../../../../src/features/learningPeriod/api.js';

const port = vi.hoisted(() => ({
  phase: 'ready', proof: 'current' as 'current' | 'unavailable', chapter: 'chapter-a', token: 'fixture-a', used: false, serial: 0, topicShown: false, qaRows: false,
  asks: [] as Record<string, unknown>[], waits: [] as Promise<void>[], wait: null as Promise<void> | null,
  language: 'en' as 'en' | 'es',
  profileLanguage: undefined as 'en' | 'es' | undefined,
  preferences: {} as NotificationPreferencesRow,
  savePreferences: vi.fn<(memberId: string, patch: Partial<NotificationPreferencesPatch>) => Promise<ReturnType<typeof notificationPreferencesFromRow>>>(),
  announce: () => () => {},
  rpc: vi.fn<(name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: null }>>(),
}));
const client = { rpc: port.rpc };
const sessions = new Map<string, { user: { id: string }; access_token: string }>();
const VisitContext = createContext<ReturnType<typeof useSharedDemoVisit>>(null);
function context() {
  const ready = port.phase === 'ready';
  if (!sessions.has(port.token)) sessions.set(port.token, { user: { id: 'person-a' }, access_token: port.token });
  return { mode: ready ? 'authenticated' : 'booting', session: sessions.get(port.token)!,
    organizationID: ready ? 'org-a' : null, dashboard: ready ? { member: { id: 'person-a', chapterID: port.chapter, language: port.profileLanguage ?? port.language } } : null,
    chapterMemberships: ready ? [{ chapterID: port.chapter, selected: true }] : [], authorizedRoles: ready ? ['admin'] : [],
    memberLanguage: port.language, sharedDemoVisit: useContext(VisitContext), resumeDraftReads: { dashboard: ready, memberships: ready, staff: ready } };
}
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ScreenKeyboardReveal', async () => ({
  ...(await vi.importActual<typeof import('../components/ScreenKeyboardReveal')>('../components/ScreenKeyboardReveal')),
  ...(await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn,
}));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../state/AppProvider', () => ({ useApp: context }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn(async () => {}), warning: vi.fn(async () => {}), select: vi.fn(async () => {}) } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++port.serial).padStart(12, '0')}` }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => port.announce, queueAccessibilityAnnouncement: vi.fn() }));
vi.mock('./ContextualPulseCard', () => ({ ContextualPulseCard: () => null, useNativeContextualPulse: () => ({ onScrollProgress: () => {} }) }));
vi.mock('../services/caseRowTopic', () => ({
  loadCaseRowTopic: async () => ({ canChange: true, shown: port.topicShown, chapterShown: false }),
  loadChapterCaseRowTopic: async () => ({ canChange: true, enabled: port.topicShown }),
  saveCaseRowTopic: async () => { if (port.wait) await port.wait; port.topicShown = true; },
  saveChapterCaseRowTopic: async () => { if (port.wait) await port.wait; port.topicShown = true; },
}));
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return { useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]), useRouter: () => ({ push: vi.fn() }), useIsFocused: () => true, useNavigation: () => ({ setOptions: () => {} }) };
});
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => client,
  captureSessionWriter: (session: { user?: { id?: string } } | null) => ({ ...stubSessionWriter(() => client, session?.user?.id ?? 'signed-out'), check: async () => port.proof }),
  createCapturedSessionRpcClient: () => client,
  loadMemberNotificationPreferences: async () => notificationPreferencesFromRow(port.preferences),
  saveMemberNotificationPreferences: port.savePreferences,
}));
import { MemberQaScreen } from './mi1/MemberQaScreen';
import { NotificationPreferencesCard } from './NotificationPreferencesCard';
import { NativeLearningPeriodCard, NativePracticeHistory } from './NativeLearningPeriod';

function DemoNotifications({ shown }: { shown: boolean }) {
  const visit = useSharedDemoVisit('authenticated', 'person-a', 'member');
  return h(VisitContext.Provider, { value: visit }, shown ? h(NotificationPreferencesCard) : null);
}

let view: Rendered | null = null;
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
const releases = new Set<() => void>();
const deferred = () => { let release = () => {}; const promise = new Promise<void>(resolve => { release = resolve; }); releases.add(release); return { promise, release }; };
function actor() { return buildNativeQaActor({ userId: 'person-a', organizationId: 'org-a', chapterId: port.chapter, authenticated: true, mfaSatisfied: true }); }
function period() {
  return { organizationId: 'org-a', used: port.used, running: port.used, periodId: port.used ? 'period-a' : null,
    lengthDays: 14, startsAt: null, endsAt: port.used ? '2026-12-01T12:00:00Z' : null, endAt: port.used ? '2026-12-01T12:00:00Z' : null,
    endedEarlyAt: null, closedAt: null, isAdmin: true };
}
beforeEach(() => {
  Object.assign(port, { phase: 'ready', proof: 'current' as 'current' | 'unavailable', chapter: 'chapter-a', token: 'fixture-a', used: false, serial: 0, topicShown: false, qaRows: false, asks: [], waits: [], wait: null });
  port.language = 'en';
  port.profileLanguage = undefined;
  port.preferences = {};
  port.savePreferences.mockReset().mockImplementation(async (_memberId, patch) => {
    if (port.wait) await port.wait;
    port.preferences = { ...port.preferences, ...patch };
    return notificationPreferencesFromRow(port.preferences);
  });
  port.rpc.mockClear();
  port.rpc.mockImplementation(async (name, args = {}) => {
    if (name === 'ask_member_qa_question' || name === 'reply_member_qa_follow_up') {
      const index = port.asks.length; port.asks.push(args); if (port.waits[index]) await port.waits[index];
      return { data: { id: `question-${index}`, title: String(args.p_title), body: String(args.p_body), replies: [] }, error: null };
    }
    if (name === 'list_member_qa_questions' && port.qaRows) return { data: [{ id: '11111111-1111-4111-8111-111111111111', title: 'Question for campaign B', body: 'Question details', status: 'open', upvoteCount: 0, votedByMe: false, authorDisplayName: 'Worker', replyCount: 0, officialReplyCount: 0, chapterId: port.chapter, authorId: 'person-a', authoredByMe: true, replies: [] }], error: null };
    if (name === 'get_member_qa_question') return { data: { id: '11111111-1111-4111-8111-111111111111', chapterId: port.chapter, title: 'Question for campaign B', body: 'Details for the new campaign.', authoredByMe: true, authorId: 'person-a', replies: [], authorDisplayName: 'Worker', status: 'open', upvoteCount: 0, votedByMe: false, replyCount: 0, officialReplyCount: 0 }, error: null };
    if (name === 'get_organization_learning_period') return { data: period(), error: null };
    if (name === 'start_organization_learning_period') { if (port.wait) await port.wait; port.used = true; return { data: period(), error: null }; }
    if (name === 'end_organization_learning_period_early') { if (port.wait) await port.wait; port.used = false; return { data: period(), error: null }; }
    if (name === 'list_my_learning_history') return { data: { running: true, entries: [{ id: 'entry-a', actionKind: 'task_edit', domain: 'tasks', disposition: 'reverse', targetTable: 'public.chapter_tasks', targetId: 'task-a', parentEntryId: null, state: 'active', version: 1, createdAt: '2026-11-04T14:00:00Z', undoneAt: null, keptAt: null, sent: false, undoable: true }] }, error: null };
    if (name === 'undo_my_learning_action') { if (port.wait) await port.wait; return { data: { status: 'undone', undoneCount: 1 }, error: null }; }
    return { data: [], error: null };
  });
});
afterEach(async () => { await act(async () => { for (const release of releases) release(); }); releases.clear(); await view?.unmount(); view = null; setPlatform('ios'); });

describe('Names on Account notification choices (#9527, #9519)', () => {
  const cases: Array<{ language: 'en' | 'es'; topic: 'tasks' | 'workload' | 'messages'; label: string }> = [
    { language: 'en', topic: 'tasks', label: 'Campaign work' },
    { language: 'es', topic: 'tasks', label: 'Trabajo de la campaña' },
    { language: 'en', topic: 'workload', label: 'Workplace log' },
    { language: 'es', topic: 'workload', label: 'Registro del centro de trabajo' },
    { language: 'en', topic: 'messages', label: 'Messages, channel mentions and official replies to your questions' },
    { language: 'es', topic: 'messages', label: 'Mensajes, menciones en canales y respuestas oficiales a tus preguntas' },
  ];
  it.each(cases)('uses the topic name and saves the $topic choice in $language', async ({ language, topic, label }) => {
    port.language = language;
    port.preferences = { notification_prefs: { cases: false } };
    view = await render(h(NotificationPreferencesCard));
    await settle();

    const choice = getExposed(view.container, label);
    expect(choice.getAttribute('aria-checked')).toBe('true');
    await press(choice);
    await settle();

    expect(port.savePreferences).toHaveBeenCalledExactlyOnceWith('person-a', {
      notification_prefs: expect.objectContaining({ cases: false, [topic]: false }),
    });
    expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('false');
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('Account quiet hours on %s', (platform) => {
  it.each<'en' | 'es'>(['en', 'es'])('keeps Save and feedback with either focused clock field in %s', async (language) => {
    setPlatform(platform);
    port.language = language;
    resetKeyboardReveal();
    const copy = notificationPreferencesCopy[language];
    view = await render(h(RevealPage, null, h(NotificationPreferencesCard)));
    await settle();
    const { container } = view;
    const start = getExposed(container, copy.quietStart);
    const end = getExposed(container, copy.quietEnd);
    const save = getExposed(container, copy.saveQuiet);
    await focusField(start);
    expect(lastRevealedBlock().contains(save)).toBe(true);
    await type(start, '21:30');
    resetKeyboardReveal();
    await focusField(end);
    expect(lastRevealedBlock().contains(save)).toBe(true);
    await liftLeavesCovered();

    const dock = keyboardActionDock(container);
    expect(dock).not.toBeNull();
    expect(exposedNames(container).filter((name) => name === copy.saveQuiet)).toEqual([copy.saveQuiet]);
    await type(end, '29:00');
    expect(getExposed(dock!, copy.saveQuiet).getAttribute('aria-disabled')).toBe('true');
    expect(dock?.textContent).toContain(copy.quietInvalid);
    expect(port.savePreferences).not.toHaveBeenCalled();

    await type(end, '06:30');
    port.savePreferences.mockRejectedValueOnce(new Error('write refused'));
    await press(getExposed(dock!, copy.saveQuiet));
    expect(port.savePreferences).toHaveBeenCalledExactlyOnceWith('person-a', expect.objectContaining({ quiet_hours_start: '21:30', quiet_hours_end: '06:30' }));
    expect(dock?.textContent).toContain(copy.saveError);
    expect(start).toHaveProperty('value', '21:30');
    expect(end).toHaveProperty('value', '06:30');
  });
});

describe('onboarding reminders on Account (#9519)', () => {
  const cases: Array<{ language: 'en' | 'es'; profile: 'en' | 'es'; label: string }> = [
    { language: 'en', profile: 'es', label: 'Onboarding reminders' },
    { language: 'es', profile: 'en', label: 'Recordatorios de bienvenida' },
  ];
  it.each(cases)('saves the onboarding opt-out in $language with a $profile profile', async ({ language, profile, label }) => {
    port.language = language;
    port.profileLanguage = profile;
    port.preferences = { notification_prefs: { cases: false } };
    view = await render(h(NotificationPreferencesCard));
    await settle();

    const reminder = getExposed(view.container, label);
    expect(reminder.getAttribute('aria-checked')).toBe('true');
    await press(reminder);
    await settle();

    expect(port.savePreferences).toHaveBeenCalledExactlyOnceWith('person-a', {
      notification_prefs: expect.objectContaining({ cases: false, onboarding: false }),
    });
    expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('false');
    expect(view.container.textContent).toContain(notificationPreferencesCopy[language].saved);

    await view.unmount();
    view = await render(h(NotificationPreferencesCard));
    await settle();
    expect(getExposed(view.container, label).getAttribute('aria-checked')).toBe('false');
  });
});

describe('onboarding reminder practice in the phone demo (#9519)', () => {
  const cases: Array<{ language: 'en' | 'es'; platform: 'ios' | 'android'; help: string }> = [
    { language: 'en', platform: 'ios', help: 'Practice only. This choice stays in this demo visit.' },
    { language: 'es', platform: 'android', help: 'Solo para practicar. Tu elección se mantiene durante esta visita de demostración.' },
  ];
  it.each(cases)('keeps the practice choice only in the current visit in $language on $platform', async ({ language, platform, help }) => {
    setPlatform(platform);
    port.language = language;
    const copy = notificationPreferencesCopy[language];
    view = await render(h(DemoNotifications, { shown: true }));
    await settle();

    expect(getExposed(view.container, copy.onboardingReminder).getAttribute('aria-checked')).toBe('true');
    await press(getExposed(view.container, copy.onboardingReminder));
    await settle();
    expect(port.savePreferences).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain(help);
    expect(getExposed(view.container, copy.onboardingReminder).getAttribute('aria-checked')).toBe('false');

    await press(getExposed(view.container, copy.topics.workload));
    await settle();
    expect(port.savePreferences).toHaveBeenCalledTimes(1);
    const call = port.savePreferences.mock.calls[0];
    expect(call?.[0]).toBe('person-a');
    expect(call?.[1].notification_prefs?.workload).toBe(false);
    expect(call?.[1].notification_prefs).not.toHaveProperty('onboarding');
    expect(getExposed(view.container, copy.onboardingReminder).getAttribute('aria-checked')).toBe('false');

    await view.rerender(h(DemoNotifications, { shown: false }));
    await view.rerender(h(DemoNotifications, { shown: true }));
    await settle();
    const reminder = getExposed(view.container, copy.onboardingReminder);
    expect(reminder.getAttribute('aria-checked')).toBe('false');
    await press(reminder);
    expect(reminder.getAttribute('aria-checked')).toBe('true');
    await press(reminder);
    expect(reminder.getAttribute('aria-checked')).toBe('false');
    expect(port.savePreferences).toHaveBeenCalledTimes(1);

    await view.unmount();
    view = await render(h(DemoNotifications, { shown: true }));
    await settle();
    expect(getExposed(view.container, copy.onboardingReminder).getAttribute('aria-checked')).toBe('true');
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('retained business controls on %s', platform => {
  it('shows the accepted notification choice after a same-person security check', async () => {
    setPlatform(platform); const write = deferred(); port.wait = write.promise;
    view = await render(h(NotificationPreferencesCard)); await settle();
    await press(getExposed(view.container, notificationPreferencesCopy.en.dnd)); await settle();
    port.phase = 'booting'; await view.rerender(h(NotificationPreferencesCard)); await settle();
    port.phase = 'ready'; port.token = 'renewed-a'; await view.rerender(h(NotificationPreferencesCard)); await settle();
    await act(async () => write.release()); await settle();
    expect(view.container.textContent).toContain(notificationPreferencesCopy.en.saved);
  });
  it('keeps an accepted learning-period start after its API renews for the same person', async () => {
    setPlatform(platform); const write = deferred(); port.wait = write.promise;
    view = await render(h(NativeLearningPeriodCard)); await settle();
    await press(getExposed(view.container, lp('learningPeriod.offer.start'))); await settle();
    port.token = 'renewed-a'; await view.rerender(h(NativeLearningPeriodCard)); await settle();
    await act(async () => write.release()); await settle();
    expect(view.container.textContent).toContain(lp('learningPeriod.offer.started', { when: 'December 1, 2026' }).split('December')[0]);
  });
  it('keeps an accepted history undo after the API object renews', async () => {
    setPlatform(platform); const write = deferred(); port.wait = write.promise;
    const changed = vi.fn();
    const props = { api: createLearningPeriodApi(client), running: true, onChanged: changed };
    view = await render(h(NativePracticeHistory, props)); await settle();
    const undo = view.container.querySelector('[aria-label^="Undo:"]');
    expect(undo).toBeDefined(); await press(undo!); await settle();
    await press(getExposed(view.container, lp('learningPeriod.confirm.go'))); await settle();
    await view.rerender(h(NativePracticeHistory, { ...props, api: createLearningPeriodApi(client) })); await settle();
    await act(async () => write.release()); await settle();
    expect(view.container.textContent).toContain(lp('learningPeriod.done')); expect(changed).toHaveBeenCalledOnce();
  });
});

// #13855, area 1: Notification settings parity for steward-change notices.
describe.each<'en' | 'es'>(['en', 'es'])('Issue updates description on NotificationPreferencesCard (%s)', language => {
  it('shows that Issue updates also governs committee member changes and preserves the Issues toggle', async () => {
    port.language = language;
    view = await render(h(NotificationPreferencesCard));
    await settle();
    const copy = notificationPreferencesCopy[language];
    expect(view.container.textContent).toContain(copy.topics.cases);
    expect(view.container.textContent).toContain(copy.topicDescriptions.cases);
    await press(getExposed(view.container, copy.topics.cases));
    await settle();
    expect(port.savePreferences).toHaveBeenCalledWith('person-a', expect.objectContaining({
      notification_prefs: expect.objectContaining({ cases: false }),
    }));
  });
});

describe.each(['ios', 'android'] as const)('accepted learning controls on %s', platform => {
  it('holds an accepted start until a proven read-only Refresh confirms it', async () => {
    setPlatform(platform); view = await render(h(NativeLearningPeriodCard)); await settle();
    const reads = port.rpc.mock.calls.filter(([name]) => name === 'get_organization_learning_period').length;
    port.proof = 'unavailable';
    await press(getExposed(view.container, lp('learningPeriod.offer.start'))); await settle();
    expect(port.rpc.mock.calls.filter(([name]) => name === 'start_organization_learning_period')).toHaveLength(1);
    expect(port.rpc.mock.calls.filter(([name]) => name === 'get_organization_learning_period')).toHaveLength(reads);
    const start = getExposed(view.container, lp('learningPeriod.offer.start'));
    expect(start.getAttribute('aria-disabled')).toBe('true'); await press(start);
    expect(port.rpc.mock.calls.filter(([name]) => name === 'start_organization_learning_period')).toHaveLength(1);
    expect(getExposed(view.container, 'Refresh')).toBeDefined();
    port.proof = 'current'; await press(getExposed(view.container, 'Refresh')); await settle();
    expect(port.rpc.mock.calls.filter(([name]) => name === 'get_organization_learning_period').length).toBeGreaterThan(reads);
    expect(exposedNames(view.container)).not.toContain(lp('learningPeriod.offer.start'));
  });
});
