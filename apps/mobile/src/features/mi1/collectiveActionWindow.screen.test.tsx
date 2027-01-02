// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Alert, Share, getExposed, press, render, setPlatform, type Rendered } from '../../testing/reactNativeStandIn';
import { stubSessionWriter } from '../../testing/stubSessionWriter';
import { coverShares } from '../../lib/coveredShares';
import type { loadMobileCollectiveActions, toggleMobileCollectiveActionParticipation, requestMobileCollectiveActionExport } from '../../services/supabase';

const api = vi.hoisted(() => ({ load: vi.fn<typeof loadMobileCollectiveActions>(), toggle: vi.fn<typeof toggleMobileCollectiveActionParticipation>(), export: vi.fn<typeof requestMobileCollectiveActionExport>(), current: true }));
const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', roles: [] as string[], org: 'org-1', chapterRoles: [] as string[], orgRoles: null as string[] | null }));
const spoken = vi.hoisted((): string[] => []);
const nav = vi.hoisted(() => ({ focused: true }));
vi.mock('expo-router', () => ({ useIsFocused: () => nav.focused }));
const refresh = vi.hoisted(() => ({ onRefresh: undefined as (() => void) | undefined, refreshing: false }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../lib/windowInsets', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../components/ui', async () => ({ ...await import('../../testing/uiStandIn'), OptionPicker: () => null,
  Screen: (props: { children?: ReactNode; onRefresh?: () => void; refreshing?: boolean }) => {
    refresh.onRefresh = props.onRefresh; refresh.refreshing = Boolean(props.refreshing);
    return h('div', null, props.children);
  },
}));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../../lib/announce', () => ({ queueAccessibilityAnnouncement: (message: string, _attempt: string, said: () => void) => {
  let waiting = true;
  queueMicrotask(() => { if (waiting) { spoken.push(message); said(); } });
  return () => { waiting = false; };
} }));
vi.mock('./ConnectionSuggestionsPanel', () => ({ ConnectionSuggestionsPanel: () => null }));
vi.mock('../../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'America/Chicago' }) }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', session: { user: { id: 'member-1' }, access_token: 'test-session' }, memberLanguage: app.language, dashboard: { member: { id: 'member-1', chapterID: 'chapter-1' } },
  authorizedRoles: app.roles, organizationRoles: app.orgRoles ?? app.roles, chapterRoles: app.chapterRoles, organizationID: app.org,
  chapterMemberships: [{ chapterID: 'chapter-1', organizationID: app.org, selected: true }],
}) }));
vi.mock('../../services/supabase', () => ({
  captureSessionWriter: () => ({ ...stubSessionWriter(() => null, 'member-1'), isCurrent: async () => api.current }),
  loadMobileCollectiveActions: api.load, toggleMobileCollectiveActionParticipation: api.toggle,
  requestMobileCollectiveActionExport: api.export, saveMobileCollectiveAction: vi.fn(),
  loadMobileOrganizationIntelligenceSnapshot: vi.fn(), loadMobileCollectiveActionGoalBreakdown: vi.fn(),
  saveMobileOrganizationChartNode: vi.fn(), saveMobileOrganizationRelationship: vi.fn(),
  saveMobileOrganizationTimelineEvent: vi.fn(), saveMobileOrganizationTopicProgress: vi.fn(),
}));
import { CollectiveActionsPage } from './CollectiveActionsPage';
import { CollectiveActionsScreen } from './OrganizationIntelligenceScreens';
import { KeptDraftsContext, useKeptDrafts } from '../../lib/keptDrafts';
import { useApp } from '../../state/AppProvider';
import { AppCoverContext, appCover } from '../../lib/appCover';
import { NavigationContext } from 'expo-router/build/react-navigation/core/NavigationContext';

let screen: Rendered | null = null;
const shareHost: { share: (content: { title?: string; message?: string }) => Promise<unknown> } = Share;
const alertHost: { alert: (title: string, body?: string, buttons?: Array<{ onPress?: () => void }>) => void } = Alert;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const action = (overrides: Record<string, unknown> = {}) => ({
  id: 'action-1', kind: 'rally', status: 'published', title: 'Safer shifts', summary: 'Safer staffing.',
  targetCount: 50, participantCount: 3, viewerCanJoin: true, ...overrides,
});
async function mount(rows = [action()]) {
  api.load.mockResolvedValue({ organizationId: app.org, actions: rows, hasMore: false });
  screen = await render(h(CollectiveActionsScreen)); await flush(); return screen;
}
afterEach(async () => {
  await screen?.unmount(); screen = null; vi.useRealTimers(); vi.restoreAllMocks();
  api.load.mockReset(); api.toggle.mockReset(); api.export.mockReset(); api.current = true;
  app.language = 'en'; app.roles = []; app.org = 'org-1'; app.chapterRoles = []; app.orgRoles = null; spoken.length = 0; nav.focused = true; setPlatform('ios');
});

const platforms: Array<'ios' | 'android'> = ['ios', 'android'];
const languages: Array<'en' | 'es'> = ['en', 'es'];
describe.each(platforms)('Collective action dates and exports on %s', os => {
  it.each(languages)('replaces Join and Withdraw outside the inclusive window in %s', async language => {
    setPlatform(os); app.language = language; vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-12T12:00:00Z'));
    const view = await mount([
      action({ id: 'future', startsAt: '2026-12-13T12:00:00Z' }),
      action({ id: 'future-joined', viewerParticipation: 'signature', startsAt: '2026-12-13T12:00:00Z' }),
      action({ id: 'past', endsAt: '2026-12-11T12:00:00Z' }),
      action({ id: 'past-joined', viewerParticipation: 'attendee', endsAt: '2026-12-11T12:00:00Z' }),
    ]);
    const text = view.container.textContent ?? '';
    expect(text).not.toMatch(/Join action|Withdraw|Unirse a la acción|Retirar/);
    expect(text.split(language === 'en' ? 'Participation closed' : 'Participación cerrada')).toHaveLength(3);
    expect(text).toContain(language === 'en' ? 'Opens ' : 'Abre ');
    expect(text).toMatch(/6:00|06:00/); expect(text).toMatch(/CT|CST|Chicago/);
  });

  it('updates an open screen at both date boundaries without a network refresh', async () => {
    setPlatform(os); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-12T12:00:00Z'));
    const view = await mount([action({ startsAt: '2026-12-12T12:00:01Z', endsAt: '2026-12-12T12:00:02Z' })]);
    expect(view.container.textContent).not.toContain('Join action');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(getExposed(view.container, 'Join action')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(getExposed(view.container, 'Join action')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(view.container.textContent).toContain('Participation closed');
    expect(view.container.textContent).not.toContain('Join action'); expect(api.load).toHaveBeenCalledTimes(1);
  });

  it('rechecks dates after a withdrawal confirmation left open past the end', async () => {
    setPlatform(os); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-12T12:00:00Z'));
    const alert = vi.spyOn(alertHost, 'alert');
    const view = await mount([action({ viewerParticipation: 'attendee', endsAt: '2026-12-12T12:00:01Z' })]);
    await press(getExposed(view.container, 'Withdraw'));
    await act(async () => { await vi.advanceTimersByTimeAsync(1001); });
    await act(async () => alert.mock.calls[0]?.[2]?.[1]?.onPress?.()); await flush();
    expect(api.toggle).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain('This action isn’t accepting participation right now.');
  });

  it.each(languages)('explains a server date refusal after a join or confirmed withdrawal in %s', async language => {
    setPlatform(os); app.language = language;
    api.toggle.mockRejectedValue({ code: '55000', message: 'private server detail' });
    const view = await mount([action(), action({ id: 'joined', viewerParticipation: 'attendee' })]);
    const alert = vi.spyOn(alertHost, 'alert');
    await press(getExposed(view.container, language === 'en' ? 'Join action' : 'Unirse a la acción')); await flush();
    expect(view.container.textContent).toContain(language === 'en' ? 'This action isn’t accepting participation right now.' : 'Esta acción no acepta participaciones en este momento.');
    await press(getExposed(view.container, language === 'en' ? 'Withdraw' : 'Retirar'));
    const buttons = alert.mock.calls[0]?.[2];
    await act(async () => { buttons?.[1]?.onPress?.(); }); await flush();
    expect(api.toggle).toHaveBeenCalledTimes(2); expect(api.toggle.mock.calls[1]?.[1]).toMatchObject({ joined: false });
    expect(view.container.textContent).not.toContain('private server detail');
  });

  it('uses the shared Screen refresh handler without an unconditional Refresh button', async () => {
    setPlatform(os); const view = await mount();
    expect(view.container.textContent).not.toContain('Refresh'); expect(refresh.onRefresh).toBeTypeOf('function');
    await act(async () => { refresh.onRefresh?.(); }); await flush();
    expect(api.load).toHaveBeenCalledTimes(2); expect(refresh.refreshing).toBe(false);
  });

  it.each(languages)('uses the same private-safe export refusal for every access denial in %s', async language => {
    setPlatform(os); app.language = language; app.roles = ['admin'];
    const share = vi.spyOn(shareHost, 'share'); const view = await mount();
    const label = language === 'en' ? 'Share all participants' : 'Compartir todos los participantes';
    const refusal = language === 'en'
      ? 'Your current access does not allow sharing participants. No participant list was shared.'
      : 'Tu acceso actual no permite compartir participantes. No se compartió ninguna lista de participantes.';
    for (const message of ['platform organization is private', 'mfa required', 'not authorized']) {
      api.export.mockImplementation(async (_writer, _hat, _id, kind: string) => {
        if (kind === 'attendee') throw { code: '42501', message };
        return { rows: [{ memberName: 'Private person', participationKind: kind }] };
      });
      await press(getExposed(view.container, label)); await flush();
      expect(view.container.textContent).toContain(refusal);
      expect(view.container.textContent).not.toContain(message);
      expect(view.container.textContent).not.toContain('Private person');
      expect(share).not.toHaveBeenCalled();
    }
    expect(api.export).toHaveBeenCalledTimes(6);
  });

  describe.each(['join', 'export'] as const)('%s busy state', operation => {
    it.each(languages)('marks shared Refresh busy until the operation settles in %s', async language => {
      setPlatform(os); app.language = language; app.roles = ['admin'];
      const view = await mount();
      let resolve!: (value: Record<string, unknown>) => void;
      const pending = new Promise<Record<string, unknown>>(done => { resolve = done; });
      api.toggle.mockImplementationOnce(async () => { await pending; }); api.export.mockReturnValueOnce(pending);
      api.export.mockResolvedValue({ rows: [] });
      const label = operation === 'join'
        ? language === 'en' ? 'Join action' : 'Unirse a la acción'
        : language === 'en' ? 'Share all participants' : 'Compartir todos los participantes';
      await press(getExposed(view.container, label)); await flush();
      expect(refresh.refreshing).toBe(true);
      await act(async () => { refresh.onRefresh?.(); }); await flush();
      expect(api.load).toHaveBeenCalledTimes(1);
      expect(api.toggle).toHaveBeenCalledTimes(operation === 'join' ? 1 : 0);
      expect(api.export).toHaveBeenCalledTimes(operation === 'export' ? 1 : 0);
      await act(async () => resolve({ rows: [] })); await flush();
      expect(refresh.refreshing).toBe(false);
      const reads = api.load.mock.calls.length;
      await act(async () => { refresh.onRefresh?.(); }); await flush();
      expect(api.load).toHaveBeenCalledTimes(reads + 1);
    });
  });

  it('drops a completed participant export on sign-out under the lock', async () => {
    setPlatform(os); app.roles = ['admin'];
    api.export.mockImplementation(async (_writer, _hat, _id, kind: string) => {
      coverShares(true, false, undefined);
      return { actionTitle: 'Safer shifts', rows: [{ participationKind: kind, memberName: 'Private' }] };
    });
    const share = vi.spyOn(shareHost, 'share'); const view = await mount();
    try {
      await press(getExposed(view.container, 'Share all participants')); await flush();
      expect(api.export).toHaveBeenCalledTimes(3);
      expect(share).not.toHaveBeenCalled();
      coverShares(false, true, null);
      await flush();
      expect(share).not.toHaveBeenCalled();
    } finally { coverShares(false, true, ''); }
  });

  it('shares every participation kind in one CSV after an action changes type', async () => {
    setPlatform(os); app.roles = ['admin'];
    api.export.mockImplementation(async (_writer, _hat, _id, kind: string) => ({ actionTitle: 'Safer shifts', rows: [{ participationKind: kind, memberName: `Person ${kind}` }] }));
    const share = vi.spyOn(shareHost, 'share'); const view = await mount();
    await press(getExposed(view.container, 'Share all participants')); await flush();
    expect(api.export.mock.calls.map(args => args.slice(1))).toEqual(['signature', 'attendee', 'volunteer'].map(kind => ['admin', 'action-1', kind]));
    expect(share).toHaveBeenCalledTimes(1);
    const shared = share.mock.calls[0]?.[0];
    expect(shared?.title).toBe('Safer shifts participant list');
    for (const kind of ['signature', 'attendee', 'volunteer']) expect(shared?.message).toContain(`Person ${kind}`);
  });

  it('never exposes staff exports to a worker, or shares an unverifiable payload', async () => {
    setPlatform(os); const share = vi.spyOn(shareHost, 'share'); const view = await mount();
    expect(view.container.textContent).not.toContain('Share all participants'); expect(api.export).not.toHaveBeenCalled();
    app.roles = ['admin']; await view.rerender(h(CollectiveActionsScreen)); await flush();
    api.export.mockResolvedValue({}); await press(getExposed(view.container, 'Share all participants')); await flush();
    expect(share).not.toHaveBeenCalled(); expect(view.container.textContent).toContain('No participant list was shared. Try again.');
  });

  it.each(languages)('keeps a failed export retryable and explains an empty export in %s', async language => {
    setPlatform(os); app.language = language; app.roles = ['admin']; const share = vi.spyOn(shareHost, 'share');
    const view = await mount(); api.export.mockRejectedValueOnce(new Error('offline'));
    const label = language === 'en' ? 'Share all participants' : 'Compartir todos los participantes';
    await press(getExposed(view.container, label)); await flush();
    expect(view.container.textContent).toContain(language === 'en' ? 'No participant list was shared. Try again.' : 'No se compartió ninguna lista de participantes. Inténtalo de nuevo.');
    api.export.mockResolvedValue({ rows: [] }); await press(getExposed(view.container, label)); await flush();
    expect(view.container.textContent).toContain(language === 'en' ? 'Nobody has joined this action yet.' : 'Todavía nadie se ha unido a esta acción.');
    expect(share).not.toHaveBeenCalled(); expect(api.export).toHaveBeenCalledTimes(4);
  });

  it.each(['42501', '54000', 'network'])('shares nothing and explains export refusal %s', async code => {
    setPlatform(os); app.roles = ['admin']; const share = vi.spyOn(shareHost, 'share');
    api.export.mockImplementation(async (_writer, _hat, _id, kind: string) => {
      if (kind === 'attendee') throw { code }; return { rows: [{ participationKind: kind }] };
    });
    const view = await mount(); await press(getExposed(view.container, 'Share all participants')); await flush();
    expect(share).not.toHaveBeenCalled(); expect(view.container.textContent).not.toContain('The action could not be completed.');
    expect(view.container.textContent).toContain(code === '42501' ? 'Your current access does not allow sharing participants.' : code === '54000' ? '10,000' : 'No participant list was shared. Try again.');
  });

  it('does not share an empty export or an old organization’s pending export', async () => {
    setPlatform(os); app.roles = ['admin']; const share = vi.spyOn(shareHost, 'share');
    api.export.mockResolvedValue({ rows: [] }); const view = await mount();
    await press(getExposed(view.container, 'Share all participants')); await flush();
    expect(view.container.textContent).toContain('Nobody has joined this action yet.'); expect(share).not.toHaveBeenCalled();
    let resolve!: (value: Record<string, unknown>) => void;
    api.export.mockImplementationOnce(() => new Promise<Record<string, unknown>>(done => { resolve = done; }));
    await press(getExposed(view.container, 'Share all participants'));
    app.org = 'org-2'; await view.rerender(h(CollectiveActionsScreen));
    await act(async () => resolve({ rows: [{ memberName: 'Old person' }] })); await flush();
    expect(share).not.toHaveBeenCalled(); expect(api.export).toHaveBeenCalledTimes(4);
  });
});

// #16006 (after #16550): the phone locks while the participants load, and the
// unlock builds the page again. The old request shares nothing; the page says so
// once, to the person who pressed, in the same organization and role only.
describe.each(platforms)('a participant list the phone lock interrupted on %s', os => {
  type Return = { shown?: boolean; person?: string; scope?: string; locked?: boolean; covered?: boolean };
  const front = { is: true, listeners: new Set<() => void>() };
  const navigation = { isFocused: () => front.is, addListener: (_event: string, listener: () => void) => { front.listeners.add(listener); return () => { front.listeners.delete(listener); }; } };
  // Another page over this one, such as the rights guide, or back from it.
  const turn = async (is: boolean) => { front.is = is; await act(async () => { for (const listener of [...front.listeners]) listener(); }); await flush(); };
  afterEach(() => { front.is = true; });
  type Exported = Awaited<ReturnType<typeof requestMobileCollectiveActionExport>>;
  // As the root and FeatureScreen.tsx build it: a lock is part of the page's key,
  // so the page is built anew behind the lock and once more on the unlock.
  function Route({ shown = true, person = 'member-1', scope = 'org-1 admin', locked = false, covered = false }: Return) {
    const { mode } = useApp();
    const kept = useKeptDrafts(person, shown ? mode : 'booting', shown ? scope : null);
    const cover = appCover({ deletionShown: false, privacyCovered: covered || !shown, locked, signingOut: false, pathname: '/feature/actions' });
    return h(AppCoverContext.Provider, { value: cover.windows }, h(NavigationContext.Provider, { value: navigation as never }, h(KeptDraftsContext.Provider, { value: kept }, shown ? h(CollectiveActionsPage, { key: String(locked) }) : null)));
  }
  const show = async (next: Return = {}) => {
    if (screen) await screen.rerender(h(Route, next)); else screen = await render(h(Route, next));
    await flush();
  };
  const words = () => screen!.container.textContent ?? '';
  const lines: Record<'en' | 'es', [string, string]> = { en: ['Share all participants', 'No participant list was shared. Try again.'], es: ['Compartir todos los participantes', 'No se compartió ninguna lista de participantes. Inténtalo de nuevo.'] };
  const rows = (kind: string): Exported => ({ actionTitle: 'Safer shifts', rows: [{ participationKind: kind, memberName: `Person ${kind}` }] });
  const start = async (language: 'en' | 'es' = 'en') => {
    setPlatform(os); app.language = language; app.roles = ['admin'];
    api.load.mockResolvedValue({ organizationId: app.org, actions: [action()], hasMore: false });
    const share = vi.spyOn(shareHost, 'share').mockResolvedValue(undefined);
    let answer: (value: Exported) => void = () => {};
    api.export.mockImplementation(async (_writer, _hat, _id, kind: string) => rows(kind));
    await show();
    return { share, slow: () => { api.export.mockImplementationOnce(() => new Promise<Exported>(done => { answer = done; })); },
      arrive: async () => { await act(async () => { answer(rows('signature')); }); await flush(); } };
  };

  it.each<['en' | 'es', string]>([['en', 'behind the lock'], ['es', 'behind the lock'], ['en', 'after the return'], ['es', 'after the return'], ['en', 'never']])('says once in %s that nothing was shared when the list arrives %s', async (language, when) => {
    const { share, slow, arrive } = await start(language);
    const [button, sentence] = lines[language];
    slow(); await press(getExposed(screen!.container, button)); await flush();
    await show({ shown: false });
    if (when === 'behind the lock') await arrive();
    await show();
    expect(words()).toContain(sentence);
    if (when === 'after the return') await arrive();
    expect(words()).toContain(sentence);
    expect(share).not.toHaveBeenCalled();
    // The next return is silent, and a new press shares one list.
    await show({ shown: false }); await show();
    expect(words()).not.toContain(sentence);
    await press(getExposed(screen!.container, button)); await flush();
    expect(share).toHaveBeenCalledTimes(1);
    expect(words()).not.toContain(sentence);
  });

  it.each<['en' | 'es', string]>([['en', 'behind the lock'], ['es', 'behind the lock'], ['en', 'after the unlock'], ['es', 'after the unlock']])('says nothing in %s until the app lock is opened, then once, when the list arrives %s', async (language, when) => {
    const { share, slow, arrive } = await start(language);
    const [button, sentence] = lines[language];
    slow(); await press(getExposed(screen!.container, button)); await flush();
    // Away, the session check, the page back behind the lock, then the unlock.
    await show({ shown: false, locked: true });
    await show({ locked: true, covered: true });
    await show({ locked: true });
    if (when === 'behind the lock') await arrive();
    expect(words()).not.toContain(sentence); expect(spoken).toEqual([]);
    await show({ covered: true });
    expect(words()).not.toContain(sentence); expect(spoken).toEqual([]);
    await show();
    if (when === 'after the unlock') await arrive();
    expect(words().split(sentence)).toHaveLength(2); expect(spoken).toEqual([sentence]);
    expect(share).not.toHaveBeenCalled();
    await show({ locked: true }); await show();
    expect(words()).not.toContain(sentence); expect(spoken).toEqual([sentence]);
    await press(getExposed(screen!.container, button)); await flush();
    expect(share).toHaveBeenCalledTimes(1);
  });

  it.each<['en' | 'es', number]>([['en', 1], ['es', 1], ['en', 2]])('waits in %s behind the rights guide through %i locks and says it once on the way back', async (language, locks) => {
    const { share, slow, arrive } = await start(language);
    const [button, sentence] = lines[language];
    slow(); await press(getExposed(screen!.container, button)); await flush();
    await turn(false);
    for (let lock = 0; lock < locks; lock += 1) { await show({ locked: true, covered: true }); await show({ locked: true }); await show(); }
    await arrive();
    expect(words()).not.toContain(sentence); expect(spoken).toEqual([]);
    await turn(true);
    expect(words().split(sentence)).toHaveLength(2); expect(spoken).toEqual([sentence]);
    await turn(false); await turn(true);
    expect(spoken).toEqual([sentence]);
    expect(share).not.toHaveBeenCalled();
  });

  it('draws and says it in the language of the return', async () => {
    const { slow, arrive } = await start();
    slow(); await press(getExposed(screen!.container, lines.en[0])); await flush();
    await turn(false); await show({ locked: true }); await show(); await arrive();
    app.language = 'es'; await show(); await turn(true);
    expect(words()).toContain(lines.es[1]); expect(spoken).toEqual([lines.es[1]]);
    app.language = 'en'; await show();
    expect(words()).toContain(lines.en[1]); expect(spoken).toEqual([lines.es[1]]);
  });

  it('draws the refusal of a long list with its limit and says only the plain outcome', async () => {
    await start();
    api.export.mockImplementation(async () => { throw { code: '54000' }; });
    await press(getExposed(screen!.container, lines.en[0])); await flush();
    expect(words()).toContain('10,000');
    expect(spoken).toEqual(['The action could not be completed.']);
    app.language = 'es'; await show();
    expect(words()).toContain('No se compartió ninguna lista de participantes.');
    expect(spoken).toHaveLength(1);
  });

  it('forgets it behind the rights guide when the right to share is gone', async () => {
    const { share, slow, arrive } = await start();
    slow(); await press(getExposed(screen!.container, lines.en[0])); await flush();
    await turn(false);
    app.orgRoles = []; app.chapterRoles = ['admin'];
    await show({ locked: true }); await show(); await arrive();
    app.orgRoles = null; app.chapterRoles = [];
    await show(); await turn(true);
    expect(words()).not.toContain(lines.en[1]); expect(spoken).toEqual([]);
    expect(share).not.toHaveBeenCalled();
  });

  // The rights guide, opened from this page, stands over it through the lock and the unlock.
  it.each(languages)('says nothing in %s while the rights guide is in front, then once on Back', async language => {
    const { share, slow, arrive } = await start(language);
    const [button, sentence] = lines[language];
    slow(); await press(getExposed(screen!.container, button)); await flush();
    nav.focused = false;
    await show({ shown: false, locked: true }); await show({ locked: true, covered: true }); await show({ locked: true });
    await show({ covered: true }); await show(); await arrive();
    expect(words()).not.toContain(sentence); expect(spoken).toEqual([]);
    nav.focused = true; await show();
    expect(words().split(sentence)).toHaveLength(2); expect(spoken).toEqual([sentence]);
    nav.focused = false; await show(); nav.focused = true; await show();
    expect(spoken).toEqual([sentence]);
    expect(share).not.toHaveBeenCalled();
  });

  it('drops the note under the rights guide when the right to share goes, and says nothing on Back', async () => {
    const { share, slow, arrive } = await start();
    slow(); await press(getExposed(screen!.container, lines.en[0])); await flush();
    nav.focused = false; app.orgRoles = []; app.chapterRoles = ['admin'];
    await show({ locked: true }); await show(); await arrive();
    app.orgRoles = null; app.chapterRoles = [];
    nav.focused = true; await show();
    expect(words()).not.toContain(lines.en[1]); expect(spoken).toEqual([]);
    expect(share).not.toHaveBeenCalled();
  });

  it('says nothing once the right to share for the organization is gone, nor when it comes back', async () => {
    const { share, slow, arrive } = await start();
    slow(); await press(getExposed(screen!.container, lines.en[0])); await flush();
    await show({ locked: true });
    // The same person, chapter and role name; the role is now the chapter's only.
    app.orgRoles = []; app.chapterRoles = ['admin'];
    await show({ locked: true, covered: true }); await show(); await arrive();
    expect(words()).not.toContain(lines.en[1]); expect(spoken).toEqual([]);
    app.orgRoles = null; app.chapterRoles = [];
    await show({ locked: true }); await show();
    expect(words()).not.toContain(lines.en[1]); expect(spoken).toEqual([]);
    expect(share).not.toHaveBeenCalled();
  });

  it.each<[string, Return]>([['another person', { person: 'member-2' }], ['another organization', { scope: 'org-2 admin' }], ['another role', { scope: 'org-1 campaign chair' }]])('says and shares nothing to %s after the unlock', async (_who, next) => {
    const { share, slow, arrive } = await start();
    slow(); await press(getExposed(screen!.container, lines.en[0])); await flush();
    await show({ shown: false }); await show(next); await arrive();
    expect(words()).not.toContain(lines.en[1]);
    expect(share).not.toHaveBeenCalled();
    await show({ shown: false }); await show();
    expect(words()).not.toContain(lines.en[1]);
  });

  it.each(['shared', 'still open in the share sheet', 'empty', 'refused'])('says nothing after a lock when the list was %s before it', async before => {
    const { share } = await start();
    if (before.startsWith('still')) share.mockImplementation(() => new Promise(() => {}));
    if (before === 'empty') api.export.mockResolvedValue({ rows: [] });
    if (before === 'refused') api.export.mockRejectedValue(new Error('offline'));
    await press(getExposed(screen!.container, lines.en[0])); await flush();
    expect(share).toHaveBeenCalledTimes(before === 'empty' || before === 'refused' ? 0 : 1);
    await show({ shown: false }); await show();
    expect(words()).not.toContain(lines.en[1]);
  });
});
