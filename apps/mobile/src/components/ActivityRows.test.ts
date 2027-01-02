// @vitest-environment jsdom
import { act, createContext, createElement, useContext, type ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { URL as NodeURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberNotification } from '../models/member';
import type { HatKey } from '../lib/hatFunctions';
import type { NotificationHistoryPage } from '../services/supabase';
import setbacks from '../../../../tests/fixtures/setback-notices.json';
import { ACCOMMODATION_NOTICE_COPY_KEY, ACCOMMODATION_NOTICE_DESTINATION, notificationDestination } from '../lib/notificationKinds';
import { activityRows, localizeActivityRow } from '../lib/activityRows';
import { nativeCatalogLabel } from '../lib/nativeUiCopy';
import { useSharedDemoVisit } from '../state/useSharedDemoVisit';
import NotificationsScreen from '../../app/notifications';
import { storedNoticeText as n } from '../lib/storedNoticeWords';

const mocks = vi.hoisted(() => ({
  notifications: [] as MemberNotification[],
  memberLanguage: undefined as 'en' | 'es' | undefined,
  sampleHat: null as HatKey | null,
  organizationID: 'org-1' as string | null,
  authorizedRoles: [] as string[],
  staffRoleChoices: [] as string[],
  chosenStaffRole: null as string | null,
  chapterMemberships: [] as { chapterID: string; organizationID: string | null }[],
  chapterRoles: [] as string[],
  organizationRoles: [] as string[],
  platform: 'ios' as 'ios' | 'android',
  liveSampleBackend: false,
  loadOlder: vi.fn<() => Promise<NotificationHistoryPage>>(),
  error: null as string | null,
  refreshing: false,
  refresh: vi.fn<(reason: 'user-refresh') => Promise<void>>(),
  demoVisit: null as { setNotificationRead: (id: string, read: boolean, previouslyRead: boolean) => void } | null,
  setRead: vi.fn<(id: string, read: boolean, options?: { silent?: boolean; previouslyRead?: boolean }) => Promise<void>>(),
  select: vi.fn(async () => {}),
  push: vi.fn(),
  rpc: vi.fn(),
  focused: true,
  ownsAccount: true,
  // The cover: AppProvider draws the page anew under it and gives the chapter only without it.
  covered: false,
  chapterID: 'cedar',
  pull: undefined as (() => void) | undefined,
}));

type HostProps = { children?: ReactNode; accessibilityLabel?: string; disabled?: boolean; onPress?: () => void };
const VisitContext = createContext<ReturnType<typeof useSharedDemoVisit>>(null);
vi.mock('react-native', () => {
  const View = ({ children, accessibilityLabel }: HostProps) => createElement('div', { 'aria-label': accessibilityLabel }, children);
  return {
    View, Text: View, ActivityIndicator: () => createElement('i', { 'data-spinner': true }), useWindowDimensions: () => ({ fontScale: 1 }),
    Pressable: ({ children, accessibilityLabel, disabled, onPress }: HostProps) =>
      createElement('button', { 'aria-label': accessibilityLabel, disabled, onClick: onPress }, children),
    Platform: {
      get OS() { return mocks.platform; },
      select: (options: { ios: string; android: string }) => options[mocks.platform],
    },
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1 },
  };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ Redirect: () => null, useIsFocused: () => mocks.focused, useRouter: () => ({ push: mocks.push }) }));
vi.mock('../services/supabase', () => ({ loadEarlierMemberNotifications: mocks.loadOlder, getSupabaseClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: mocks.select } }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  dashboard: mocks.covered ? null : { member: { id: 'offline-member', language: 'en', chapterID: mocks.chapterID }, notifications: mocks.notifications },
  privacyCovered: mocks.covered, notificationHistoryScope: `scope ${mocks.covered}`,
  chapterRoles: mocks.chapterRoles, organizationRoles: mocks.organizationRoles, chapterMemberships: mocks.chapterMemberships,
  session: { user: { id: 'offline-member' } }, liveSampleBackend: mocks.liveSampleBackend,
  captureAccountSessionGuard: () => () => mocks.ownsAccount,
  memberLanguage: mocks.memberLanguage,
  error: mocks.error, refreshing: mocks.refreshing, refresh: mocks.refresh,
  mode: 'authenticated', authorizedRoles: mocks.authorizedRoles, staffRoleChoices: mocks.staffRoleChoices, chosenStaffRole: mocks.chosenStaffRole, organizationID: mocks.organizationID, sampleHat: mocks.sampleHat, sharedDemoVisit: useContext(VisitContext), setNotificationRead: mocks.setRead,
}) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('./PinnedHeader', () => ({
  PinnedHeaderScreen: ({ children }: HostProps) => createElement('main', null, children),
  useScreenNameAlreadySpoken: () => ({ duplicate: true, hiddenProps: {} }),
}));
vi.mock('./ui', () => {
  const Wrapper = ({ children }: HostProps) => createElement('div', null, children);
  return {
    Body: Wrapper, Card: Wrapper, Group: Wrapper, GroupRow: Wrapper, Notice: Wrapper,
    Screen: ({ children, onRefresh }: HostProps & { onRefresh?: () => void }) => { mocks.pull = onRefresh; return createElement('div', null, children); },
    StateMessage: ({ title, body, action }: { title: string; body: string; action?: ReactNode }) =>
      createElement('div', null, title, body, action),
    Button: ({ label, disabled, onPress }: HostProps & { label: string }) =>
      createElement('button', { 'aria-label': label, disabled, onClick: onPress }, label),
  };
});

// Two separately dated records with the exact copy in the retained iPhone
// updates.json tree. IDs are local fixtures; no hosted data is read or changed.
const result: MemberNotification = {
  id: 'ballot-result-sep24', kind: 'votes', title: 'Vote results are in',
  body: 'Results are available for a recent vote. Open Voice to see them.',
  createdAt: '2026-09-24T10:15:00-04:00', readAt: null, href: '/feature/voting',
};
const older: MemberNotification = { ...result, id: 'ballot-result-sep1', createdAt: '2026-09-01T00:30:00-04:00' };
const workloadReminderCases: readonly (readonly ['en' | 'es', string, string, number])[] = [
  ['en', 'Workload reminder', 'You scheduled this reminder to log your workload. Open Workplace log to add an entry.', 1],
  ['es', 'Recordatorio de carga de trabajo', 'Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro del centro de trabajo para añadir una entrada.', 2],
];

// Run the actual provider callback: a fake setRead would miss its per-ID
// haptics. Only native feedback and the backend write are replaced here.
const providerSource = readFileSync(new NodeURL('../state/AppProvider.tsx', import.meta.url), 'utf8');
const providerTree = ts.createSourceFile('AppProvider.tsx', providerSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let readCallback = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(providerTree) === 'setNotificationRead'
    && node.initializer && ts.isCallExpression(node.initializer)) {
    readCallback = node.initializer.arguments[0]!.getText(providerTree);
  }
  ts.forEachChild(node, visit);
}
visit(providerTree);
function providerRead(mode: 'preview' | 'authenticated' = 'preview') {
  type Dashboard = { member: { id: string }; notifications: MemberNotification[] };
  return runInNewContext(ts.transpile(`(${readCallback})`, { target: ts.ScriptTarget.ES2022 }), {
    get dashboard() { return { notifications: mocks.notifications }; },
    mode, session: { user: { id: 'offline-member' } }, sampleHat: null, sharedDemoVisit: null,
    haptics: { select: mocks.select },
    captureSessionWriter: () => ({ userId: 'offline-member', check: async () => 'current' }),
    captureAccountSessionGuard: () => () => true,
    currentReadChapter: () => 'chapter-a', profileSaveOwnership: { current: { owner: { scope: 'chapter-a' } } },
    providerMounted: { current: true },
    setDashboard: (update: (current: Dashboard) => Dashboard | null) => {
      mocks.notifications = update({ member: { id: 'offline-member' }, notifications: mocks.notifications })?.notifications ?? [];
    },
    setNotificationReadState: async (_writer: unknown, _userID: string, id: string, read: boolean) => {
      const item = mocks.notifications.find(item => item.id === id);
      if (!item) throw new Error('unavailable');
      return { ...item, readAt: read ? '2026-10-17T12:00:00-04:00' : null };
    },
  }) as (id: string, read: boolean, options?: { silent?: boolean; previouslyRead?: boolean }) => Promise<void>;
}
let root: Root;
let container: HTMLDivElement;
function DemoActivity() {
  const visit = useSharedDemoVisit('authenticated', 'demo-member', mocks.sampleHat);
  mocks.demoVisit = visit;
  return createElement(VisitContext.Provider, { value: visit }, createElement(NotificationsScreen));
}
async function render(demo = false) {
  await act(async () => { root.render(demo ? createElement(DemoActivity) : createElement(NotificationsScreen)); });
}
function buttons(prefix: string) {
  return [...container.querySelectorAll<HTMLButtonElement>('button')]
    .filter(node => node.getAttribute('aria-label')?.startsWith(prefix));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mocks.memberLanguage = undefined;
  mocks.sampleHat = null;
  mocks.organizationID = 'org-1';
  mocks.authorizedRoles = [];
  mocks.chapterRoles = [];
  mocks.organizationRoles = [];
  mocks.platform = 'ios';
  mocks.liveSampleBackend = false;
  mocks.loadOlder.mockReset();
  mocks.error = null;
  mocks.refreshing = false;
  mocks.refresh.mockReset().mockResolvedValue(undefined);
  mocks.demoVisit = null;
  mocks.notifications = [result, older];
  mocks.push.mockClear();
  mocks.rpc.mockReset();
  mocks.focused = true;
  Object.assign(mocks, { covered: false, chapterID: 'cedar', pull: undefined });
  mocks.ownsAccount = true;
  mocks.select.mockClear();
  mocks.setRead.mockReset().mockImplementation(providerRead());
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

it.each<['ios' | 'android', 'en' | 'es']>([
  ['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es'],
])('routes a Birch queue notice by current Cedar access on %s in %s', async (platform, language) => {
  mocks.platform = platform;
  mocks.memberLanguage = language;
  const copyKey = 'case.queue.new.other_chapter';
  const title = 'A new issue is in another campaign';
  mocks.notifications = [{ ...result, id: 'birch', kind: 'cases', copyKey, title,
    body: 'The Issue queue lists it while that campaign is open.',
    href: notificationDestination('cases', copyKey) ?? undefined }];
  mocks.authorizedRoles = ['coordinator'];
  async function open(expected: string) {
    await render();
    const label = language === 'es' ? 'Hay un asunto nuevo en otra campaña' : title;
    const prefix = language === 'es' ? 'Abrir novedad: ' : 'Open update: ';
    const button = buttons(label + ',')[0] ?? buttons(prefix + label + ',')[0];
    mocks.push.mockClear();
    await act(async () => { button!.click(); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(expected);
  }
  await open('/work');
  mocks.organizationRoles = ['coordinator'];
  await open('/feature/coordinator');
  mocks.organizationRoles = [];
  mocks.chapterRoles = ['coordinator'];
  await open('/feature/coordinator');
  mocks.chapterRoles = ['steward'];
  await open('/work');
});

// #16124: the notice of a new case was worded for the chapter that was open when
// it was sent. The website words it by the one that is open now; so do the phones.
describe.each<['ios' | 'android', 'en' | 'es']>([
  ['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es'],
])('the words of a new issue on %s in %s (#16124)', (platform, language) => {
  type Words = 'queue' | 'queueAway' | 'waiting' | 'waitingAway';
  const words: Record<Words, Record<'en' | 'es', readonly [string, string]>> = {
    queue: { en: ['A new issue is in your Issue queue', 'Open the Issue queue to see it.'], es: ['Hay un asunto nuevo en tu Cola de asuntos', 'Abre la Cola de asuntos para verlo.'] },
    queueAway: { en: ['A new issue is in another campaign', 'The Issue queue lists it while that campaign is open.'], es: ['Hay un asunto nuevo en otra campaña', 'La Cola de asuntos lo muestra cuando esa campaña está abierta.'] },
    waiting: { en: ['A new issue is waiting for a committee member', 'Open the Committee desk to see it.'], es: ['Un asunto nuevo todavía no tiene un miembro del comité a cargo', 'Abre el Escritorio del comité para verlo.'] },
    waitingAway: { en: ['A new issue is waiting in another campaign', 'Look on the Committee desk. Some issues show only while that campaign is open.'], es: ['Un asunto nuevo espera en otra campaña', 'Búscalo en el Escritorio del comité. Algunos asuntos solo se ven con esa campaña abierta.'] },
  };
  const keyOf: Record<Words, string> = { queue: 'case.queue.new', queueAway: 'case.queue.new.other_chapter', waiting: 'case.waiting.new', waitingAway: 'case.waiting.new.other_chapter' };
  const notice = (stored: Words, storedIn: 'en' | 'es', sourceChapterID?: string, id = 'new-case'): MemberNotification => {
    const [title, body] = words[stored][storedIn];
    return { ...result, id, kind: 'cases', copyKey: keyOf[stored], title, body, href: notificationDestination('cases', keyOf[stored]) ?? undefined, ...(sourceChapterID ? { sourceChapterID } : {}) };
  };
  const every: readonly Words[] = ['queue', 'queueAway', 'waiting', 'waitingAway'];
  const languages: readonly ('en' | 'es')[] = ['en', 'es'];
  const shown = () => every.filter((key) => buttons('').some((button) => button.getAttribute('aria-label')?.includes(words[key][language][0]))
    && document.body.textContent?.includes(words[key][language][1]));
  beforeEach(() => { mocks.platform = platform; mocks.memberLanguage = language; mocks.chapterID = 'cedar';
    // One person in two organizations; Cedar and Birch belong to the one that is open.
    mocks.chapterMemberships = [{ chapterID: 'cedar', organizationID: 'org-1' }, { chapterID: 'birch', organizationID: 'org-1' }, { chapterID: 'alder', organizationID: 'org-2' }];
  });
  afterEach(() => { mocks.chapterMemberships = []; });

  it.each<[string, Words, string, boolean, Words]>([
    ['a queue notice, its campaign open now', 'queueAway', 'cedar', false, 'queue'],
    ['a queue notice of another campaign, for a campaign lead', 'queue', 'birch', true, 'queueAway'],
    ['a queue notice of another campaign, for somebody else', 'queue', 'birch', false, 'queueAway'],
    ['a waiting issue, its campaign open now', 'waitingAway', 'cedar', false, 'waiting'],
    ['a waiting issue of another campaign, a campaign lead too', 'waiting', 'birch', true, 'waitingAway'],
    ['a waiting issue of another campaign, worded so already', 'waitingAway', 'birch', false, 'waitingAway'],
  ])('%s', async (_name, stored, chapter, coordinator, expected) => {
    if (coordinator) { mocks.authorizedRoles = ['coordinator']; mocks.chapterRoles = ['coordinator']; }
    for (const storedIn of languages) {
      mocks.notifications = [notice(stored, storedIn, chapter)];
      await render();
      expect([storedIn, shown()]).toEqual([storedIn, [expected]]);
    }
  });

  const pressed = async (stored: Words) => {
    mocks.push.mockClear();
    await act(async () => { buttons('').find((button) => button.getAttribute('aria-label')?.includes(words[stored][language][0]))!.click(); });
    return mocks.push.mock.calls.map((call: readonly unknown[]) => String(call[0]));
  };
  const coordinator = () => { mocks.authorizedRoles = ['coordinator']; mocks.organizationRoles = ['coordinator']; };

  // The Case queue lists the cases of the chapter that is open, as on the website.
  it.each<[Words]>([['queue'], ['queueAway']])('1. leads a campaign lead to no queue while another campaign is open (%s)', async (stored) => {
    coordinator();
    mocks.notifications = [notice(stored, language, 'birch')];
    await render();
    expect(shown()).toEqual(['queueAway']);
    expect(await pressed('queueAway')).toEqual([]);
  });

  it.each<[Words]>([['queue'], ['queueAway']])('1b. leads a campaign lead to the Issue queue once the issue\'s campaign is open (%s)', async (stored) => {
    coordinator();
    mocks.chapterID = 'birch';
    mocks.notifications = [notice(stored, language, 'birch')];
    await render();
    expect(shown()).toEqual(['queue']);
    expect(await pressed('queue')).toEqual(['/feature/coordinator']);
  });

  it.each<[Words, Words]>([['queue', 'queueAway'], ['queueAway', 'queueAway'], ['waiting', 'waiting'], ['waitingAway', 'waitingAway']])('2. opens nothing of this organization for an issue of another one (%s, shown as %s)', async (stored, expected) => {
    coordinator();
    mocks.notifications = [notice(stored, language, 'alder')];
    await render();
    expect(shown()).toEqual([expected]);
    expect(await pressed(expected)).toEqual([]);
  });

  // A coordinator of the whole organization need not be a member of the case's chapter.
  it.each<[Words, Words, string[]]>([
    ['queue', 'queueAway', []], ['queueAway', 'queueAway', []], ['waiting', 'waiting', ['/feature/steward-caseload']], ['waitingAway', 'waitingAway', ['/work']],
  ])('3. keeps a waiting issue as sent when the phone cannot tell the organization, and leads to no queue without the issue (%s, shown as %s)', async (stored, expected, opens) => {
    coordinator();
    for (const place of [{}, { organizationID: null }, { chapterMemberships: [{ chapterID: 'elsewhere', organizationID: null }] }]) {
      Object.assign(mocks, place);
      mocks.notifications = [notice(stored, language, 'elsewhere')];
      await render();
      expect([place, shown()]).toEqual([place, [expected]]);
      expect(await pressed(expected)).toEqual(opens);
    }
  });

  it('does not count an issue of another organization with one it cannot place', async () => {
    coordinator();
    mocks.notifications = [notice('waitingAway', language, 'alder', 'other'), notice('waitingAway', language, 'elsewhere', 'unknown')];
    await render();
    expect(document.body.textContent).not.toContain(language === 'es' ? '2 novedades' : '2 updates');
  });

  it('words it anew once the person opens its organization', async () => {
    mocks.notifications = [notice('waitingAway', language, 'alder')];
    await render();
    expect(shown()).toEqual(['waitingAway']);
    Object.assign(mocks, { chapterID: 'alder', organizationID: 'org-2' });
    await render();
    expect(shown()).toEqual(['waiting']);
  });

  it('opens the list the shown words name', async () => {
    mocks.authorizedRoles = ['steward'];
    mocks.notifications = [notice('waitingAway', 'en', 'cedar')];
    await render();
    mocks.push.mockClear();
    await act(async () => { buttons('').find((button) => button.getAttribute('aria-label')?.includes(words.waiting[language][0]))!.click(); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/feature/steward-caseload');
  });

  it('counts two of them in one row when they now say the same', async () => {
    mocks.notifications = [notice('waitingAway', 'es', 'cedar', 'one'), notice('waiting', 'en', 'cedar', 'two')];
    await render();
    expect(document.body.textContent).toContain(language === 'es' ? '2 novedades' : '2 updates');
    expect(shown()).toEqual(['waiting']);
  });

  it('leaves the words when the campaign is not known, or when they are not ours', async () => {
    mocks.notifications = [notice('queueAway', language)];
    await render();
    expect(shown()).toEqual(['queueAway']);
    mocks.notifications = [{ ...notice('queueAway', language, 'cedar'), body: 'Something else.' }];
    await render();
    expect(document.body.textContent).toContain('Something else.');
    expect(buttons('').some((button) => button.getAttribute('aria-label')?.includes(words.queue[language][0]))).toBe(false);
  });
});

it('retains a read acknowledgement made while the first older page is loading', async () => {
  mocks.liveSampleBackend = true;
  const boundary = { ...result, id: 'boundary', title: 'Boundary update', kind: 'general', href: undefined };
  const recent = Array.from({ length: 199 }, (_, index) => ({
    ...result, id: `recent-${index}`, readAt: result.createdAt,
  }));
  mocks.notifications = [...recent, boundary];
  let complete!: (page: NotificationHistoryPage) => void;
  mocks.loadOlder.mockImplementation(() => new Promise(resolve => { complete = resolve; }));

  await render();
  await act(async () => { buttons('Load older updates')[0]!.click(); });
  await act(async () => { buttons('Mark Boundary update read')[0]!.click(); });
  await act(async () => { complete({ notifications: [older], earlierCursor: null }); });
  mocks.notifications = [{ ...recent[0]!, id: 'newest' }, ...recent];
  await render();

  expect(buttons('Mark Boundary update unread')).toHaveLength(1);
  expect(buttons('Mark Boundary update read')).toHaveLength(0);
});

it.each<['en' | 'es', string, string, string]>([
  ['en', 'Notifications could not be refreshed', 'Try again', 'You’re all caught up'],
  ['es', 'No se pudieron actualizar las notificaciones', 'Inténtalo de nuevo', 'Estás al día'],
])('recovers Activity from a failed refresh with a cached empty list (%s)', async (language, failed, retry, empty) => {
  mocks.memberLanguage = language;
  mocks.sampleHat = 'steward';
  mocks.notifications = [];
  await render();
  expect(container.textContent).toContain(empty);

  mocks.error = 'Your worker workspace could not be loaded securely. Check your connection and try again.';
  await render();
  expect(container.textContent).toContain(failed);
  expect(container.textContent).not.toContain(empty);
  mocks.refresh.mockImplementation(async () => {
    mocks.error = null;
    mocks.refreshing = true;
  });
  await act(async () => { buttons(retry)[0]?.click(); });
  expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith('user-refresh');
  await render();
  expect(container.textContent).not.toContain(empty);

  mocks.refreshing = false;
  await render();
  expect(container.textContent).toContain(empty);
  expect(container.textContent).not.toContain(failed);
});

describe('Activity row identity', () => {
  it.each(workloadReminderCases)('names the native Workplace log in %s reminders', async (language, title, body, count) => {
    mocks.memberLanguage = language;
    const storedBody = 'You scheduled this reminder to log your workload. Open Workplace log to add an entry.';
    const reminder: MemberNotification = {
      id: 'workload', kind: 'workload', title: 'Workload reminder',
      body: storedBody,
      createdAt: result.createdAt, readAt: null, href: '/work',
    };
    const spanishNotice: MemberNotification = {
      ...reminder, id: 'spanish-workload', title: 'Recordatorio de carga de trabajo',
      body: 'Programaste este recordatorio para registrar tu carga de trabajo. Abre Registro de carga para añadir una entrada.',
    };
    mocks.notifications = [reminder, spanishNotice,
      { ...reminder, id: 'receipt', title: 'Workplace log received', body: 'Your workload log receipt is #1a2b3c4d.' },
      { ...reminder, id: 'authored', kind: 'general', title: 'Campaign follow-up' }];
    await render();

    expect(buttons(`${title},`).filter(button => button.getAttribute('aria-label')?.includes(body))).toHaveLength(count);
    expect(container.textContent).toContain('Abre Registro del centro de trabajo para añadir una entrada.');
    expect(container.textContent).not.toContain(spanishNotice.body);
    expect(container.textContent).toContain('Your workload log receipt is #1a2b3c4d.');
    expect(buttons('Campaign follow-up,')[0]?.getAttribute('aria-label')).toContain(reminder.body);
    expect(mocks.notifications[0]?.body).toBe(storedBody);
  });

  it('shows the evidence-shaped vote notices once with their count and date range', async () => {
    await render();
    expect(buttons('Mark Vote results are in read')).toHaveLength(1);
    expect(container.textContent).toContain('2 updates');
    expect(container.textContent).toContain('Open Voting to see them.');
    expect(container.textContent?.replaceAll('\u00a0', ' ')).toContain('Sep 1');
    expect(container.textContent?.replaceAll('\u00a0', ' ')).toContain('Sep 24');
    expect(buttons('Vote results are in, unread')[0]?.getAttribute('aria-label')).toContain('2 updates');
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'A poll has closed', 'View available poll results in Be heard on the Union Ground website.', 'Vote results are in'],
    ['es', 'Se cerró una encuesta', 'Consulta los resultados disponibles en Hazte oír, en el sitio web de Union Ground.', 'Los resultados de la votación ya están disponibles'],
  ])('keeps meeting poll updates readable without a Votes link in %s', async (language, title, body, ballotTitle) => {
    mocks.memberLanguage = language;
    mocks.notifications = [
      result,
      { ...result, id: 'poll-en', title: 'Poll results are ready',
        body: 'A poll you voted in has closed. Open the app to see the results.' },
      { ...result, id: 'poll-es-legacy', title: 'Los resultados de la votación están listos',
        body: 'Una votación en la que participaste cerró. Abre la app para ver los resultados.' },
      { ...result, id: 'poll-es', title: 'Ya están disponibles los resultados de la encuesta',
        body: 'Una encuesta en la que participaste cerró. Abre la app para ver los resultados.' },
    ];
    await render();
    expect(container.textContent?.split(body)).toHaveLength(4);
    expect(buttons(`${title},`)).toHaveLength(0);
    expect(buttons(`${ballotTitle},`)).toHaveLength(1);
  });

  it.each<['en' | 'es', string, string, string, string, string, string]>([
    ['en', 'Avery booked time with you', 'Open your Committee desk to see your schedule.', 'This update is for the committee schedule.', 'One-on-one confirmed', 'Your one-on-one is booked. Open One-on-ones for the details.', 'Mark Avery booked time with you read'],
    ['es', 'Avery reservó tiempo contigo', 'Abre el Escritorio del comité para ver tu agenda.', 'Este aviso corresponde a tu agenda de miembro del comité.', 'Reunión individual confirmada', 'Tu reunión individual quedó reservada. Abre Reuniones individuales para ver los detalles.', 'Marcar Avery reservó tiempo contigo como leída'],
  ])('keeps staff one-on-one updates readable and worker one-on-ones tappable in %s', async (language, staffTitle, oldBody, newBody, memberTitle, memberBody, markReadLabel) => {
    mocks.memberLanguage = language;
    const appointments = { kind: 'appointments', createdAt: result.createdAt, readAt: null };
    const [reminderTitle, reminderBody] = language === 'es'
      ? ['Reunión individual de trabajador en breve', 'Una reunión individual de tu agenda de miembro del comité comienza dentro de una hora.']
      : ['Worker one-on-one soon', 'A one-on-one on your committee member schedule starts within the hour.'];
    mocks.notifications = [
      // Older rows without a copy key still receive the kind-based fallback href.
      { ...appointments, id: 'staff', title: staffTitle, body: oldBody, href: notificationDestination('appointments') ?? undefined },
      { ...appointments, id: 'staff-reminder', title: reminderTitle, body: reminderBody, href: notificationDestination('appointments') ?? undefined },
      { ...appointments, id: 'member', title: memberTitle, body: memberBody, href: notificationDestination('appointments', 'appointment.booked') ?? undefined },
    ];
    await render();
    expect(container.textContent).toContain(staffTitle);
    expect(container.textContent).toContain(newBody);
    expect(container.textContent).not.toContain(oldBody);
    expect(buttons(`${staffTitle},`)).toHaveLength(0);
    expect(container.textContent).toContain(reminderBody);
    expect(buttons(`${reminderTitle},`)).toHaveLength(0);
    await act(async () => { buttons(markReadLabel)[0]!.click(); });
    expect(mocks.setRead).toHaveBeenCalledWith('staff', true, { silent: true, previouslyRead: false });
    expect(mocks.push).not.toHaveBeenCalled();
    expect(buttons(`${memberTitle},`)[0]?.getAttribute('aria-label')).toContain(memberBody);
    await act(async () => { buttons(`${memberTitle},`)[0]!.click(); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/feature/appointments');
  });

  it.each<['en' | 'es', string, string, string, string, string, string]>([
    ['en', 'Ari wrote about a task you are on', 'Casey wrote about a task you are on', 'Open Tasks to read the private conversation.',
      'Open Messages to view your task conversations.', 'A private task conversation has an update.', 'Mark Casey wrote about a task you are on read'],
    ['es', 'Ari escribió sobre una tarea tuya', 'Casey escribió sobre una tarea tuya', 'Abre Tareas para leer la conversación privada.',
      'Abre Mensajes para ver tus conversaciones de tareas.', 'Hay novedades en una conversación privada de tareas.', 'Marcar Casey escribió sobre una tarea tuya como leída'],
  ])('names Messages only for task notices that open task conversations in %s', async (language, linkedTitle, olderTitle, oldBody, direction, plainBody, markReadLabel) => {
    mocks.memberLanguage = language;
    const taskNotice = { kind: 'tasks', body: oldBody, createdAt: result.createdAt, readAt: null };
    mocks.notifications = [
      { ...taskNotice, id: 'linked-task', title: linkedTitle, href: notificationDestination('tasks', 'task.message') ?? undefined },
      { ...taskNotice, id: 'older-task', title: olderTitle, href: notificationDestination('tasks') ?? undefined },
      { ...taskNotice, id: 'unrelated-task', title: 'Staff update', body: oldBody + ' More context.' },
    ];
    await render();
    expect(container.textContent).toContain(plainBody);
    expect(container.textContent).toContain(oldBody + ' More context.');
    expect(buttons(`${olderTitle},`)).toHaveLength(0);
    await act(async () => { buttons(markReadLabel)[0]!.click(); });
    expect(mocks.setRead).toHaveBeenCalledWith('older-task', true, { silent: true, previouslyRead: false });
    expect(mocks.push).not.toHaveBeenCalled();
    const linked = buttons(`${linkedTitle},`)[0]!;
    expect(linked.getAttribute('aria-label')).toContain(direction);
    expect(linked.getAttribute('aria-label')).not.toContain(oldBody);
    await act(async () => { linked.click(); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/messages?show=tasks');
  });

  it('renames a loaded task conversation notice when the demo reader switches to Spanish', async () => {
    const englishTitle = 'María Chen wrote about a task you are on';
    const spanishTitle = 'María Chen escribió sobre una tarea tuya';
    const body = 'Open Tasks to read the private conversation.';
    const notice = { ...result, kind: 'tasks', title: englishTitle, body };
    mocks.sampleHat = 'member';
    mocks.memberLanguage = 'en';
    mocks.notifications = [
      { ...notice, id: 'task-notice', href: notificationDestination('tasks', 'task.message') ?? undefined },
      { ...notice, id: 'authored', title: 'Ari wrote about a task you are on', body: `${body} More context.`, href: undefined },
    ];
    await render(true);
    expect(buttons(`${englishTitle},`)).toHaveLength(1);

    mocks.memberLanguage = 'es';
    await render(true);
    expect(container.textContent).toContain(spanishTitle);
    expect(container.textContent).not.toContain(englishTitle);
    expect(container.textContent).toContain('Ari wrote about a task you are on');
    await act(async () => { buttons(`${spanishTitle},`)[0]!.click(); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/messages?show=tasks');
  });

  it('shows stored task assignments, comments and watched updates in the selected demo language', async () => {
    const task = { ...result, kind: 'tasks', href: '/work' };
    mocks.sampleHat = 'steward';
    mocks.liveSampleBackend = true;
    mocks.memberLanguage = 'en';
    mocks.notifications = [
      { ...task, id: 'assignment', title: n('Megan Santiago assigned you a task'), body: n('Open Tasks to see what is on your list.') },
      { ...task, id: 'comment', title: n('New task comment'), body: n('Linh Truong added an update to a task you follow.') },
      { ...task, id: 'watched', title: n('A task you watch changed'), body: n('A task you watch was updated. Open Chapter Work for the details.'), readAt: task.createdAt },
      { ...task, id: 'spanish-assignment', title: n('Noah Bourque te asignó una tarea'), body: n('Abre Tareas para ver tu lista.') },
      { ...task, id: 'spanish-comment', title: n('Nuevo comentario de tarea'), body: n('María Chen agregó una actualización a una tarea que sigues.') },
      { ...task, id: 'spanish-watched', title: n('Cambió una tarea que sigues'), body: n('Se actualizó una tarea que sigues. Abre Trabajo de Capítulo para ver los detalles.') },
      { ...task, id: 'authored', title: n('New task comment'), body: n('I moved the meeting to Friday.') },
      { ...task, id: 'other-kind', kind: 'general', title: n('Elena Ruiz assigned you a task'), body: n('Open Tasks to see what is on your list.') },
    ];
    await render(true);
    expect(buttons(n('Megan Santiago assigned you a task,'))).toHaveLength(1);
    expect(container.textContent).toContain(n('A task you watch changed'));

    mocks.memberLanguage = 'es';
    await render(true);
    expect(buttons(n('Megan Santiago te asignó una tarea,'))).toHaveLength(1);
    expect(buttons(n('Megan Santiago te asignó una tarea,'))[0]?.getAttribute('aria-label')).toContain(n('Abre Tareas para ver tu lista.'));
    expect(buttons(n('Noah Bourque te asignó una tarea,'))).toHaveLength(1);
    expect(container.textContent).toContain(n('Linh Truong agregó una actualización a una tarea que sigues.'));
    expect(container.textContent).toContain(n('María Chen agregó una actualización a una tarea que sigues.'));
    expect(container.textContent).toContain(n('Cambió una tarea que sigues'));
    expect([...container.querySelectorAll('[aria-label]')].some(node =>
      node.getAttribute('aria-label')?.includes(n('Se actualizó una tarea que sigues.')))).toBe(true);
    expect(container.textContent).not.toMatch(/Megan Santiago assigned|Linh Truong added|A task you watch changed/);
    expect(container.textContent).toContain(n('I moved the meeting to Friday.'));
    expect(container.textContent).toContain(n('Elena Ruiz assigned you a task'));
    await act(async () => { buttons(n('Megan Santiago te asignó una tarea,'))[0]!.click(); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/work');
    expect(mocks.setRead).toHaveBeenCalledWith('assignment', true, { silent: true, previouslyRead: false });

    mocks.memberLanguage = 'en';
    await render(true);
    expect(buttons(n('Noah Bourque assigned you a task,'))).toHaveLength(1);
    expect(container.textContent).toContain(n('María Chen added an update to a task you follow.'));
  });

  it('renders known system notices and grouped counts in Spanish while keeping authored text', async () => {
    mocks.memberLanguage = 'es';
    mocks.notifications = [
      result, older,
      { ...result, id: 'new-ballot', title: 'Voting is open',
        body: 'A new vote is open. Open Voting to cast your vote.' },
      { ...result, id: 'old-spanish-ballot', title: 'Resultados de la votación',
        body: 'Ya están los resultados de una votación reciente. Abre Voz para verlos.' },
      { ...result, id: 'appointment', kind: 'appointments', title: 'One-on-one coming up',
        body: 'You have a one-on-one within the next day. Open One-on-ones for the details.', href: '/feature/appointments' },
      { ...result, id: 'new-message', kind: 'messages', title: 'New message', body: 'You have a new message in Union Ground.' },
      { ...result, id: 'form', kind: 'forms', title: 'Form approved',
        body: 'Safety intake — reviewed and approved by your committee member. Your Union Ground official filing copy is ready to download.' },
      { ...result, id: 'authored', kind: 'general', title: 'New message', body: 'The picnic is still on.' },
    ];
    await render();
    for (const text of ['Reunión individual próxima', 'Abre Reuniones individuales para ver los detalles.', 'Nuevo mensaje',
      'Tienes un mensaje nuevo en Union Ground.', 'Formulario aprobado', 'Safety intake',
      'Los resultados de la votación ya están disponibles', 'Abre Votaciones para verlos.',
      'Hay una nueva votación abierta. Abre Votaciones para emitir tu voto.',
      'Ya están los resultados de una votación reciente. Abre Votaciones para verlos.', '2 novedades', 'The picnic is still on.']) {
      expect(container.textContent).toContain(text);
    }
    expect(container.textContent).not.toMatch(/One-on-one coming up|within the next day|Form approved|official filing copy|Vote results are in|2 updates/);
    expect(buttons('Reunión individual próxima, sin leer')).toHaveLength(1);
    expect(buttons('New message, sin leer, The picnic is still on.')).toHaveLength(1);
  });

  it('localizes stored message notices for the demo reader while keeping their read targets', async () => {
    const message = { ...result, kind: 'general', href: undefined, title: n('New message from your steward'), body: n('Open Messages to read it.') };
    mocks.sampleHat = 'member';
    mocks.liveSampleBackend = true;
    mocks.memberLanguage = 'en';
    mocks.notifications = [
      { ...message, id: 'steward-message' },
      { ...message, id: 'message-reminder', title: n('Message reminder'), body: n('Open Messages to review your reminder.'), readAt: message.createdAt },
      { ...message, id: 'authored', title: n('Message reminder'), body: n('The meeting moved to Thursday.') },
      { ...message, id: 'other-kind', kind: 'events' },
    ];
    await render(true);
    expect(container.textContent).toContain(n('New message from your steward'));
    expect(container.textContent).toContain(n('Message reminder'));

    mocks.memberLanguage = 'es';
    await render(true);
    expect(container.textContent).toContain('Nuevo mensaje de tu miembro del comité');
    expect(container.textContent).toContain(n('Abre Mensajes para leerlo.'));
    expect(container.querySelector(n('[aria-label^="Recordatorio de mensaje, Abre Mensajes para ver tu recordatorio."]'))).toBeTruthy();
    expect(container.textContent).toContain(n('Message reminder'));
    expect(container.textContent).toContain(n('The meeting moved to Thursday.'));
    expect(container.textContent).toContain(n('New message from your steward'));
    await act(async () => { buttons(`Marcar ${'Nuevo mensaje de tu miembro del comité'} como leída,`)[0]!.click(); });
    expect(mocks.setRead).toHaveBeenCalledExactlyOnceWith('steward-message', true, { silent: true, previouslyRead: false });
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('localizes the stored committee member backup notice for the demo reader while keeping its read target', async () => {
    const backup = {
      ...result, kind: 'cases', href: undefined, title: n('A member needs steward backup'),
      body: n('A member just requested steward support. Open your steward desk to respond.'),
    };
    mocks.sampleHat = 'steward';
    mocks.liveSampleBackend = true;
    mocks.memberLanguage = 'en';
    mocks.notifications = [
      { ...backup, id: 'steward-backup' },
      { ...backup, id: 'authored', body: n('Rosa asked for backup at the Thursday meeting.'), readAt: backup.createdAt },
      { ...backup, id: 'other-kind', kind: 'events', title: n('A member needs steward backup'), readAt: backup.createdAt },
    ];
    await render(true);
    expect(container.textContent).toContain(n('A member needs steward backup'));
    expect(container.textContent).toContain('Open the Committee desk to respond.');

    mocks.memberLanguage = 'es';
    await render(true);
    expect(container.textContent).toContain(n('Un miembro necesita apoyo de delegado'));
    expect(container.textContent).toContain(n('Un miembro acaba de solicitar apoyo de delegado. Abre tu mesa de delegado para responder.'));
    // Earlier rows paint only the title; their body is in the row label.
    expect(container.querySelector(`[aria-label^="A worker needs the committee's support, Rosa asked for backup at the Thursday meeting."]`)).toBeTruthy();
    expect(container.querySelector(`[aria-label^="A worker needs the committee's support, ${n('A member just requested steward support. Open your steward desk to respond.')}"]`)).toBeTruthy();
    await act(async () => { buttons(`Marcar ${n('Un miembro necesita apoyo de delegado')} como leída,`)[0]!.click(); });
    expect(mocks.setRead).toHaveBeenCalledExactlyOnceWith('steward-backup', true, { silent: true, previouslyRead: false });
    expect(mocks.push).not.toHaveBeenCalled();
  });

  // #11607: member notices from events, the deadline sweep, appointments and
  // case outcomes, each as private.notification_copy stores it in English.
  const memberNotices: readonly (readonly [string, string, string, string, string])[] = [
    ['events', 'New union meeting', 'A new meeting was posted. Open Meetings for the details.', 'Nueva reunión', 'Se publicó una nueva reunión. Abre Reuniones para ver los detalles.'],
    ['events', 'Meeting coming up', 'A meeting you RSVPed to starts within the next day. Open Meetings for the details.', 'Reunión próxima', 'Una reunión a la que confirmaste asistencia comienza en las próximas 24 horas. Abre Reuniones para ver los detalles.'],
    ['events', 'A meeting was rescheduled', 'A meeting you RSVPed to changed its time. Open Meetings for the new details.', 'Se reprogramó una reunión', 'Una reunión a la que confirmaste asistencia cambió de horario. Abre Reuniones para ver los nuevos detalles.'],
    ['events', 'A meeting you signed up for was cancelled', 'Open Meetings to see which one and why.', 'Se canceló una reunión a la que te inscribiste', 'Abre Reuniones para ver cuál y por qué.'],
    ['events', 'A cancelled meeting is back on', 'Open Meetings to see the details again.', 'Una reunión cancelada se reactivó', 'Abre Reuniones para ver los detalles otra vez.'],
    ['deadlines', 'Issue deadline today', 'An issue deadline is due today. Open Issues for the details.', 'Hoy vence el plazo de un asunto', 'El plazo de un asunto vence hoy. Abre Asuntos para ver los detalles.'],
    ['deadlines', 'Issue deadline tomorrow', 'An issue deadline is tomorrow. Open Issues for the details.', 'Mañana vence el plazo de un asunto', 'El plazo de un asunto vence mañana. Abre Asuntos para ver los detalles.'],
    ['deadlines', 'Issue deadline approaching', 'An issue deadline is 7 days away. Open Issues for the details.', 'Se acerca el plazo de un asunto', 'El plazo de un asunto vence en 7 días. Abre Asuntos para ver los detalles.'],
    ['appointments', 'One-on-one confirmed', 'Your one-on-one is booked. Open One-on-ones for the details.', 'Reunión individual confirmada', 'Tu reunión individual quedó reservada. Abre Reuniones individuales para ver los detalles.'],
    ['appointments', 'A one-on-one was cancelled', 'Open One-on-ones to see your updated schedule.', 'Se canceló una reunión individual', 'Abre Reuniones individuales para ver tu agenda actualizada.'],
    ['appointments', 'A one-on-one was rescheduled', 'Open One-on-ones to see the new time.', 'Se reprogramó una reunión individual', 'Abre Reuniones individuales para ver el nuevo horario.'],
    ['appointments', 'Your one-on-one assignment changed', 'Open One-on-ones to review the current details.', 'Cambió la asignación de tu reunión individual', 'Abre Reuniones individuales para revisar los detalles actuales.'],
    ['cases', 'Your issue was resolved', 'Open Issues to see how it ended.', 'Tu asunto se resolvió', 'Abre Asuntos para ver cómo terminó.'],
    ['cases', 'Your issue was reopened', 'A practice resolution was undone. Open Issues to see its current status.', 'Tu asunto se reabrió', 'Se deshizo una resolución de práctica. Abre Asuntos para ver su estado actual.'],
  ];
  it('localizes stored worker meeting, deadline, one-on-one and issue notices for the demo reader while keeping their read targets', async () => {
    mocks.sampleHat = 'member';
    mocks.liveSampleBackend = true;
    mocks.memberLanguage = 'es';
    mocks.notifications = [
      ...memberNotices.map(([kind, title, body], index) => ({
        ...result, id: `notice-${index}`, kind, title, body, href: undefined,
        createdAt: `2026-09-${String(10 + index).padStart(2, '0')}T10:15:00-04:00`,
      })),
      { ...result, id: 'authored', kind: 'events', title: n('New union event'), body: n('Bring a dish to the potluck.'), href: undefined, createdAt: '2026-09-01T10:00:00-04:00' },
      { ...result, id: 'other-kind', kind: 'general', title: n('Case deadline today'), body: n('A case deadline is due today. Open Cases for the details.'), href: undefined, createdAt: '2026-09-02T10:00:00-04:00' },
      { ...result, id: 'odd-days', kind: 'deadlines', title: n('Case deadline approaching'), body: n('A case deadline is 12 days away. Open Cases for the details.'), href: undefined, createdAt: '2026-09-03T10:00:00-04:00' },
    ];
    await render(true);
    const text = container.textContent ?? '';
    for (const [, title, body, spanishTitle, spanishBody] of memberNotices) {
      expect(text).toContain(spanishTitle);
      expect(text).toContain(spanishBody);
      // The three left-alone rows below reuse these exact words on purpose.
      const reused = title === n('New union event') || title === n('Case deadline today') || title === n('Case deadline approaching');
      if (!reused) expect(text).not.toContain(title);
      if (title !== n('Case deadline today')) expect(text).not.toContain(body);
    }
    // Words a person wrote, another kind and an unexpected day count keep their wording.
    expect(text).toContain(n('Bring a dish to the potluck.'));
    const labelled = (prefix: string) => container.querySelectorAll(`[aria-label^="${prefix}"]`).length;
    expect(labelled(`${n('New union event')}, sin leer, Bring a dish to the potluck.`)).toBe(1);
    expect(labelled(`${n('Case deadline today')}, sin leer, ${n('A case deadline is due today. Open Cases for the details.')}`)).toBe(1);
    expect(labelled(`${n('Plazo de caso hoy')}, sin leer, El plazo de un asunto vence hoy.`)).toBe(1);
    expect(text).toContain(n('A case deadline is 12 days away. Open Cases for the details.'));
    await act(async () => { buttons(`Marcar ${n('Plazo de caso mañana')} como leída,`)[0]!.click(); });
    expect(mocks.setRead).toHaveBeenCalledExactlyOnceWith('notice-6', true, { silent: true, previouslyRead: false });
    expect(mocks.push).not.toHaveBeenCalled();

    // Ledger 1031: these sentences live under Activity-only keys, so the
    // shared catalogue other screens read leaves the same words as written.
    for (const [, title, body] of memberNotices) {
      expect(nativeCatalogLabel('es', title)).toBe(title);
      expect(nativeCatalogLabel('es', body)).toBe(body);
    }
    expect(nativeCatalogLabel('es', n('A case deadline is {days} days away. Open Cases for the details.'))).toBe(n('A case deadline is {days} days away. Open Cases for the details.'));
    // Ledger 1034: the Activity-only keys themselves stay literal there too,
    // as an authored Pulse option named like one would.
    for (const key of ['activity.deadline.days.{days}.body', 'activity.event.created.title', 'activity.case.resolved.body']) {
      expect(nativeCatalogLabel('es', key)).toBe(key);
    }

    mocks.memberLanguage = 'en';
    await render(true);
    expect(container.textContent).toContain(n('Your appointment is booked. Open Appointments for the details.'));
    expect(container.textContent).toContain(n('A case deadline is 7 days away. Open Cases for the details.'));
  });

  // #11607: staff deadline and task notices, as private.notification_copy
  // stores them in English, each beside a near miss that must stay as stored.
  it('localizes stored staff deadline and task notices for the demo reader and leaves near misses as stored', async () => {
    const at = (day: number) => `2026-10-${String(day).padStart(2, '0')}T10:15:00-04:00`;
    const notice = (id: string, kind: string, title: string, body: string, day: number) => ({ ...result, id, kind, title, body, href: undefined, createdAt: at(day) });
    const translated: readonly (readonly [string, string, string, string, string, string])[] = [
      ['staff-today', 'deadlines', n('Assigned case deadline today'), n('A deadline on a case assigned to you is due today. Open Casework for the details.'), n('Plazo de un caso asignado hoy'), n('Un plazo de un caso asignado a ti vence hoy. Abre Casos para ver los detalles.')],
      ['staff-tomorrow', 'deadlines', n('Assigned case deadline tomorrow'), n('A deadline on a case assigned to you is tomorrow. Open Casework for the details.'), n('Plazo de un caso asignado mañana'), n('Un plazo de un caso asignado a ti vence mañana. Abre Casos para ver los detalles.')],
      ['staff-days-2', 'deadlines', n('Assigned case deadline approaching'), n('A deadline on a case assigned to you is 2 days away. Open Casework for the details.'), n('Se acerca un plazo de un caso asignado'), n('Un plazo de un caso asignado a ti vence en 2 días. Abre Casos para ver los detalles.')],
      ['staff-days-30', 'deadlines', n('Assigned case deadline approaching'), n('A deadline on a case assigned to you is 30 days away. Open Casework for the details.'), n('Se acerca un plazo de un caso asignado'), n('Un plazo de un caso asignado a ti vence en 30 días. Abre Casos para ver los detalles.')],
      ['reminder', 'deadlines', n('A case deadline reminder is due'), n('Open Casework to review the deadline on your case list.'), n('Tienes un recordatorio de plazo de caso'), n('Abre Casos para revisar el plazo en tu lista de casos.')],
      ['archived', 'tasks', n('A task was archived'), n('Megan Santiago archived a task that was on your list.'), n('Se archivó una tarea'), n('Megan Santiago archivó una tarea que estaba en tu lista.')],
      ['restored', 'tasks', n('A task is back on your list'), n('Noah Bourque restored an archived task.'), n('Una tarea volvió a tu lista'), n('Noah Bourque restauró una tarea archivada.')],
      ['unassigned', 'tasks', n('A task moved off your list'), n('Heidi Lemieux reassigned it. Nothing is owed by you.'), n('Una tarea salió de tu lista'), n('Heidi Lemieux la reasignó. No te corresponde nada.')],
      // A stored name that itself contains template words is kept exactly.
      ['name-with-words', 'tasks', n('A task is back on your list'), n('Kim restored an archived task restored an archived task.'), n('Una tarea volvió a tu lista'), n('Kim restored an archived task restauró una tarea archivada.')],
    ];
    const asStored: readonly (readonly [string, string, string, string])[] = [
      ['miss-today', 'deadlines', n('Assigned case deadline today'), n('A deadline on a case assigned to you is due tonight. Open Casework for the details.')],
      ['miss-tomorrow', 'deadlines', n('Assigned case deadlines tomorrow'), n('A deadline on a case assigned to you is tomorrow. Open Casework for the details.')],
      ['miss-days-1', 'deadlines', n('Assigned case deadline approaching'), n('A deadline on a case assigned to you is 1 days away. Open Casework for the details.')],
      ['miss-days-31', 'deadlines', n('Assigned case deadline approaching'), n('A deadline on a case assigned to you is 31 days away. Open Casework for the details.')],
      ['miss-reminder', 'deadlines', n('A case deadline reminder is due'), n('Open Casework to review the deadline on your case lists.')],
      ['miss-archived', 'tasks', n('A task was archived'), n('Megan Santiago archived a task that was on their list.')],
      ['miss-restored', 'tasks', n('A task is back on my list'), n('Noah Bourque restored an archived task.')],
      ['miss-unassigned', 'tasks', n('A task moved off your list'), n('Heidi Lemieux reassigned it. Nothing is owed by them.')],
      ['miss-no-name', 'tasks', n('A task was archived'), n(' archived a task that was on your list.')],
      ['miss-kind', 'general', n('Assigned case deadline today'), n('A deadline on a case assigned to you is due today. Open Casework for the details.')],
    ];
    mocks.sampleHat = 'steward';
    mocks.liveSampleBackend = true;
    mocks.memberLanguage = 'es';
    mocks.notifications = [
      ...translated.map(([id, kind, title, body], index) => notice(id, kind, title, body, index + 1)),
      ...asStored.map(([id, kind, title, body], index) => notice(id, kind, title, body, index + 15)),
    ];
    await render(true);
    const labelled = (prefix: string) => container.querySelectorAll(`[aria-label^="${prefix}"]`).length;
    for (const [, , , , spanishTitle, spanishBody] of translated) {
      expect(labelled(`${spanishTitle}, sin leer, ${spanishBody},`), spanishBody).toBe(1);
    }
    for (const [id, , title, body] of asStored) {
      expect(labelled(`${title}, sin leer, ${body},`), id).toBe(1);
    }
    await act(async () => { buttons(`Marcar ${n('Se archivó una tarea')} como leída,`)[0]!.click(); });
    expect(mocks.setRead).toHaveBeenCalledExactlyOnceWith('archived', true, { silent: true, previouslyRead: false });
    expect(mocks.push).not.toHaveBeenCalled();

    // English readers keep every stored English notice.
    mocks.memberLanguage = 'en';
    await render(true);
    for (const [id, , title, body] of translated) {
      expect(container.textContent).toContain(title);
      // The archived row was marked read above, and a read row shows its title only.
      if (id !== 'archived') expect(container.textContent).toContain(body);
    }
    expect(container.textContent).not.toContain(n('Se archivó una tarea'));
  });

  // #11607: scheduled casework notices (retaliation detector, unfair labor
  // practice sweep, coordinator escalations, due reminders), the meeting
  // materials notice and the seeded co-sign approval, each beside a near miss
  // that must stay as stored.
  it('localizes stored scheduled issue work, meeting materials and co-sign notices and leaves near misses as stored', async () => {
    const at = (day: number) => `2026-11-${String(day).padStart(2, '0')}T10:15:00-05:00`;
    const notice = (id: string, kind: string, title: string, body: string, day: number) => ({ ...result, id, kind, title, body, href: undefined, createdAt: at(day) });
    const translated: readonly (readonly [string, string, string, string, string, string])[] = [
      ['ret-member', 'cases', n('Your steward has been notified'), n('A possible retaliation concern on your case was sent to your steward for review.'), n('Se avisó a tu miembro del comité'), n('Se envió a tu representante una posible represalia en tu caso para que la revise.')],
      ['ret-staff', 'cases', n('A possible retaliation pattern was flagged'), n('Open Casework to review the flagged case and confirm or dismiss it.'), n('Se señaló un posible patrón de represalia'), n('Abre Casos para revisar el caso señalado y confirmarlo o descartarlo.')],
      ['esc-critical', 'deadlines', n('A case deadline is close'), n('A case deadline you coordinate is due soon. Open Casework to review it.'), n('Un plazo de caso está cerca'), n('Un plazo de un caso que coordinas vence pronto. Abre Casos para revisarlo.')],
      ['esc-overdue', 'deadlines', n('A case deadline is overdue'), n('A case deadline you coordinate has passed. Open Casework to review it.'), n('Un plazo de caso está vencido'), n('Venció un plazo de un caso que coordinas. Abre Casos para revisarlo.')],
      ['reminder-due', 'cases', n('A casework reminder is due'), n('Open Casework to review your reminders.'), n('Tienes un recordatorio de caso pendiente'), n('Abre Casos para revisar tus recordatorios.')],
      ['cosign', 'forms', n('Alliance grievance approved'), n('An alliance grievance you co-signed was approved by a steward.'), n('Queja en alianza aprobada'), n('Tu delegado aprobó una queja en alianza que co-firmaste.')],
      ['minutes', 'events', n('Meeting materials are ready'), n('December agenda for Transportation & Facilities chapter meeting is ready to review before the meeting.'), n('Los materiales de la reunión están listos'), n('December agenda para Transportation & Facilities chapter meeting está listo para revisar antes de la reunión.')],
    ];
    const asStored: readonly (readonly [string, string, string, string])[] = [
      ['miss-ret-member', 'cases', n('Your steward has been notified'), n('A possible retaliation concern on your case was sent to your steward to review.')],
      ['miss-ret-staff', 'cases', n('A possible retaliation pattern was found'), n('Open Casework to review the flagged case and confirm or dismiss it.')],
      ['miss-esc-critical', 'deadlines', n('A case deadline is close'), n('A case deadline you coordinate is due today. Open Casework to review it.')],
      ['miss-esc-overdue', 'deadlines', n('A case deadline is late'), n('A case deadline you coordinate has passed. Open Casework to review it.')],
      ['miss-reminder-due', 'cases', n('A casework reminder is due'), n('Open Casework to review your notes.')],
      ['miss-cosign', 'forms', n('Alliance grievance approved'), n('An alliance grievance you co-signed was approved by an officer.')],
      ['miss-minutes-two-fors', 'events', n('Meeting materials are ready'), n('Notes for staff for the October meeting is ready to review before the meeting.')],
      // Two separators that share a space split two ways as well (#12312 read).
      ['miss-minutes-overlap', 'events', n('Meeting materials are ready'), n('Notes for for Staff is ready to review before the meeting.')],
      ['miss-minutes-blank', 'events', n('Meeting materials are ready'), n(' for  is ready to review before the meeting.')],
      ['miss-kind', 'general', n('A casework reminder is due'), n('Open Casework to review your reminders.')],
    ];
    mocks.sampleHat = 'steward';
    mocks.liveSampleBackend = true;
    mocks.memberLanguage = 'es';
    mocks.notifications = [
      ...translated.map(([id, kind, title, body], index) => notice(id, kind, title, body, index + 1)),
      ...asStored.map(([id, kind, title, body], index) => notice(id, kind, title, body, index + 14)),
    ];
    await render(true);
    // Read the labels directly: a title with "&" in an attribute selector is unreliable in jsdom.
    const labelled = (prefix: string) => [...container.querySelectorAll('[aria-label]')]
      .filter((node) => node.getAttribute('aria-label')?.startsWith(prefix)).length;
    for (const [, , , , spanishTitle, spanishBody] of translated) {
      expect(labelled(`${spanishTitle}, sin leer, ${spanishBody},`), spanishBody).toBe(1);
    }
    for (const [id, , title, body] of asStored) {
      expect(labelled(`${title}, sin leer, ${body},`), id).toBe(1);
    }
    await act(async () => { buttons(`Marcar ${n('Un plazo de caso está vencido')} como leída,`)[0]!.click(); });
    expect(mocks.setRead).toHaveBeenCalledExactlyOnceWith('esc-overdue', true, { silent: true, previouslyRead: false });
    expect(mocks.push).not.toHaveBeenCalled();

    // English readers keep every stored English notice, the co-sign form
    // notice included (form notices are localized in either language).
    mocks.memberLanguage = 'en';
    await render(true);
    for (const [id, , title, body] of translated) {
      expect(container.textContent).toContain(title);
      if (id !== 'esc-overdue') expect(container.textContent).toContain(body);
    }
    expect(container.textContent).not.toContain('activity.');
  });

  // #16888: the stored date can be too late, so neither filing date notice says
  // the deadline is still ahead, whichever words were stored and in any language.
  it.each<['en' | 'es', string, string]>([
    ['en', 'Check your filing date now', 'The date in the issue is an estimate and the actual deadline may be earlier.'],
    ['es', 'Revisa ahora tu fecha de presentación', 'La fecha en el asunto es una estimación y el plazo real puede vencer antes.'],
  ])('tells the worker to check the filing date now, for old and new stored words (%s)', (language, title, body) => {
    const row = { ...result, id: 'filing', kind: 'deadlines', notificationIDs: ['filing'], oldestCreatedAt: result.createdAt };
    const storedWords: Array<[string, string]> = [
      ['A legal filing deadline on your case is days away', 'Contact your steward now. Open your case to see the date.'],
      ['Faltan pocos días para un plazo legal en tu caso', 'Comunícate con tu representante ahora. Abre tu caso para ver la fecha.'],
      ['A legal filing deadline on your case is approaching', 'Open your case to see the date, and talk with your steward before it passes.'],
      ['Se acerca un plazo legal de presentación en tu caso', 'Abre tu caso para ver la fecha y habla con tu representante antes de que venza.'],
      ['Check your filing date now', 'The date in the issue is an estimate and the actual deadline may be earlier.'],
      ['Revisa ahora tu fecha de presentación', 'La fecha en el asunto es una estimación y el plazo real puede vencer antes.'],
    ];
    for (const [storedTitle, storedBody] of storedWords) {
      expect(localizeActivityRow({ ...row, title: storedTitle, body: storedBody }, language)).toMatchObject({ title, body });
      expect(localizeActivityRow({ ...row, title: storedTitle, body: storedBody + ' Today.' }, language)).toMatchObject({ title: storedTitle, body: storedBody + ' Today.' });
    }
  });

  // #11607: notices a person's own action produces in the demo (co-sign
  // steps, task and event reminders, a case-note mention), each beside a near
  // miss that must stay as stored. Stored names and titles are kept exactly.
  it('localizes stored co-sign, reminder and case-note mention notices and leaves near misses as stored', async () => {
    const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:15:00-05:00`;
    const notice = (id: string, kind: string, title: string, body: string, day: number) => ({ ...result, id, kind, title, body, href: undefined, createdAt: at(day) });
    const translated: readonly (readonly [string, string, string, string, string, string])[] = [
      ['invited', 'forms', n('Co-sign invitation'), n('A member invited you to co-sign an alliance grievance. Open Forms to review and accept or decline.'), n('Invitación para co-firmar'), n('Un miembro te invitó a co-firmar una queja en alianza. Abre Formularios para revisarla y aceptar o rechazar.')],
      ['accepted', 'forms', n('Co-signer accepted'), n('A member accepted your invitation to co-sign your alliance grievance.'), n('Co-firma aceptada'), n('Un miembro aceptó tu invitación para co-firmar tu queja en alianza.')],
      ['reaffirm', 'forms', n('Re-affirm your co-signature'), n('An alliance grievance you co-signed was edited. Please review and re-affirm your co-signature.'), n('Reconfirma tu co-firma'), n('Se editó una queja en alianza que co-firmaste. Revísala y reconfirma tu co-firma.')],
      ['withdrew', 'forms', n('Co-signer withdrew'), n('A co-signer withdrew from your alliance grievance.'), n('Una co-firma se retiró'), n('Un co-firmante se retiró de tu queja en alianza.')],
      ['task-reminder', 'general', n('Task reminder'), n('Reminder for December chapter meeting — room, food, video link. Open Reminders for details.'), n('Recordatorio de tarea'), n('Recordatorio para December chapter meeting — room, food, video link. Abre Recordatorios para ver los detalles.')],
      ['event-reminder', 'general', n('Event reminder'), n('Reminder for Reminder for the potluck. Open Reminders for details.'), n('Recordatorio de evento'), n('Recordatorio para Reminder for the potluck. Abre Recordatorios para ver los detalles.')],
      ['mention', 'cases', n('Megan Santiago mentioned you on a case note'), n('Open Casework to read the note.'), n('Megan Santiago te mencionó en una nota de caso'), n('Abre Casos para leer la nota.')],
      ['mention-words', 'cases', n('Ana mentioned you on a case note mentioned you on a case note'), n('Open Casework to read the note.'), n('Ana mentioned you on a case note te mencionó en una nota de caso'), n('Abre Casos para leer la nota.')],
    ];
    const asStored: readonly (readonly [string, string, string, string])[] = [
      ['miss-invited', 'forms', n('Co-sign invitation'), n('A member invited you to co-sign an alliance grievance. Open Forms to review and accept it.')],
      ['miss-accepted', 'forms', n('Co-signer accepted'), n('A member accepted your invitation to co-sign the alliance grievance.')],
      ['miss-reaffirm', 'forms', n('Re-affirm your co-signature'), n('An alliance grievance you co-signed was edited. Please review and confirm your co-signature.')],
      ['miss-withdrew', 'forms', n('Co-signer withdrew'), n('A co-signer withdrew from the alliance grievance.')],
      ['miss-task-reminder', 'general', n('Task reminder'), n('Reminder for the sheets. Open Reminders for more.')],
      ['miss-event-reminder', 'general', n('Event reminders'), n('Reminder for the potluck. Open Reminders for details.')],
      ['miss-reminder-blank', 'general', n('Task reminder'), n('Reminder for  . Open Reminders for details.')],
      ['miss-reminder-kind', 'tasks', n('Task reminder'), n('Reminder for the sheets. Open Reminders for details.')],
      ['miss-mention', 'cases', n('Megan Santiago mentioned you on a case note'), n('Open Casework to read the notes.')],
      ['miss-mention-blank', 'cases', n(' mentioned you on a case note'), n('Open Casework to read the note.')],
    ];
    mocks.sampleHat = 'steward';
    mocks.liveSampleBackend = true;
    mocks.memberLanguage = 'es';
    mocks.notifications = [
      ...translated.map(([id, kind, title, body], index) => notice(id, kind, title, body, index + 1)),
      ...asStored.map(([id, kind, title, body], index) => notice(id, kind, title, body, index + 12)),
    ];
    await render(true);
    const labelled = (prefix: string) => [...container.querySelectorAll('[aria-label]')]
      .filter((node) => node.getAttribute('aria-label')?.startsWith(prefix)).length;
    for (const [, , , , spanishTitle, spanishBody] of translated) {
      expect(labelled(`${spanishTitle}, sin leer, ${spanishBody},`), spanishBody).toBe(1);
    }
    for (const [id, , title, body] of asStored) {
      expect(labelled(`${title}, sin leer, ${body},`), id).toBe(1);
    }
    await act(async () => { buttons(`Marcar ${n('Cofirma aceptada')} como leída,`)[0]!.click(); });
    expect(mocks.setRead).toHaveBeenCalledExactlyOnceWith('accepted', true, { silent: true, previouslyRead: false });
    expect(mocks.push).not.toHaveBeenCalled();

    mocks.memberLanguage = 'en';
    await render(true);
    for (const [id, , title, body] of translated) {
      expect(container.textContent).toContain(title);
      if (id !== 'accepted') expect(container.textContent).toContain(body);
    }
    expect(container.textContent).not.toContain('activity.');
  });

  // #11607: member requests and published minutes (kind general). Since the
  // read of #12323, a separator that occurs more than once keeps the stored
  // copy, even when only one of its splits leaves two non-blank sides.
  it('localizes stored requests and published minutes notices, keeping names as stored and ambiguous splits as stored', async () => {
    const nbsp = n('\u00a0');
    const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T11:15:00-05:00`;
    const notice = (id: string, kind: string, title: string, body: string, day: number) => ({ ...result, id, kind, title, body, href: undefined, createdAt: at(day) });
    const translated: readonly (readonly [string, string, string, string, string, string])[] = [
      ['access-requested', 'general', n('Role requested'), n('Linh Truong asked for a staff role in Transportation & Facilities. Approve or decline it under Requests.'), n('Rol solicitado'), n('Linh Truong pidió un rol de personal en Transportation & Facilities. Apruébalo o recházalo en Solicitudes.')],
      ['access-approved', 'general', n('Role request approved'), n('Your request for a staff role in Transportation & Facilities was approved.'), n('Solicitud de rol aprobada'), n('Tu solicitud de un rol de personal en Transportation & Facilities fue aprobada.')],
      ['access-declined', 'general', n('Role request not approved'), n('Your request for a staff role in Residential Services was not approved.'), n('Solicitud de rol no aprobada'), n('Tu solicitud de un rol de personal en Residential Services no fue aprobada.')],
      ['suggested', 'general', n('Invitation suggested'), n('Union Ground suggested inviting someone to Residential Services. Approve or decline it under Requests.'), n('Invitación sugerida'), n('Union Ground sugirió invitar a alguien a Residential Services. Apruébala o recházala en Solicitudes.')],
      ['suggestion-approved', 'general', n('Invitation suggestion approved'), n('Your suggestion to invite Rosa Diaz to Residential Services was approved, and the invitation is on its way.'), n('Sugerencia de invitación aprobada'), n('Tu sugerencia de invitar a Rosa Diaz a Residential Services fue aprobada y la invitación va en camino.')],
      ['suggestion-declined', 'general', n('Invitation suggestion not approved'), n('Your suggestion to invite Rosa Diaz to Residential Services was not approved.'), n('Sugerencia de invitación no aprobada'), n('Tu sugerencia de invitar a Rosa Diaz a Residential Services no fue aprobada.')],
      ['minutes-published', 'general', n('Meeting minutes published'), n('Chapter meeting minutes — November 2026 is ready in Chapter record.'), n('Acta de la reunión publicada'), n('Chapter meeting minutes — November 2026 está disponible en Registro del capítulo.')],
    ];
    const asStored: readonly (readonly [string, string, string, string])[] = [
      ['miss-access-requested', 'general', n('Role requested'), n('Linh Truong asked for a steward role in Transportation & Facilities. Approve or decline it under Requests.')],
      ['miss-access-approved', 'general', n('Role request approved'), n('Your request for a staff role in Transportation & Facilities was accepted.')],
      ['miss-access-declined', 'general', n('Role request not approved'), n('Your request for a staff role in  was not approved.')],
      ['miss-suggested', 'general', n('Invitation suggested'), n('Union Ground suggested inviting someone to Residential Services. Approve or decline it under Invitations.')],
      ['miss-suggestion-approved', 'general', n('Invitation suggestion approved'), n('Your suggestion to invite Rosa Diaz to Residential Services was approved, and the invitation is coming.')],
      ['miss-suggestion-two-tos', 'general', n('Invitation suggestion not approved'), n('Your suggestion to invite Ana to Unit to Unit B was not approved.')],
      ['miss-suggestion-blank-name', 'general', n('Invitation suggestion not approved'), n('Your suggestion to invite  to Residential Services was not approved.')],
      ['miss-minutes-published', 'general', n('Meeting minutes published'), n('Chapter meeting minutes — November 2026 is ready in Chapter records.')],
      ['miss-requested-kind', 'cases', n('Role requested'), n('Linh Truong asked for a staff role in Transportation & Facilities. Approve or decline it under Requests.')],
      // The read of #12323: a second separator keeps the stored copy even when
      // one of its sides is blank, since a writer accepts a whitespace-only
      // field (an ASCII space before the non-breaking space makes the second
      // separator real), and the reader's pair of meeting fixtures.
      ['miss-suggestion-blank-second', 'general', n('Invitation suggestion not approved'), n(`Your suggestion to invite Ana to Unit to ${nbsp} was not approved.`)],
      ['miss-pre-event-blank-second', 'events', n('Meeting materials are ready'), n(`Notes for for ${nbsp} is ready to review before the meeting.`)],
      ['miss-pre-event-blank-event', 'events', n('Meeting materials are ready'), n(`Budget for Night Shift Briefing for ${nbsp}${nbsp}${nbsp} is ready to review before the meeting.`)],
      ['miss-pre-event-blank-record', 'events', n('Meeting materials are ready'), n(`${nbsp}${nbsp}${nbsp} for Budget for Night Shift Briefing is ready to review before the meeting.`)],
    ];
    mocks.sampleHat = 'admin';
    mocks.liveSampleBackend = true;
    mocks.memberLanguage = 'es';
    mocks.notifications = [
      ...translated.map(([id, kind, title, body], index) => notice(id, kind, title, body, index + 1)),
      ...asStored.map(([id, kind, title, body], index) => notice(id, kind, title, body, index + 12)),
    ];
    await render(true);
    const labelled = (prefix: string) => [...container.querySelectorAll('[aria-label]')]
      .filter((node) => node.getAttribute('aria-label')?.startsWith(prefix)).length;
    for (const [, , , , spanishTitle, spanishBody] of translated) {
      expect(labelled(`${spanishTitle}, sin leer, ${spanishBody},`), spanishBody).toBe(1);
    }
    for (const [id, , title, body] of asStored) {
      expect(labelled(`${title}, sin leer, ${body},`), id).toBe(1);
    }
    await act(async () => { buttons(`Marcar ${n('Rol solicitado')} como leída,`)[0]!.click(); });
    expect(mocks.setRead).toHaveBeenCalledExactlyOnceWith('access-requested', true, { silent: true, previouslyRead: false });
    expect(mocks.push).not.toHaveBeenCalled();

    mocks.memberLanguage = 'en';
    await render(true);
    for (const [id, , title, body] of translated) {
      expect(container.textContent).toContain(title);
      if (id !== 'access-requested') expect(container.textContent).toContain(body);
    }
    expect(container.textContent).not.toContain('activity.');
  });

  it('localizes the exact committee member, channel, poll, task, receipt and automation notices', async () => {
    const stewardBody = 'Este aviso corresponde a tu agenda de miembro del comité.';
    const receipt = '012a34bc';
    const pairs: readonly (readonly [string, string, string, string, string, string])[] = [
      ['reassigned-in', 'appointments', n('An appointment was assigned to you'), n('Open Appointments to review your current schedule.'), n('Se te asignó una cita'), stewardBody],
      ['reassigned-out', 'appointments', n('An appointment moved off your schedule'), n('Open Appointments to review your current schedule.'), n('Una cita salió de tu agenda'), stewardBody],
      ['steward-reminder', 'appointments', n('Member appointment soon'), n('An appointment on your steward schedule starts within the hour.'), n('Cita de miembro en breve'), n('Una cita de tu agenda de delegado comienza dentro de una hora.')],
      ['channel-keyword', 'messages', n('A chapter channel post matched one of your keywords'), n('Open Messages to read it.'), n('Una publicación de un canal coincidió con una de tus palabras clave'), n('Abre Mensajes para leerla.')],
      ['low-turnout', 'general', n('Low turnout on a poll'), n('A poll you created closed with low participation. Open the app for details.'), n('Poca participación en una encuesta'), n('Una encuesta que creaste cerró con poca participación. Abre la app para ver los detalles.')],
      ['task-created', 'tasks', n('A specialized task was created'), n('Open Tasks to review the new work.'), n('Se creó una tarea especializada'), n('Abre Tareas para revisar el nuevo trabajo.')],
      ['task-workflow', 'tasks', n('A task workflow changed'), n('Open Tasks to review the current step.'), n('Cambió el flujo de una tarea'), n('Abre Tareas para revisar el paso actual.')],
      ['workload-receipt', 'workload', 'Workplace log received', n(`Your workload log receipt is #${receipt}. Keep this code for your records.`), n('Registro de carga recibido'), n(`Tu comprobante de carga de trabajo es #${receipt}. Guarda este código.`)],
      ['automation-routed', 'general', n('An automation needs your attention'), n('A follow-up task was created for work you are responsible for. Open Tasks to review it.'), n('Una automatización necesita tu atención'), n('Se creó una tarea de seguimiento para un trabajo a tu cargo. Abre Tareas para revisarla.')],
    ];
    const asStored = [
      { ...result, id: 'other-kind', kind: 'general', title: pairs[3]![2], body: pairs[3]![3], href: undefined },
      { ...result, id: 'different-body', kind: 'tasks', title: pairs[5]![2], body: n('Open Tasks to review the new plan.'), href: undefined },
      { ...result, id: 'uppercase-code', kind: 'workload', title: pairs[7]![2], body: pairs[7]![3].replace(receipt, receipt.toUpperCase()), href: undefined },
      { ...result, id: 'blank-code', kind: 'workload', title: pairs[7]![2], body: pairs[7]![3].replace(receipt, ''), href: undefined },
    ];

    mocks.memberLanguage = 'en';
    mocks.notifications = [
      ...pairs.map(([id, kind, title, body]) => ({
        ...result, id, kind, title, body,
        href: kind === 'appointments' ? notificationDestination(kind) ?? undefined : undefined,
      })),
      ...asStored,
    ];
    await render();
    for (const [id, , title, body] of pairs) {
      expect(container.textContent).toContain(title);
      expect(container.textContent).toContain(id.startsWith('reassigned-') ? 'This update is for the committee schedule.' : body);
    }

    mocks.memberLanguage = 'es';
    await render();
    const labelled = (prefix: string) => [...container.querySelectorAll('[aria-label]')]
      .filter((node) => node.getAttribute('aria-label')?.startsWith(prefix)).length;
    for (const [, , , , title, body] of pairs) expect(labelled(`${title}, sin leer, ${body},`), title).toBe(1);
    for (const { id, title, body } of asStored) expect(labelled(`${title}, sin leer, ${body},`), id).toBe(1);
    for (const [, , , , title] of pairs.slice(0, 3)) expect(buttons(`${title},`)).toHaveLength(0);
    await act(async () => { buttons(`Marcar ${n('Registro de carga recibido')} como leída,`)[0]!.click(); });
    expect(mocks.setRead).toHaveBeenCalledWith('workload-receipt', true, { silent: true, previouslyRead: false });
    expect(container.textContent).not.toContain('activity.');
  });

  it('localizes the two-step, leadership claim and mentor pairing notices', async () => {
    // The chapter and member names hold template words on purpose; they stay as stored.
    const chapter = n('Night Shift for Admin');
    const member = n('Rosa with Admin');
    const pairs: readonly (readonly [string, string, string, string, string])[] = [
      ['mfa-enrolled', n('Two-step sign-in was turned on'), n('An authenticator was added to your account. If this was not you, contact your local office immediately — an admin can remove it and sign out any open sessions.'), n('Se activó la verificación en dos pasos'), n('Se agregó un autenticador a tu cuenta. Si no fuiste tú, contacta a tu oficina local de inmediato — un administrador puede quitarlo y cerrar las sesiones abiertas.')],
      ['claim-submitted', n('Chapter leadership claim to review'), n(`A member claimed chapter admin for ${chapter} because its leaders have been inactive. It takes effect in 72 hours unless an organization admin rejects it under Admin, Governance.`), n('Solicitud de liderazgo de capítulo por revisar'), n(`Un miembro solicitó ser administrador del capítulo ${chapter} porque sus líderes estuvieron inactivos. Entra en vigor en 72 horas salvo que un administrador de la organización la rechace en Administración, Gobernanza.`)],
      ['claim-rejected', n('Chapter leadership claim not approved'), n(`An organization admin rejected your claim to lead ${chapter}.`), n('Solicitud de liderazgo no aprobada'), n(`Un administrador de la organización rechazó tu solicitud para dirigir ${chapter}.`)],
      ['claim-granted', n('You are now a chapter admin'), n(`Your claim to lead ${chapter} took effect. You now hold the chapter admin role.`), n('Ahora eres administrador del capítulo'), n(`Tu solicitud para dirigir ${chapter} entró en vigor. Ahora tienes el rol de administrador del capítulo.`)],
      ['claim-granted-admins', n('Chapter leadership claim took effect'), n(`A member became chapter admin of ${chapter} after the cooling-off window ended.`), n('Una solicitud de liderazgo entró en vigor'), n(`Un miembro pasó a ser administrador del capítulo ${chapter} al terminar el periodo de espera.`)],
      ['claim-lapsed', n('Chapter leadership claim closed'), n(`Your claim to lead ${chapter} did not take effect because the chapter no longer qualifies.`), n('Solicitud de liderazgo cerrada'), n(`Tu solicitud para dirigir ${chapter} no entró en vigor porque el capítulo ya no cumple las condiciones.`)],
      ['mentor-pairing', n(`Pair ${member} with a mentor`), n(`${member} joined ${chapter}. Open Member support, then Mentorship, to pair them with a mentor.`), n(`Asigna un mentor a ${member}`), n(`${member} se unió a ${chapter}. Abre Apoyo a miembros y luego Mentoría para asignarle un mentor.`)],
    ];
    const asStored = [
      { ...result, id: 'two-step-other-kind', kind: 'messages', title: pairs[0]![1], body: pairs[0]![2], href: undefined },
      { ...result, id: 'claim-blank-chapter', kind: 'general', title: pairs[2]![1], body: n('An organization admin rejected your claim to lead   .'), href: undefined },
      { ...result, id: 'claim-two-splits', kind: 'general', title: pairs[1]![1], body: pairs[1]![2].replace(chapter, n(`${chapter} because its leaders have been inactive. It takes effect in 9`)), href: undefined },
      { ...result, id: 'mentor-other-name', kind: 'general', title: n('Pair Ana with a mentor'), body: pairs[6]![2], href: undefined },
    ];

    mocks.memberLanguage = 'en';
    mocks.notifications = [
      ...pairs.map(([id, title, body]) => ({ ...result, id, kind: 'general', title, body, href: undefined })),
      ...asStored,
    ];
    await render();
    for (const [, title, body] of pairs) {
      expect(container.textContent).toContain(title);
      expect(container.textContent).toContain(body);
    }

    mocks.memberLanguage = 'es';
    await render();
    const labelled = (prefix: string) => [...container.querySelectorAll('[aria-label]')]
      .filter((node) => node.getAttribute('aria-label')?.startsWith(prefix)).length;
    for (const [, , , title, body] of pairs) expect(labelled(`${title}, sin leer, ${body},`), title).toBe(1);
    for (const { id, title, body } of asStored) expect(labelled(`${title}, sin leer, ${body},`), id).toBe(1);
    expect(container.textContent).not.toContain('activity.');
  });

  const approvalLanguages: Array<'en' | 'es'> = ['en', 'es'];
  it.each(approvalLanguages)('names Union Ground in form approvals in %s without changing the form name or prompt', async (language: 'en' | 'es') => {
    mocks.memberLanguage = language;
    const currentEnglish = ' — reviewed and approved by your committee member. Your Union Ground official filing copy is ready to download.';
    const englishPrompt = " Open Forms to read your committee member's note.";
    const spanishPrompt = ' Abre Formularios para leer la nota de tu miembro del comité.';
    const currentSpanish = ' — revisado y aprobado por tu miembro del comité. Ya puedes descargar tu copia oficial de Union Ground.';
    const form: MemberNotification = { ...result, kind: 'forms', title: 'Form approved' };
    mocks.notifications = [
      { ...form, id: 'prompt-en', body: 'Archive request' + currentEnglish + englishPrompt },
      { ...form, id: 'current-en', body: 'Safety intake' + currentEnglish },
      { ...form, id: 'prompt-es', title: 'Formulario aprobado',
        body: 'Solicitud de seguridad' + currentSpanish + spanishPrompt },
      { ...form, id: 'current-es', title: 'Formulario aprobado', body: 'Informe' + currentSpanish },
      { ...form, id: 'returned', title: 'Form returned',
        body: 'Incident form — returned by your committee member for changes. Open Forms to read the note.' },
      { ...form, id: 'other-kind', kind: 'general', body: 'Worker update' + currentEnglish },
      { ...form, id: 'other-form-copy', body: 'Other title' + currentEnglish + ' Extra text.' },
    ];
    await render();
    const localizedEnglish = language === 'es'
      ? ' — Tu miembro del comité revisó y aprobó el formulario. Ya puedes descargar tu copia oficial de Union Ground.'
      : currentEnglish;
    expect(container.textContent).toContain('Archive request' + localizedEnglish + (language === 'es' ? spanishPrompt : englishPrompt));
    expect(container.textContent).toContain('Safety intake' + localizedEnglish);
    expect(container.textContent).toContain('Solicitud de seguridad' + currentSpanish + spanishPrompt);
    expect(container.textContent).toContain('Informe' + currentSpanish);
    expect(container.textContent).toContain(language === 'es'
      ? 'Incident form — Tu miembro del comité devolvió el formulario para que hagas cambios. Abre Formularios para leer su nota.'
      : 'Incident form — returned by your committee member for changes. Open Forms to read the note.');
    expect(container.textContent).toContain('Worker update' + currentEnglish);
    expect(container.textContent).toContain('Other title' + currentEnglish + ' Extra text.');
  });

  const modes: Array<'preview' | 'authenticated'> = ['preview', 'authenticated'];
  it.each(modes)('preserves feedback for existing single-ID callers in %s', async mode => {
    await providerRead(mode)(result.id, true);
    expect(mocks.notifications.find(item => item.id === result.id)?.readAt).toBeTruthy();
    expect(mocks.select).toHaveBeenCalledTimes(1);
  });

  it.each(modes)('emits one haptic per grouped read/unread action in %s', async mode => {
    mocks.setRead.mockImplementation(providerRead(mode));
    await render();
    await act(async () => { buttons('Mark Vote results are in read')[0]!.click(); });
    expect(mocks.notifications.every(item => item.readAt)).toBe(true);
    expect(mocks.select).toHaveBeenCalledTimes(1);
    await render();
    expect(buttons('Mark Vote results are in unread')).toHaveLength(1);
    await act(async () => { buttons('Mark Vote results are in unread')[0]!.click(); });
    expect(mocks.notifications.every(item => item.readAt === null)).toBe(true);
    expect(mocks.select).toHaveBeenCalledTimes(2);
  });

  it('keeps Activity read marks in one shared-demo visit and clears them for the next hat', async () => {
    mocks.sampleHat = 'member';
    mocks.setRead.mockImplementation(async (id, read, options) => { mocks.demoVisit?.setNotificationRead(id, read, options?.previouslyRead ?? !read); });
    await render(true);
    await act(async () => { buttons('Mark Vote results are in read')[0]!.click(); });

    expect(mocks.setRead).toHaveBeenCalled();
    expect(mocks.notifications.every(item => item.readAt === null)).toBe(true);
    expect(buttons('Mark Vote results are in unread')).toHaveLength(1);
    await act(async () => { buttons('Mark Vote results are in unread')[0]!.click(); });
    expect(buttons('Mark Vote results are in read')).toHaveLength(1);
    expect(mocks.notifications.every(item => item.readAt === null)).toBe(true);

    mocks.sampleHat = 'steward';
    await render(true);
    expect(buttons('Mark Vote results are in read')).toHaveLength(1);
    expect(buttons('Mark Vote results are in unread')).toHaveLength(0);
  });

  it('opens the destination once and marks every grouped unread notice read', async () => {
    await render();
    await act(async () => { buttons('Vote results are in, unread')[0]!.click(); });
    expect(mocks.push.mock.calls).toEqual([['/feature/voting']]);
    expect(mocks.notifications.every(item => item.readAt)).toBe(true);
    expect(mocks.select).toHaveBeenCalledTimes(1);
  });

  it('keeps different bodies, kinds, destinations and read states independent', async () => {
    mocks.notifications = [result, older,
      { ...result, id: 'different-body', body: 'Another result is available.' },
      { ...result, id: 'different-kind', kind: 'cases' },
      { ...result, id: 'different-href', href: '/work' },
      { ...result, id: 'read', readAt: '2026-10-01T12:00:00-04:00' },
    ];
    await render();
    expect(buttons('Mark Vote results are in read')).toHaveLength(4);
    expect(buttons('Mark Vote results are in unread')).toHaveLength(1);
    await act(async () => { buttons('Show votes updates')[0]!.click(); });
    expect(buttons('Mark Vote results are in read')).toHaveLength(3);
  });

  it('does not count a repeated ID as another update', async () => {
    mocks.notifications = [result, result];
    await render();
    expect(buttons('Mark Vote results are in read')).toHaveLength(1);
    expect(container.textContent).not.toContain(n('2 updates'));
  });

  it('keeps text-only notices grouped and includes both dates when data arrives oldest first', async () => {
    mocks.notifications = [{ ...older, href: undefined }, { ...result, href: undefined }];
    await render();
    expect(buttons('Mark Vote results are in read')).toHaveLength(1);
    expect(buttons('Vote results are in, unread')).toHaveLength(0);
    expect(container.textContent).toContain(n('2 updates'));
    expect(container.textContent?.replaceAll('\u00a0', ' ')).toContain(n('Sep 1'));
    expect(container.textContent?.replaceAll('\u00a0', ' ')).toContain(n('Sep 24'));
  });

  it('disables repeat actions until every grouped read finishes', async () => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    mocks.setRead.mockImplementation(async (id, read) => {
      await pending;
      mocks.notifications = mocks.notifications.map(item => item.id === id
        ? { ...item, readAt: read ? '2026-10-17T12:00:00-04:00' : null } : item);
    });
    await render();
    await act(async () => { buttons('Mark Vote results are in read')[0]!.click(); });
    expect(buttons('Mark Vote results are in read')[0]!.disabled).toBe(true);
    expect(buttons('Vote results are in, unread')[0]!.disabled).toBe(true);
    await act(async () => { release(); });
    expect(mocks.notifications.every(item => item.readAt)).toBe(true);
    await render();
    expect(buttons('Mark Vote results are in unread')[0]!.disabled).toBe(false);
  });

  it('keeps an unrelated row operable during a grouped save', async () => {
    mocks.notifications.push({ ...result, id: 'separate', title: 'Voting is open' });
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const read = providerRead();
    mocks.setRead.mockImplementation(async (id, value, options) => {
      if (id === result.id) await pending;
      await read(id, value, options);
    });
    await render();
    await act(async () => { buttons('Mark Vote results are in read')[0]!.click(); });
    expect(buttons('Voting is open, unread')[0]!.disabled).toBe(false);
    await act(async () => { buttons('Voting is open, unread')[0]!.click(); });
    expect(mocks.notifications.find(item => item.id === 'separate')?.readAt).toBeTruthy();
    expect(buttons('Mark Vote results are in read')[0]!.disabled).toBe(true);
    await act(async () => { release(); });
    expect(mocks.notifications.every(item => item.readAt)).toBe(true);
  });

  it('finishes later IDs when an earlier group worker fails', async () => {
    mocks.notifications.push({ ...older, id: 'last' });
    const read = providerRead();
    mocks.setRead.mockImplementation(async (id, value, options) => {
      if (id === older.id) throw new Error('unavailable');
      await read(id, value, options);
    });
    await render();
    await act(async () => { buttons('Mark Vote results are in read')[0]!.click(); });
    expect(mocks.notifications.find(item => item.id === 'last')?.readAt).toBeTruthy();
    expect(mocks.notifications.find(item => item.id === older.id)?.readAt).toBeNull();
    expect(container.textContent).toContain(n('That update could not be changed.'));
  });

  it('distinguishes years and avoids repeating the same displayed minute', async () => {
    mocks.notifications = [result, { ...older, createdAt: '2025-09-24T10:15:00-04:00' }];
    await render();
    expect(container.textContent).toContain('2025');
    expect(container.textContent).toContain('2026');
    mocks.notifications = [result, { ...older, createdAt: '2026-09-24T10:15:30-04:00' }];
    await render();
    expect(container.textContent).toContain(n('2 updates'));
    expect(container.textContent).not.toContain(n(' – '));
  });

  it.each(modes)('keeps a failed final ID unread with one partial-success haptic in %s', async mode => {
    const update = providerRead(mode);
    mocks.setRead.mockImplementation(async (id, read, options) => {
      if (id === older.id) throw new Error('offline');
      await update(id, read, options);
    });
    await render();
    await act(async () => { buttons('Mark Vote results are in read')[0]!.click(); });
    expect(container.textContent).toContain(n('That update could not be changed.'));
    expect(mocks.notifications.find(item => item.id === older.id)?.readAt).toBeNull();
    expect(mocks.select).toHaveBeenCalledTimes(1);
    await render();
    expect(buttons('Mark Vote results are in read')).toHaveLength(1);
    expect(buttons('Mark Vote results are in unread')).toHaveLength(1);
  });

  it('shows an error without success feedback when every ID fails', async () => {
    mocks.setRead.mockRejectedValue(new Error('offline'));
    await render();
    await act(async () => { buttons('Mark Vote results are in read')[0]!.click(); });
    expect(container.textContent).toContain(n('That update could not be changed.'));
    expect(mocks.notifications.every(item => item.readAt === null)).toBe(true);
    expect(mocks.select).not.toHaveBeenCalled();
  });
});

// Ledger 1690: an accommodation status notice opens Member
// support only while its own organization is selected. Two organizations'
// notices carry the same copy, so they never share a row, and another
// organization's row is plain text: the app never switches organization.
describe('organization-scoped notices (ledger 1690)', () => {
  const notice = (id: string, organizationID: string | null, createdAt: string): MemberNotification => ({
    id, kind: 'general', title: 'Your request in Worker support has an update', body: 'Open Worker support to see where it stands.',
    createdAt, readAt: null, organizationScoped: true, organizationID,
    href: notificationDestination('general', ACCOMMODATION_NOTICE_COPY_KEY) ?? undefined,
  });
  it('keeps two organizations’ identical notices in separate rows, and one organization’s together', () => {
    const rows = activityRows([notice('a', 'org-1', '2026-12-11T20:00:00Z'), notice('b', 'org-2', '2026-12-11T21:00:00Z'), notice('c', 'org-1', '2026-12-11T19:00:00Z')]);
    expect(rows.map(row => [row.organizationID, row.notificationIDs])).toEqual([['org-2', ['b']], ['org-1', ['a', 'c']]]);
  });
  it('links only the selected organization’s row, even when another organization’s notice is newer', async () => {
    mocks.organizationID = 'org-1';
    mocks.notifications = [notice('org-2-newer', 'org-2', '2026-12-11T21:00:00Z'), notice('org-1-older', 'org-1', '2026-12-11T20:00:00Z')];
    await render();
    const linked = buttons('Your request in Worker support has an update,');
    expect(linked).toHaveLength(1);
    await act(async () => { linked[0]!.click(); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(ACCOMMODATION_NOTICE_DESTINATION);
  });
  it('leaves another organization’s notice plain while org-1 is selected', async () => {
    mocks.organizationID = 'org-1';
    mocks.notifications = [notice('org-2-only', 'org-2', '2026-12-11T21:00:00Z')];
    await render();
    expect(container.textContent).toContain(n('Open Worker support to see where it stands.'));
    expect(buttons('Your request in Worker support has an update,')).toHaveLength(0);
  });
});

// #16428: each member.message notice names its own conversation, which opens
// under the Steward role only. Under another role the links go, so they are one
// counted row, and whoever can switch to Steward is told to.
describe.each<'ios' | 'android'>(['ios', 'android'])('worker messages under another role on %s (#16428)', (platform) => {
  const conversation = (mark: string) => `5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b${mark}`;
  const memberMessage = (id: string, mark: string, createdAt: string): MemberNotification => ({
    id, kind: 'messages', copyKey: 'member.message', title: 'New message from a worker', body: 'Open Messages to read it.',
    createdAt, readAt: null, href: `/conversation/${conversation(mark)}`,
  });
  beforeEach(() => {
    mocks.platform = platform;
    mocks.notifications = [memberMessage('m1', '10', '2026-12-25T20:00:00Z'), memberMessage('m2', '20', '2026-12-25T21:00:00Z')];
  });
  afterEach(() => { mocks.staffRoleChoices = []; mocks.chosenStaffRole = null; });
  // The roles in use, the roles held, and the pick: none yet, and Admin.
  it.each<['en' | 'es', string[], string | null]>([
    ['en', ['steward', 'admin'], null], ['es', ['steward', 'admin'], null], ['en', ['admin'], 'admin'], ['es', ['admin'], 'admin'],
  ])('are one counted row that says to switch to committee member (%s, using %j, picked %s)', async (language, used, chosen) => {
    mocks.memberLanguage = language;
    mocks.authorizedRoles = used;
    mocks.staffRoleChoices = ['steward', 'admin'];
    mocks.chosenStaffRole = chosen;
    await render();
    expect(container.textContent).toContain(language === 'es' ? '2 novedades' : '2 updates');
    expect(container.textContent).toContain(language === 'es' ? 'Cambia al rol de miembro del comité para leerlo.' : 'Switch to the committee role to read it.');
    expect(container.textContent).not.toMatch(/Open Messages to read it|Abre Mensajes para leerlo/);
    expect([...buttons('New message from a worker,'), ...buttons('Nuevo mensaje de un trabajador,')]).toHaveLength(0);
  });
  // Each notice is stored in the language its reader had that day.
  it.each<'en' | 'es'>(['en', 'es'])('are one row when one was stored in English and one in Spanish (%s)', async (language) => {
    mocks.memberLanguage = language;
    mocks.authorizedRoles = ['admin']; mocks.staffRoleChoices = ['steward', 'admin']; mocks.chosenStaffRole = 'admin';
    mocks.notifications = [mocks.notifications[0]!, { ...mocks.notifications[1]!, title: 'Nuevo mensaje de un trabajador', body: 'Abre Mensajes para leerlo.' }];
    await render();
    expect(container.textContent).toContain(language === 'es' ? '2 novedades' : '2 updates');
    expect(container.textContent!.split(language === 'es' ? 'Nuevo mensaje de un trabajador' : 'New message from a worker')).toHaveLength(2);
  });
  it('do not send somebody to a role they no longer hold', async () => {
    mocks.authorizedRoles = ['admin'];
    mocks.staffRoleChoices = ['admin'];
    await render();
    expect(container.textContent).toContain(n('2 updates'));
    expect(container.textContent).not.toContain(n('Switch to the committee role'));
  });
  it('stay linked, each to its own conversation, under the committee role', async () => {
    mocks.authorizedRoles = ['steward'];
    mocks.staffRoleChoices = ['steward', 'admin'];
    mocks.chosenStaffRole = 'steward';
    await render();
    expect(container.textContent).not.toMatch(/2 updates|Switch to the committee role/);
    const linked = buttons('New message from a worker,');
    expect(linked).toHaveLength(2);
    await act(async () => { linked[0]!.click(); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(`/conversation/${conversation('20')}`);
  });
});

// #16151: the notice of a form no Steward can read opens the screen where the
// worn hat assigns one, and stays text under a hat that cannot.
describe.each<'ios' | 'android'>(['ios', 'android'])('a notice about one issue on %s (#16618)', (platform) => {
  const [first, second, theirCase] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
  const notice = (id: string, copyKey: string, createdAt = '2026-12-30T07:00:00-05:00'): MemberNotification => ({
    ...result, id, kind: 'cases', copyKey, title: `Title ${copyKey}`, body: 'Body', createdAt, href: notificationDestination('cases', copyKey) ?? undefined });
  const row = (copyKey: string, index = 0) => [...buttons(`Title ${copyKey},`), ...buttons(`Open update: Title ${copyKey},`)][index]!;
  const press = async (copyKey: string, index = 0) => { await act(async () => { row(copyKey, index).click(); }); };
  beforeEach(() => { mocks.platform = platform; });

  it('opens that issue, asked for by the notice alone, and marks it read', async () => {
    mocks.notifications = [notice(first, 'case.member.closed')];
    mocks.rpc.mockResolvedValue({ data: { caseId: theirCase, part: 'member' }, error: null });
    await render();
    await press('case.member.closed');
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('open_case_notice', { p_notification_id: first });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(`/issue/${theirCase}`);
    expect(mocks.setRead).toHaveBeenCalledOnce();
  });

  it('keeps two of them apart, each with its own issue', async () => {
    mocks.notifications = [notice(first, 'case.member.closed'), notice(second, 'case.member.closed', '2026-12-29T07:00:00-05:00')];
    mocks.rpc.mockImplementation(async (_name: string, args: { p_notification_id: string }) => ({ data: { caseId: args.p_notification_id, part: 'member' }, error: null }));
    await render();
    await press('case.member.closed', 1);
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(`/issue/${second}`);
  });

  it.each([['steward', '/issue/'], ['coordinator', '/issue/'], ['admin', '/work'], [null, '/work']])('opens a committee member\'s issue under the hat %s at %s', async (hat, place) => {
    mocks.authorizedRoles = hat ? [hat] : [];
    mocks.notifications = [notice(first, 'case.steward.closed')];
    mocks.rpc.mockResolvedValue({ data: { caseId: theirCase, part: 'steward' }, error: null });
    await render();
    await press('case.steward.closed');
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(place === '/issue/' ? `/issue/${theirCase}` : place);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['the reader may no longer open the issue', async () => ({ data: null, error: null })],
    ['the server refuses', async () => ({ data: null, error: { code: '42501', message: 'authentication required' } })],
    ['the answer is lost', async () => { throw new TypeError('Network request failed'); }],
    ['the answer names no issue', async () => ({ data: { caseId: 'x', part: 'member' }, error: null })],
  ])('opens the list when %s', async (_why, answer) => {
    mocks.notifications = [notice(first, 'case.resolved')];
    mocks.rpc.mockImplementation(answer);
    await render();
    await press('case.resolved');
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/feature/cases');
  });

  it.each([['steward', '/feature/steward-caseload'], ['coordinator', '/work'], [null, '/work']])('opens the list a committee member works from under the hat %s: %s', async (hat, list) => {
    mocks.authorizedRoles = hat ? [hat] : [];
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    for (const copyKey of ['case.steward.closed', 'case.steward.reopened', 'case.steward.closed.several', 'case.steward.reopened.several']) {
      mocks.notifications = [notice(first, copyKey)];
      mocks.push.mockClear();
      await render();
      await press(copyKey);
      expect([copyKey, mocks.push.mock.calls]).toEqual([copyKey, [[list]]]);
    }
  });

  it('asks nothing for a notice about several issues', async () => {
    mocks.notifications = [notice(first, 'case.member.closed.several')];
    await render();
    await press('case.member.closed.several');
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/feature/cases');
  });

  it('opens the list after four seconds without an answer, and says meanwhile that it is working', async () => {
    vi.useFakeTimers();
    try {
      mocks.notifications = [{ ...notice(first, 'case.member.reopened'), readAt: '2026-12-30T08:00:00-05:00' }];
      mocks.rpc.mockReturnValue(new Promise(() => {}));
      await render();
      await press('case.member.reopened');
      expect(row('case.member.reopened').disabled).toBe(true);
      expect(container.querySelectorAll('[data-spinner]')).toHaveLength(1);
      expect(mocks.push).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
      expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/feature/cases');
      expect(row('case.member.reopened').disabled).toBe(false);
      expect(container.querySelectorAll('[data-spinner]')).toHaveLength(0);
    } finally { vi.useRealTimers(); }
  });

  it.each<[string, string[], string | null, string]>([
    ['the committee role ended, no issue named', [], null, '/work'],
    ['the committee role ended, the issue named', [], 'steward', '/work'],
    ['now Admin, the issue named', ['admin'], 'steward', '/work'],
    ['now campaign lead, no issue named', ['coordinator'], null, '/work'],
    ['now campaign lead, the issue named', ['coordinator'], 'steward', `/issue/${theirCase}`],
  ])('never opens the list of a role that ended during the look-up: %s', async (_when, roles, part, place) => {
    let answer = (_value: unknown) => {};
    mocks.rpc.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    mocks.authorizedRoles = ['steward'];
    mocks.notifications = [notice(first, 'case.steward.closed')];
    await render();
    await press('case.steward.closed');
    mocks.authorizedRoles = roles;
    await render();
    expect(mocks.push).not.toHaveBeenCalled();
    await act(async () => { answer({ data: part ? { caseId: theirCase, part } : null, error: null }); });
    expect(mocks.push.mock.calls).toEqual([[place]]);
  });

  it.each(['on another screen', 'back from another screen', 'signed out', 'after another press', 'after a filter', 'after Mark unread', 'after a pull to refresh', 'after Try again'])('moves nobody who is %s by then', async (where) => {
    let answer = (_value: unknown) => {};
    mocks.rpc.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const readTitle = 'Read before';
    mocks.notifications = [notice(first, 'case.member.closed'), result, { ...result, id: second, title: readTitle, readAt: '2026-12-30T08:00:00-05:00' }];
    await render();
    await press('case.member.closed');
    if (where === 'on another screen') { mocks.focused = false; await render(); }
    if (where === 'back from another screen') {
      mocks.focused = false; await render();
      mocks.focused = true; await render();
      expect(row('case.member.closed').disabled).toBe(false);
    }
    if (where === 'signed out') mocks.ownsAccount = false;
    if (where === 'after a pull to refresh') await act(async () => { mocks.pull!(); });
    if (where === 'after Try again') { mocks.error = 'offline'; await render(); await act(async () => { buttons('Try again')[0]!.click(); }); }
    if (where === 'after a filter') await act(async () => { buttons('Show all updates')[0]!.click(); });
    if (where === 'after Mark unread') await act(async () => { buttons(`Mark ${readTitle} unread`)[0]!.click(); });
    if (where === 'after another press') { await act(async () => { buttons(result.title)[0]!.click(); }); expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/feature/voting'); mocks.push.mockClear(); }
    await act(async () => { answer({ data: { caseId: theirCase, part: 'member' }, error: null }); });
    expect(mocks.push).not.toHaveBeenCalled();
  });

  const cover = async (up: boolean) => { mocks.covered = up; await render(); };
  it.each<[string, { caseId: string; part: string } | null, string]>([
    ['under the cover', { caseId: theirCase, part: 'member' }, `/issue/${theirCase}`],
    ['after the cover', { caseId: theirCase, part: 'member' }, `/issue/${theirCase}`],
    ['under the cover', null, '/feature/cases'],
  ])('keeps the press when the privacy cover comes up, with the answer %s (%j)', async (when, data, place) => {
    let answer = (_value: unknown) => {};
    mocks.rpc.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    mocks.notifications = [notice(first, 'case.member.closed')];
    await render();
    await press('case.member.closed');
    await cover(true);
    if (when === 'under the cover') await act(async () => { answer({ data, error: null }); });
    expect(mocks.push).not.toHaveBeenCalled();
    await cover(false);
    if (when === 'after the cover') await act(async () => { answer({ data, error: null }); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(place);
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it.each(['another campaign', 'another account', 'another screen', 'a later hour'])('drops the press when %s is there once the cover is gone', async (change) => {
    let answer = (_value: unknown) => {};
    mocks.rpc.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    mocks.notifications = [notice(first, 'case.member.closed')];
    await render();
    await press('case.member.closed');
    await cover(true);
    await act(async () => { answer({ data: { caseId: theirCase, part: 'member' }, error: null }); });
    if (change === 'another campaign') mocks.chapterID = 'alder';
    if (change === 'another account') mocks.ownsAccount = false;
    if (change === 'another screen') mocks.focused = false;
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(change === 'a later hour' ? now + 60_001 : now);
    await cover(false);
    clock.mockRestore();
    expect(mocks.push).not.toHaveBeenCalled();
  });
});

describe('a form that no committee member can read (#16151)', () => {
  const title = 'A form is waiting and no committee member can read it';
  const key = 'form.steward.missing';
  it.each<[string[], string | null]>([
    [['admin'], '/feature/chapter-memberships'], [['advisor'], '/feature/advisor?source=roles'], [['steward'], null], [[], null],
  ])('under the hats %j it leads to %s', async (hats, target) => {
    mocks.authorizedRoles = hats;
    mocks.notifications = [{
      id: 'n', kind: 'forms', title, copyKey: key, createdAt: '2026-12-24T20:00:00Z', readAt: null, organizationScoped: true, organizationID: 'org-1',
      body: 'This is in Alder North. The form may have a deadline. Assign a committee member so that somebody can read it.', href: notificationDestination('forms', key) ?? undefined,
    }];
    await render();
    expect(container.textContent).toContain(n('This is in Alder North.'));
    const linked = buttons(`${title},`);
    expect(linked).toHaveLength(target ? 1 : 0);
    if (!target) return;
    await act(async () => { linked[0]!.click(); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(target);
  });
});

// #15912: the notice that a chapter's case setup needs a look, as the database sends it.
describe('a campaign whose issue setup needs a look (#15912)', () => {
  it.each<['en' | 'es', string, string[], boolean]>([
    ['en', "Your campaign's issue setup needs a look", ['admin'], true], ['es', 'La configuración de asuntos de tu campaña necesita atención', ['admin'], true],
    ['en', "Your campaign's issue setup needs a look", ['steward'], false], ['es', 'La configuración de asuntos de tu campaña necesita atención', [], false],
  ])('in %s, "%s" under the hats %j leads to Home: %s', async (language, title, hats, opens) => {
    mocks.memberLanguage = language;
    mocks.authorizedRoles = hats;
    mocks.notifications = [{
      id: 'n', kind: 'general', title, copyKey: 'chapter.case_setup', createdAt: '2026-12-24T20:00:00Z', readAt: null,
      body: 'If a worker files an issue there, there may be nobody who can open it.', href: notificationDestination('general', 'chapter.case_setup') ?? undefined,
    }];
    await render();
    expect(container.textContent).toContain(title);
    const linked = buttons(`${title},`);
    expect(linked).toHaveLength(opens ? 1 : 0);
    if (!opens) return;
    await act(async () => { linked[0]!.click(); });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/(tabs)/home');
  });
});

// #13855, area 1: accepted handoff notice renders as one generic line in either
// language, re-renders on language switch, stays plain text (no link), and
// never rewrites authored or mismatched rows.
describe('accepted handoff notice parity (#13855, area 1)', () => {
  const handoffNotice = (title = 'Your committee member changed', overrides: Partial<MemberNotification> = {}): MemberNotification => ({
    id: 'handoff-1',
    kind: 'general',
    title,
    body: '',
    createdAt: '2026-12-16T20:00:00Z',
    readAt: null,
    href: notificationDestination('general', 'member_support.steward_changed') ?? undefined,
    ...overrides,
  });

  it('re-renders stored English and Spanish single-line notices when the worker switches language, with clean accessibility labels', async () => {
    mocks.memberLanguage = 'en';
    mocks.notifications = [handoffNotice('Your committee member changed')];
    await render();
    expect(container.textContent).toContain(n('Your committee member changed'));
    expect(buttons('Your committee member changed,')).toHaveLength(0);
    const enUnread = container.querySelector('[aria-label^="Your committee member changed, unread"]');
    expect(enUnread?.getAttribute('aria-label')).not.toContain(n(', , '));

    mocks.memberLanguage = 'es';
    await render();
    expect(container.textContent).toContain(n('Cambió tu miembro del comité'));
    expect(container.textContent).not.toContain(n('Your committee member changed'));
    const esUnread = container.querySelector('[aria-label^="Cambió tu miembro del comité, sin leer"]');
    expect(esUnread?.getAttribute('aria-label')).not.toContain(n(', , '));

    mocks.memberLanguage = 'en';
    mocks.notifications = [handoffNotice('Cambió tu miembro del comité', { readAt: '2026-12-16T21:00:00Z' })];
    await render();
    expect(container.textContent).toContain(n('Your committee member changed'));
    expect(container.textContent).not.toContain(n('Cambió tu miembro del comité'));
    const enRead = container.querySelector('[aria-label^="Your committee member changed,"]');
    expect(enRead?.getAttribute('aria-label')).not.toContain(n(', , '));
  });

  it('leaves mismatched or authored rows unchanged in both directions', () => {
    const asRow = (item: MemberNotification) => ({ ...item, notificationIDs: [item.id], oldestCreatedAt: item.createdAt });
    for (const item of [
      handoffNotice('Your committee member changed', { kind: 'cases' }),
      handoffNotice('Your committee member changed: authored detail'),
      handoffNotice('Your committee member changed', { body: 'Authored details' }),
    ]) {
      expect(localizeActivityRow(asRow(item), 'es')).toMatchObject({ title: item.title, body: item.body });
    }
    for (const item of [
      handoffNotice('Cambió tu miembro del comité', { kind: 'cases' }),
      handoffNotice('Cambió tu miembro del comité: detalle propio'),
      handoffNotice('Cambió tu miembro del comité', { body: 'Detalle propio' }),
    ]) {
      expect(localizeActivityRow(asRow(item), 'en')).toMatchObject({ title: item.title, body: item.body });
    }
  });

  it('keeps the activity-only Spanish key out of generic catalog lookups', () => {
    expect(nativeCatalogLabel('es', 'activity.member_support.steward_changed.title')).toBe('activity.member_support.steward_changed.title');
    expect(nativeCatalogLabel('es', 'Your committee member changed')).toBe('Your committee member changed');
  });
});

describe.each(setbacks)('signed-in Activity: $key', (notice) => {
  const fill = (text: string) => text.replace('{name}', () => 'Rui $&').replace('{chapter}', () => 'Árbol {name} ' + 'a'.repeat(110));
  const languages: ('en' | 'es')[] = ['en', 'es'];
  for (const language of languages) {
    it('reads either stored language in ' + language, async () => {
      mocks.memberLanguage = language;
      mocks.notifications = languages.map(stored => ({
        ...result, id: stored, kind: notice.kind, copyKey: notice.key, href: undefined,
        title: n(notice[stored][0]!), body: n(fill(notice[stored][1]!)),
      }));
      await render();
      expect(container.textContent?.split(n(fill(notice[language][1]!)))).toHaveLength(3);
      expect(mocks.setRead).not.toHaveBeenCalled();
    });
  }
});
