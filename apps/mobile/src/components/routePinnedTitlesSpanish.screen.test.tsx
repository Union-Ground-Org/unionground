// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../testing/reactNativeStandIn';
import type { MentionHit } from '../data/channelControls';
import { normalizeChannelControls, type ChannelControls } from '../lib/channelControlsShared';
import { notificationDestination } from '../lib/notificationKinds';
import type { MemberNotification } from '../models/member';
import type { NotificationHistoryCursor, NotificationHistoryPage } from '../services/supabase';
import palette from '../theme/palette.json';

type ChannelControlsModule = typeof import('../data/channelControls');
type ConfigurationResponse = {
  data: { organizationId: string; labelOverrides: Record<string, unknown> } | null;
  error: Error | null;
};
const port = vi.hoisted(() => ({
  language: 'es' as 'en' | 'es',
  dashboardLanguage: null as 'en' | 'es' | null,
  canGoBack: true,
  demo: false,
  demoHat: 'member' as 'member' | 'vp',
  switchSampleHat: vi.fn<() => Promise<boolean>>(),
  pathname: '/messages',
  width: 390,
  memberId: 'member-a',
  featureKey: 'unknown-workspace',
  organizationId: 'org-a',
  session: null as { access_token: string; user: { id: string } } | null,
  configurationRpc: vi.fn<(name: string) => Promise<ConfigurationResponse>>(),
  featureChapterLabel: vi.fn<(label?: string) => void>(),
  featureChaptersLabel: vi.fn<(label?: string) => void>(),
  notifications: [] as MemberNotification[],
  // #9530: the reader's delivered group clock (the starting zone unless a test sets one).
  zone: 'America/New_York',
  notificationHistoryScope: 'first-session',
  loadOlderNotifications: vi.fn<(userID: string, before: NotificationHistoryCursor) => Promise<NotificationHistoryPage>>(),
  push: vi.fn<(href: string) => void>(),
  loadControls: vi.fn<() => Promise<ChannelControls>>(),
  searchMentions: vi.fn<(query: string) => Promise<MentionHit[]>>(),
  resetNavigationUsage: vi.fn<(id: string) => Promise<void>>(),
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  const View = (props: Parameters<typeof native.View>[0] & { pointerEvents?: string }) => {
    const style = native.StyleSheet.flatten(props.style) as { position?: string; backgroundColor?: string } | undefined;
    return h('div', { 'data-noninteractive-backing': props.pointerEvents === 'none' && style?.position === 'absolute' && style.backgroundColor ? JSON.stringify(style) : undefined }, h(native.View, props));
  };
  return { ...native, View, useWindowDimensions: () => ({ ...native.Dimensions.get(), width: port.width }), Animated: { ...native.Animated, subtract: (value: number) => new native.Animated.Value(value) } };
});
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children?: ReactNode }) => h('div', null, children),
}));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: ({ children }: { children?: ReactNode }) => h('div', null, children) }));
vi.mock('expo-router', () => ({
  useNavigationContainerRef: () => ({ reset: vi.fn() }),
  useRouter: () => ({ back: vi.fn(), push: port.push, replace: vi.fn(), canGoBack: () => port.canGoBack }),
  useLocalSearchParams: () => ({ id: 'task-a', key: port.featureKey, page: 'unknown-page' }),
  Redirect: () => null, useIsFocused: () => true,
  usePathname: () => port.pathname,
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => palette['union-ground'] }));
vi.mock('../services/haptics', () => ({ haptics: { select: vi.fn() } }));
vi.mock('../services/demoRoleTip', () => ({ demoRoleTip: { markSeen: async () => undefined }, useDemoRoleTip: () => 'seen' })); // the one-time tip stays out of these trees
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => true }));
vi.mock('../lib/reduceTransparency', () => ({ useReduceTransparency: () => true }));
vi.mock('./ShineBorder', () => ({ ShineBorder: ({ children }: { children?: ReactNode }) => children }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: ({ children }: { children?: ReactNode }) => h('div', null, children), TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: port.zone }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', memberLanguage: port.language, authorizedRoles: [], organizationID: port.organizationId,
  sampleHat: port.demo ? port.demoHat : null,
  switchSampleHat: port.switchSampleHat, chapterMemberships: [],
  session: port.session ?? { user: { id: port.memberId } },
  notificationHistoryScope: port.notificationHistoryScope,
  captureAccountSessionGuard: () => {
    const memberId = port.memberId;
    return () => port.memberId === memberId;
  },
  dashboard: { member: { id: port.memberId, chapterID: 'chapter-a', language: port.dashboardLanguage ?? port.language }, notifications: port.notifications },
}) }));
vi.mock('./ChapterLeadershipCard', () => ({ ChapterLeadershipCard: () => null }));
vi.mock('./MemberInvitationCard', () => ({ MemberInvitationCard: () => null }));
vi.mock('./MemberLocalProfileCard', () => ({ MemberLocalProfileCard: () => null }));
vi.mock('./FunctionDeck', () => ({ functionIcons: {} }));
vi.mock('../services/unionCatalog', () => ({}));
vi.mock('../features/onboardingGuide/OnboardingGuideCard', () => ({ GuidedListToggle: () => null, OnboardingGuideCard: () => null, OnboardingGuideLoadFailedCard: () => null }));
vi.mock('../features/onboardingGuide/useOnboardingGuide', () => ({ useOnboardingGuide: () => ({ guide: { progressiveDisclosureActive: false }, loadFailed: false, showAll: true, setShowAll: vi.fn() }) }));
vi.mock('../data/channelControls', async (original) => {
  const actual = await original<ChannelControlsModule>();
  actual.channelControlsApi.load = port.loadControls;
  actual.channelControlsApi.searchMentions = port.searchMentions;
  return actual;
});
vi.mock('./WorkflowActions', () => ({ WorkflowActions: () => null }));
vi.mock('../lib/connectedWorkflows', () => ({ connectedWorkflowApi: () => null }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => null), getSupabaseClient: () => null,
  loadEarlierMemberNotifications: port.loadOlderNotifications,
  createCapturedSessionRpcClient: () => ({ rpc: port.configurationRpc }),
}));
vi.mock('../lib/taskConversationLoad', () => ({ loadTaskConversation: async () => ({ messages: [], more: false, canReply: false }), isTaskConversationRefusal: () => false }));

vi.mock('../state/useLowData', () => ({ useLowData: () => ({ signals: { connected: true } }) }));
vi.mock('../services/offlineAvailability', () => ({}));
vi.mock('../services/navUsageStore', () => ({ resetNativeNavUsage: port.resetNavigationUsage }));
vi.mock('../services/publicLearningDownloads', () => ({
  readPublicLearningLibrary: async () => ({ enabled: false, downloads: [], bytes: 0 }),
}));
vi.mock('../features/FeatureScreen', async () => {
  const { Screen } = await import('./ui');
  return { FeatureScreen: ({ chapterLabel, chaptersLabel }: { chapterLabel?: string; chaptersLabel?: string }) => {
    port.featureChapterLabel(chapterLabel);
    port.featureChaptersLabel(chaptersLabel);
    return h(Screen);
  } };
});
vi.mock('../features/TaskDocumentHandoffProvider', () => ({ TaskDocumentHandoffProvider: ({ children }: { children?: ReactNode }) => children }));
vi.mock('expo-linking', () => ({ openURL: vi.fn() }));

import NotificationsScreen from '../../app/notifications';
import { OfflineAvailabilityScreen } from '../features/OfflineAvailabilityScreen';
import MentionsRoute from '../../app/mentions';
import TaskConversationRoute from '../../app/task-conversation/[id]';
import FeatureRoute from '../../app/feature/[key]';
import LegalRoute from '../../app/legal/[page]';
import CatchUpRoute from '../../app/catch-up';
import { loadMemberConfiguration } from '../services/memberSwitches';
import { HatSwitcher } from './HatSwitcher';
import { SampleNetworkLimitError } from '../services/sampleSession';
import { endHatSwitchCover, NoticeAnnouncementsDeferred } from '../lib/hatSwitchCover';
import { NavUsageResetCard } from '../features/home/NavUsage';
import { homeScrollOffset, resetHomeScrollOffset, setDockSuppressed, syncHomeAwayFromTop, syncHomeDrawerReveal } from '../lib/chrome';
import UnionScreen from '../../app/(tabs)/campaign';

let screen: Rendered | null = null;
const controlsOn = normalizeChannelControls({ available: true, switches: { mentionSearch: true } });
port.loadControls.mockResolvedValue(controlsOn);
port.searchMentions.mockResolvedValue([]);
afterEach(async () => {
  await screen?.unmount();
  screen = null;
  setPlatform('ios');
  port.language = 'es';
  port.canGoBack = true;
  port.demo = false;
  port.demoHat = 'member';
  port.switchSampleHat.mockReset();
  endHatSwitchCover();
  vi.useRealTimers();
  port.pathname = '/messages';
  port.width = 390;
  resetHomeScrollOffset();
  setDockSuppressed(false);
  syncHomeDrawerReveal(0);
  port.dashboardLanguage = null;
  port.memberId = 'member-a';
  port.featureKey = 'unknown-workspace';
  port.organizationId = 'org-a';
  port.session = null;
  port.notifications = [];
  port.zone = 'America/New_York';
  port.notificationHistoryScope = 'first-session';
  port.loadOlderNotifications.mockReset();
  port.push.mockClear();
  vi.restoreAllMocks();
  port.loadControls.mockReset().mockResolvedValue(controlsOn);
  port.searchMentions.mockReset().mockResolvedValue([]);
  port.configurationRpc.mockReset();
  port.resetNavigationUsage.mockReset();
  port.featureChapterLabel.mockClear();
  port.featureChaptersLabel.mockClear();
});

it.each([
  { language: 'en', platform: 'ios', label: 'Section', title: 'My section' },
  { language: 'es', platform: 'android', label: 'Sección', title: 'Mi sección' },
] satisfies { language: 'en' | 'es'; platform: 'ios' | 'android'; label: string; title: string }[])('uses the already requested organization label in the campaign title on $platform', async ({ language, platform, label, title }) => {
  setPlatform(platform);
  port.language = language;
  port.featureKey = 'chapter';
  const session = { access_token: `chapter-${language}`, user: { id: port.memberId } };
  port.session = session;
  port.configurationRpc.mockResolvedValue({ data: { organizationId: 'org-a', labelOverrides: { 'term.chapter': label } }, error: null });
  // The root navigation recorder starts this same session's read.
  await loadMemberConfiguration(session as Parameters<typeof loadMemberConfiguration>[0]);

  screen = await render(h(FeatureRoute));
  expect(getExposed(screen.container, title).getAttribute('role')).toBe('header');
  expect(port.featureChapterLabel).toHaveBeenLastCalledWith(label);
  expect(port.configurationRpc.mock.calls).toEqual([['get_member_organization_configuration']]);
});

// #13579 area 3: tasks is no longer a titled screen; its route opens My work.
it.each<['chapter-notices' | 'admin' | 'voting' | 'chapter-health', 'en' | 'es', string, string | undefined]>([
  ['chapter-notices', 'en', 'Shop notices', 'Shop'],
  ['chapter-notices', 'es', 'Avisos de la campaña', undefined],
  ['admin', 'en', 'Workspace admin', 'Shop'],
  ['admin', 'es', 'Administración del espacio de trabajo', undefined],
  ['voting', 'en', 'Voting', 'Shop'],
  ['voting', 'es', 'Votaciones', undefined],
  ['chapter-health', 'en', 'Health portfolio', 'Shop'],
  ['chapter-health', 'es', 'Panorama de salud', undefined],
])('keeps the pinned header and destination name aligned for %s (%s)', async (featureKey, language, title, label) => {
  port.language = language;
  port.featureKey = featureKey;
  port.session = { access_token: `${featureKey}-${language}`, user: { id: port.memberId } };
  port.configurationRpc.mockResolvedValue({ data: { organizationId: 'org-a', labelOverrides: { 'term.chapter': 'Shop' } }, error: null });

  screen = await render(h(FeatureRoute));
  expect(getExposed(screen.container, title).getAttribute('role')).toBe('header');
  expect(port.featureChapterLabel).toHaveBeenLastCalledWith(label);
  expect(port.configurationRpc.mock.calls).toEqual(language === 'en' ? [['get_member_organization_configuration']] : []);
});

it.each([
  { name: 'unconfigured', data: { organizationId: 'org-a', labelOverrides: {} }, error: null },
  { name: 'invalid', data: { organizationId: 'org-a', labelOverrides: { 'term.chapter': '<bad label>' } }, error: null },
  { name: 'unavailable', data: null, error: new Error('read failed') },
])('keeps the default title when the organization label is $name', async ({ name, data, error }) => {
  port.featureKey = 'chapter';
  port.session = { access_token: `chapter-${name}`, user: { id: port.memberId } };
  port.configurationRpc.mockResolvedValue({ data, error });

  screen = await render(h(FeatureRoute));
  expect(getExposed(screen.container, 'Mi campaña')).toBeTruthy();
  expect(port.featureChapterLabel).toHaveBeenLastCalledWith(undefined);
  expect(port.configurationRpc).toHaveBeenCalledTimes(1);
});

it.each<['en' | 'es', string | undefined, string]>([
  ['en', 'Local branches', 'Local branches'],
  ['en', undefined, 'Campaigns'],
  ['es', 'Local branches', 'Campañas'],
])('uses the configured Campaigns list plural only in English (%s, %s)', async (language, plural, title) => {
  port.language = language;
  port.featureKey = 'chapters';
  port.session = { access_token: `chapters-${language}-${plural ?? 'unset'}`, user: { id: port.memberId } };
  port.configurationRpc.mockResolvedValue({ data: { organizationId: 'org-a', labelOverrides: { 'term.chapter': 'Branch', 'term.chapters': plural } }, error: null });

  screen = await render(h(FeatureRoute));
  expect(getExposed(screen.container, title).getAttribute('role')).toBe('header');
  expect(port.featureChapterLabel).toHaveBeenLastCalledWith(language === 'en' ? 'Branch' : undefined);
  expect(port.featureChaptersLabel).toHaveBeenLastCalledWith(language === 'en' ? plural : undefined);
  expect(port.configurationRpc.mock.calls).toEqual(language === 'en' ? [['get_member_organization_configuration']] : []);
});

it('uses the default title until a configuration read matches the new organization', async () => {
  port.featureKey = 'chapter';
  port.language = 'en';
  port.session = { access_token: 'chapter-organization-switch', user: { id: port.memberId } };
  const next = { data: { organizationId: 'org-b', labelOverrides: { 'term.chapter': 'FLD unit' } }, error: null };
  let finishRead!: (value: typeof next) => void;
  const pending = new Promise<typeof next>((resolve) => { finishRead = resolve; });
  port.configurationRpc
    .mockResolvedValueOnce({ data: { organizationId: 'org-a', labelOverrides: { 'term.chapter': 'Section' } }, error: null })
    .mockReturnValueOnce(pending);

  screen = await render(h(FeatureRoute));
  expect(getExposed(screen.container, 'My section')).toBeTruthy();
  port.organizationId = 'org-b';
  await screen.rerender(h(FeatureRoute));
  expect(getExposed(screen.container, 'My campaign')).toBeTruthy();
  expect(exposedNames(screen.container)).not.toContain('My section');
  await act(async () => finishRead(next));
  expect(getExposed(screen.container, 'My FLD unit')).toBeTruthy();
  expect(port.configurationRpc).toHaveBeenCalledTimes(2);
});

it('shares one scope refresh and conceals the other organization’s term if the refresh still returns it', async () => {
  port.featureKey = 'chapter';
  port.organizationId = 'org-b';
  const session = { access_token: 'chapter-shared-scope-refresh', user: { id: port.memberId } };
  port.session = session;
  port.configurationRpc.mockResolvedValue({ data: { organizationId: 'org-a', labelOverrides: { 'term.chapter': 'Sección' } }, error: null });
  await loadMemberConfiguration(session as Parameters<typeof loadMemberConfiguration>[0]);

  screen = await render(h('div', null, h(FeatureRoute), h(FeatureRoute)));
  expect(exposedNames(screen.container).filter((name) => name === 'Mi campaña')).toHaveLength(2);
  expect(exposedNames(screen.container)).not.toContain('Mi sección');
  expect(port.configurationRpc).toHaveBeenCalledTimes(2);
});

it('ignores a pending campaign label when the signed-in account changes', async () => {
  port.featureKey = 'chapter';
  port.session = { access_token: 'chapter-first-account', user: { id: 'first' } };
  let finishOldRead!: (value: ConfigurationResponse) => void;
  const oldRead = new Promise<ConfigurationResponse>((resolve) => { finishOldRead = resolve; });
  port.configurationRpc.mockReturnValueOnce(oldRead)
    .mockResolvedValueOnce({ data: { organizationId: 'org-a', labelOverrides: {} }, error: null });

  screen = await render(h(FeatureRoute));
  port.session = { access_token: 'chapter-second-account', user: { id: 'second' } };
  await screen.rerender(h(FeatureRoute));
  await act(async () => finishOldRead({ data: { organizationId: 'org-a', labelOverrides: { 'term.chapter': 'Sección' } }, error: null }));
  expect(exposedNames(screen.container)).not.toContain('Mi sección');
  expect(getExposed(screen.container, 'Mi campaña')).toBeTruthy();
  expect(port.configurationRpc).toHaveBeenCalledTimes(2);
});

it('uses the English issue label only in the organization that supplied it', async () => {
  port.featureKey = 'cases';
  port.language = 'en';
  const session = { access_token: 'cases-organization-switch', user: { id: port.memberId } };
  port.session = session;
  const next = { data: { organizationId: 'org-b', labelOverrides: { 'nav.myCases': 'Representation matters' } }, error: null };
  let finishRead!: (value: typeof next) => void;
  const pending = new Promise<typeof next>((resolve) => { finishRead = resolve; });
  port.configurationRpc
    .mockResolvedValueOnce({ data: { organizationId: 'org-a', labelOverrides: { 'nav.myCases': 'Issue ledger' } }, error: null })
    .mockReturnValueOnce(pending);
  await loadMemberConfiguration(session as Parameters<typeof loadMemberConfiguration>[0]);

  screen = await render(h(FeatureRoute));
  expect(getExposed(screen.container, 'Issue ledger').getAttribute('role')).toBe('header');
  expect(port.configurationRpc).toHaveBeenCalledTimes(1);
  port.organizationId = 'org-b';
  await screen.rerender(h(FeatureRoute));
  expect(getExposed(screen.container, 'My issues')).toBeTruthy();
  expect(exposedNames(screen.container)).not.toContain('Issue ledger');
  await act(async () => finishRead(next));
  expect(getExposed(screen.container, 'Representation matters')).toBeTruthy();

  port.language = 'es';
  await screen.rerender(h(FeatureRoute));
  expect(getExposed(screen.container, 'Mis asuntos')).toBeTruthy();
  expect(exposedNames(screen.container)).not.toContain('Representation matters');
});

it.each([44, '', 'A'.repeat(41), '<markup>', 'Cases\u0000'])('keeps the default issue label for malformed configuration (%j)', async (label) => {
  port.featureKey = 'cases';
  port.language = 'en';
  port.session = { access_token: `case-label-${JSON.stringify(label)}`, user: { id: port.memberId } };
  port.configurationRpc.mockResolvedValue({ data: { organizationId: 'org-a', labelOverrides: { 'nav.myCases': label } }, error: null });

  screen = await render(h(FeatureRoute));
  expect(getExposed(screen.container, 'My issues')).toBeTruthy();
});

it.each<['en' | 'es', 'ios' | 'android', string]>([
  ['en', 'ios', 'Contract & rights'],
  ['es', 'android', 'Derechos de organización'],
])('uses the rights route title supplied for %s', async (language, platform, title) => {
  setPlatform(platform);
  port.featureKey = 'rights';
  port.language = language;
  const session = { access_token: `route-rights-${language}`, user: { id: port.memberId } };
  port.session = session;
  port.configurationRpc.mockResolvedValue({ data: { organizationId: 'org-a', labelOverrides: { 'nav.knowRights': 'Contract & rights' } }, error: null });
  await loadMemberConfiguration(session as Parameters<typeof loadMemberConfiguration>[0]);

  screen = await render(h(FeatureRoute));
  expect(getExposed(screen.container, title).getAttribute('role')).toBe('header');
  expect(port.configurationRpc.mock.calls).toEqual([['get_member_organization_configuration']]);
  if (language === 'es') expect(exposedNames(screen.container)).not.toContain('Contract & rights');
});

it.each<['en' | 'es', string]>([
  ['en', 'Organizing rights'],
  ['es', 'Derechos de organización'],
])('uses the desktop rights guide title by default in %s', async (language, title) => {
  port.featureKey = 'rights';
  port.language = language;
  screen = await render(h(FeatureRoute));
  expect(getExposed(screen.container, title).getAttribute('role')).toBe('header');
});

// Keep the real PinnedHeaderScreen and Heading: their exact-name suppression
// must work together, including the painted title hidden from screen readers.
describe.each<'ios' | 'android'>(['ios', 'android'])('route titles on %s', (platform) => {
  describe.each<'en' | 'es'>(['en', 'es'])('%s', (language) => {
    it.each([
      { Route: MentionsRoute, english: 'Your mentions', spanish: 'Tus menciones' },
      { Route: TaskConversationRoute, english: 'Task conversation', spanish: 'Conversación de la tarea' },
    ])('paints and announces $english once', async ({ Route, english, spanish }) => {
      setPlatform(platform); port.language = language;
      screen = await render(h(Route));
      const expected = language === 'es' ? spanish : english;
      const isPageTitle = (text: string | null) => text === english || text === spanish;
      const painted = [...screen.container.querySelectorAll('span')].filter((span) => isPageTitle(span.textContent));
      expect(painted.map((span) => span.textContent)).toEqual([expected]);
      expect(exposedNames(screen.container).filter(isPageTitle)).toEqual([expected]);
      expect(getExposed(screen.container, expected).getAttribute('role')).toBe('header');
    });
  });
});

describe('Spanish labels on the icon-only pinned header', () => {
  it.each([
    { name: 'Activity', Route: NotificationsScreen },
    { name: 'Saved guides and notes', Route: OfflineAvailabilityScreen },
  ])('names Home in Spanish on a cold entry to $name', async ({ Route }) => {
    port.language = 'es';
    port.canGoBack = false;
    screen = await render(h(Route));
    expect(screen.container.querySelector('[role="button"][aria-label="Inicio"]')).not.toBeNull();
    expect(screen.container.querySelector('[aria-label="Home"]')).toBeNull();
  });

  // Ledger 1827b: Catch up passes the active language to PinnedHeaderScreen so
  // the header Back/Home accessibility label matches English or Spanish on both phones.
  it.each<['ios' | 'android', 'en' | 'es', boolean, string, string]>([
    ['ios', 'en', true, 'Back', 'Atrás'],
    ['ios', 'es', true, 'Atrás', 'Back'],
    ['android', 'en', true, 'Back', 'Atrás'],
    ['android', 'es', true, 'Atrás', 'Back'],
    ['ios', 'en', false, 'Home', 'Inicio'],
    ['ios', 'es', false, 'Inicio', 'Home'],
  ])('labels the %s Catch up header control in %s (canGoBack=%s)', async (platform, language, canGoBack, expected, forbidden) => {
    setPlatform(platform);
    port.language = language;
    port.canGoBack = canGoBack;
    screen = await render(h(CatchUpRoute));
    expect(getExposed(screen.container, expected).getAttribute('role')).toBe('button');
    expect(screen.container.querySelector(`[role="button"][aria-label="${forbidden}"]`)).toBeNull();
  });
});

// #9530: an update's time is on the reader's group clock with its zone and year, in the member language.
it.each<['en' | 'es', 'ios' | 'android', string]>([
  ['en', 'ios', 'Nov 28, 2026, 9:00 AM PST'],
  ['es', 'android', '28 nov 2026, 9:00 a. m. PST'],
])('shows Activity update times on the group clock in %s on %s', async (language, platform, time) => {
  setPlatform(platform);
  port.language = language;
  port.demo = true;
  port.zone = 'America/Los_Angeles';
  port.pathname = '/notifications';
  port.notifications = [{ id: 'clock', title: 'Workload reminder', body: 'Workplace log', kind: 'workload', href: undefined, createdAt: '2026-11-28T17:00:00Z', readAt: '2026-11-28T17:00:00Z' }];
  screen = await render(h(NotificationsScreen));
  // #15425: the visible time keeps no-break spaces (wrapMeta).
  expect(screen.container.textContent?.replaceAll('\u00a0', ' ')).toContain(time);
  expect(exposedNames(screen.container).some((name) => name.includes(time))).toBe(true);
});

it.each<['en' | 'es', 'ios' | 'android', string, string, string]>([
  ['en', 'ios', '2026-11-23T01:30:00+01:00', 'Nov 22, 2026, 4:30 PM PST', 'Time unavailable'],
  ['es', 'android', '2026-11-23 00:30:00.123456+00', '22 nov 2026, 4:30 p. m. PST', 'Hora no disponible'],
])('requires a real offset-bearing Activity timestamp in %s on %s', async (language, platform, timestamp, time, fallback) => {
  setPlatform(platform);
  port.language = language;
  port.demo = true;
  port.zone = 'America/Los_Angeles';
  port.pathname = '/notifications';
  const malformed = ['2026-11-23', '2026-11-23T00:30:00', '2026-02-30T00:30:00Z'];
  port.notifications = [...malformed, timestamp].map((createdAt, index) => ({
    id: String(index), title: `Update ${index + 1}`, body: 'Clock test',
    kind: 'workload', createdAt, readAt: '2026-11-24T00:00:00Z',
  }));

  screen = await render(h(NotificationsScreen));
  const names = exposedNames(screen.container);
  for (const [index] of malformed.entries()) {
    expect(names.some((name) => name.includes(`Update ${index + 1}`) && name.endsWith(`, ${fallback}`))).toBe(true);
  }
  expect(names.some((name) => name.includes('Update 4') && name.endsWith(`, ${time}`))).toBe(true);
  expect(screen.container.textContent).toContain(fallback);
  // #15425: the visible time keeps no-break spaces (wrapMeta).
  expect(screen.container.textContent?.replaceAll('\u00a0', ' ')).toContain(time);
});

it.each([
  { language: 'en', platform: 'ios', reminder: 'Workload reminder', receipt: 'Workplace log received', destination: 'Workplace log' },
  { language: 'es', platform: 'android', reminder: 'Recordatorio de carga de trabajo', receipt: 'Registro de carga recibido', destination: 'Registro del centro de trabajo' },
] satisfies { language: 'en' | 'es'; platform: 'ios' | 'android'; reminder: string; receipt: string; destination: string }[])('opens the named Workplace log from Activity on $platform', async ({ language, platform, reminder, receipt, destination }) => {
  setPlatform(platform);
  port.language = language;
  port.demo = true;
  port.pathname = '/notifications';
  const createdAt = '2026-11-28T17:00:00Z';
  const href = notificationDestination('workload') ?? undefined;
  port.notifications = [reminder, receipt].map((title, id) => ({
    id: String(id), title, body: destination, kind: 'workload', href, createdAt, readAt: createdAt,
  }));
  screen = await render(h(NotificationsScreen));
  for (const title of [reminder, receipt]) {
    const name = exposedNames(screen.container).find(label => label.includes(`${title},`));
    expect(name).toBeDefined();
    await press(getExposed(screen.container, name!));
  }
  expect(port.push.mock.calls).toEqual([['/feature/workload'], ['/feature/workload']]);

  port.pathname = '/feature/workload';
  port.featureKey = 'workload';
  await screen.rerender(h(FeatureRoute));
  expect(screen.container.textContent).toContain(destination);
});

it.each<['en' | 'es', 'ios' | 'android', string, string]>([
  ['en', 'ios', 'Sam set a reminder for channel staff', 'Open Messages, then Reminders, to read it.'],
  ['es', 'android', 'Sam dejó un recordatorio para el equipo del canal', 'Abre Mensajes y luego Recordatorios para leerlo.'],
])('opens staff Reminders from Activity in %s on %s', async (language, platform, title, body) => {
  setPlatform(platform);
  port.language = language;
  port.pathname = '/notifications';
  const createdAt = '2026-11-28T17:00:00Z';
  port.notifications = [{
    id: 'channel-reminder', kind: 'messages', title, body, createdAt, readAt: createdAt,
    href: notificationDestination('messages', 'reminder.here') ?? undefined,
  }];
  screen = await render(h(NotificationsScreen));
  const name = exposedNames(screen.container).find(label => label.includes(title) && label.includes(body));
  expect(name).toBeDefined();
  await press(getExposed(screen.container, name!));
  expect(port.push.mock.calls).toEqual([['/reminders']]);
});

it.each<{ platform: 'ios' | 'android'; language: 'en' | 'es'; label: string; failure: string }>([
  { platform: 'ios', language: 'en', label: 'Load older updates', failure: 'Older updates could not load.' },
  { platform: 'android', language: 'es', label: 'Cargar novedades anteriores', failure: 'No se pudieron cargar las novedades anteriores.' },
])('reaches an alert beyond the dashboard window from $language Activity on $platform', async ({ platform, language, label, failure }) => {
  setPlatform(platform);
  port.language = language;
  port.demo = true;
  port.notifications = Array.from({ length: 200 }, (_, index) => ({
    id: `recent-${index}`, title: `Novedad ${index}`, body: 'Actualización', kind: 'general',
    createdAt: '2026-12-02T01:00:00Z', readAt: '2026-12-02T02:00:00Z',
  }));
  port.loadOlderNotifications.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
    notifications: [{
      id: 'oldest', title: 'Novedad del año pasado', body: 'Actualización', kind: 'general',
      createdAt: '2025-12-03T01:00:00Z', readAt: '2025-12-03T02:00:00Z',
    }],
    earlierCursor: null,
  });
  screen = await render(h(NotificationsScreen));
  const loadOlder = () => getExposed(screen!.container, label);
  await press(loadOlder());
  expect(screen.container.textContent).toContain(failure);
  expect(screen.container.textContent).toContain('Novedad 199');
  await press(loadOlder());
  expect(port.loadOlderNotifications).toHaveBeenNthCalledWith(2, 'member-a', {
    id: 'recent-199', createdAt: '2026-12-02T01:00:00Z',
  });
  expect(screen.container.textContent).toContain('Novedad del año pasado');
  expect(exposedNames(screen.container)).not.toContain(label);
  port.notificationHistoryScope = 'replacement-session';
  await screen.rerender(h(NotificationsScreen));
  expect(screen.container.textContent).not.toContain('Novedad del año pasado');
  expect(exposedNames(screen.container)).toContain(label);
});

it('opens worker Meetings from new-event and reminder rows in Activity', async () => {
  port.language = 'en';
  port.demo = true;
  port.pathname = '/notifications';
  const createdAt = '2026-11-28T17:00:00Z';
  const notices = [
    { copyKey: 'event.created', title: 'New union meeting' },
    { copyKey: 'event.reminder', title: 'Meeting coming up' },
  ];
  port.notifications = notices.map(({ copyKey, title }, id) => ({
    id: String(id),
    title,
    body: 'Open Meetings for the details.',
    kind: 'events',
    href: notificationDestination('events', copyKey) ?? undefined,
    createdAt,
    readAt: createdAt,
  }));
  screen = await render(h(NotificationsScreen));
  for (const { title } of notices) {
    const name = exposedNames(screen.container).find(label => label.includes(`${title},`));
    expect(name).toBeDefined();
    await press(getExposed(screen.container, name!));
  }
  expect(port.push.mock.calls).toEqual([['/feature/events'], ['/feature/events']]);
});

it.each<['en' | 'es', 'ios' | 'android', string, string, string, string]>([
  ['en', 'ios', 'Your issue was reopened', 'A practice resolution was undone. Open Issues to see its current status.', 'Co-sign invitation', 'A worker invited you to co-sign a group workplace issue. Open Forms to review and accept or decline.'],
  ['es', 'android', 'Tu asunto se reabrió', 'Se deshizo una resolución de práctica. Abre Asuntos para ver su estado actual.', 'Invitación para cofirmar', 'Un trabajador te invitó a cofirmar un asunto laboral de grupo. Abre Formularios para revisarlo y aceptar o rechazar.'],
])('opens the named Issues and Forms screens in %s on %s', async (language, platform, caseTitle, caseBody, formTitle, formBody) => {
  setPlatform(platform);
  port.language = language;
  port.pathname = '/notifications';
  const createdAt = '2026-11-28T17:00:00Z';
  port.notifications = [
    { id: 'case', title: caseTitle, body: caseBody, kind: 'cases', href: notificationDestination('cases', 'case.reopened') ?? undefined, createdAt, readAt: createdAt },
    { id: 'form', title: formTitle, body: formBody, kind: 'forms', href: notificationDestination('forms', 'cosign.invited') ?? undefined, createdAt, readAt: createdAt },
  ];
  screen = await render(h(NotificationsScreen));
  for (const { title, body } of port.notifications) {
    const name = exposedNames(screen.container).find(label => label.includes(title) && label.includes(body));
    expect(name).toBeDefined();
    await press(getExposed(screen.container, name!));
  }
  expect(port.push.mock.calls).toEqual([['/feature/cases'], ['/feature/forms']]);
});

it('shows the network wait in the role menu when it stays mounted', async () => {
  port.demo = true;
  port.language = 'es';
  port.switchSampleHat.mockRejectedValue(new SampleNetworkLimitError());
  screen = await render(h(HatSwitcher));
  await press(getExposed(screen.container, 'Demostración, cambiar de rol, Trabajador'));
  await press(getExposed(screen.container, 'Presidencia de campaña'));
  expect(screen.container.textContent).toContain('Esta red alcanzó el límite de intentos de acceso a la demostración. Espera 15 minutos antes de volver a intentarlo.');
  expect(port.switchSampleHat).toHaveBeenCalledOnce();
});

it.each<['android' | 'ios', 'en' | 'es', string, string, string, string]>([
  ['android', 'en', 'Demo, switch role, Worker', 'Campaign chair', 'Close role menu', 'Could not switch roles. Try again.'],
  ['ios', 'es', 'Demostración, cambiar de rol, Trabajador', 'Presidencia de campaña', 'Cerrar el menú de roles', 'No se pudo cambiar de rol. Inténtalo de nuevo.'],
])('announces a role failure once after uncovering the menu, including retry on %s', async (os, lang, trigger, role, close, message) => {
  setPlatform(os);
  port.demo = true;
  port.language = lang;
  port.switchSampleHat.mockRejectedValue(new Error('refused'));
  vi.useFakeTimers();
  const direct = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const queued = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
  const focus = vi.spyOn(AccessibilityInfo, 'setAccessibilityFocus');
  const menu = (covered: boolean) => h(NoticeAnnouncementsDeferred.Provider, { value: covered }, h(HatSwitcher));
  screen = await render(menu(false));
  const mounted = screen;
  const tap = (label: string) => press(getExposed(mounted.container, label));
  const flush = async () => { await act(async () => { await vi.runOnlyPendingTimersAsync(); }); };
  await tap(trigger);
  await mounted.rerender(menu(true));
  await tap(role);
  expect(mounted.container.textContent).toContain(message);
  await flush();
  expect(direct).not.toHaveBeenCalled();
  expect(queued).not.toHaveBeenCalled();
  await mounted.rerender(menu(false));
  await flush();
  const output = os === 'ios' ? queued : direct;
  expect(output).toHaveBeenCalledTimes(1);
  if (os === 'ios') expect(queued).toHaveBeenCalledWith(message, { queue: true });
  else expect(direct).toHaveBeenCalledWith(message);
  await mounted.rerender(menu(true));
  await mounted.rerender(menu(false));
  await flush();
  expect(output).toHaveBeenCalledTimes(1);
  await tap(role);
  await flush();
  expect(output).toHaveBeenCalledTimes(2);
  await tap(role);
  await tap(close);
  await flush();
  expect(output).toHaveBeenCalledTimes(2);
  expect(os === 'ios' ? direct : queued).not.toHaveBeenCalled();
  expect(focus).not.toHaveBeenCalled();
});

it('drops a late switch failure when the user has left the menu and reopened it', async () => {
  port.language = 'en';
  port.demo = true;
  setPlatform('android');
  const direct = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
  let refuse!: () => void;
  port.switchSampleHat.mockImplementationOnce(() => new Promise<boolean>((_, reject) => {
    refuse = () => reject(new Error('old request'));
  }));
  const menu = (covered: boolean) => h(NoticeAnnouncementsDeferred.Provider, { value: covered }, h(HatSwitcher));
  screen = await render(menu(false));
  const { container } = screen;
  const trigger = 'Demo, switch role, Worker';
  await press(getExposed(container, trigger));
  await press(getExposed(container, 'Campaign chair'));
  port.pathname = '/home';
  await screen.rerender(menu(true));
  await press(getExposed(container, trigger));
  await act(async () => refuse());
  await screen.rerender(menu(false));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(getExposed(container, 'Worker').getAttribute('aria-selected')).toBe('true');
  expect(container.textContent).not.toContain('Could not switch roles. Try again.');
  expect(direct).not.toHaveBeenCalled();
});

it('opens and dismisses the translated demo role menu', async () => {
  setPlatform('android');
  port.demo = true;
  port.pathname = '/home';
  screen = await render(h(HatSwitcher));
  const trigger = getExposed(screen.container, 'Demostración, cambiar de rol, Trabajador');
  expect(trigger.textContent).toContain('DEMO · Trabajador');
  await press(trigger);
  expect(getExposed(screen.container, 'Trabajador').getAttribute('aria-selected')).toBe('true');
  expect.soft(getExposed(screen.container, 'Cerrar el menú de roles').textContent).toBe('Cerrar');
  expect(exposedNames(screen.container)).not.toContain('Switch role');
  await press(getExposed(screen.container, 'Cerrar el menú de roles'));
  expect(getExposed(screen.container, 'Demostración, cambiar de rol, Trabajador')).toBeTruthy();
});

it.each<['ios' | 'android', number, string, string]>([
  ['ios', 320, '/work', 'DEMO · Trabajador'],
  ['android', 360, '/campaign', 'DEMO'],
  ['ios', 430, '/conversation/conversation-a', 'DEMO'],
  ['android', 360, '/channel/channel-a', 'DEMO'],
  ['ios', 390, '/account', 'DEMO'],
])('keeps only the DEMO capsule visible on %s at %spt on %s', async (os, width, pathname, visibleLabel) => {
  setPlatform(os);
  port.width = width;
  port.demo = true;
  port.pathname = pathname;
  screen = await render(h(HatSwitcher));
  const label = 'Demostración, cambiar de rol, Trabajador';
  const trigger = getExposed(screen.container, label);
  expect(trigger.textContent?.trim()).toBe(visibleLabel);
  expect(trigger.querySelector('[data-noninteractive-backing]')).toBeNull();
  await press(trigger);
  expect(getExposed(screen.container, 'Trabajador').getAttribute('aria-selected')).toBe('true');
  await press(getExposed(screen.container, 'Cerrar el menú de roles'));

  port.pathname = '/home';
  await screen.rerender(h(HatSwitcher, { scrollsWithHome: true }));
  expect(getExposed(screen.container, label).querySelector('[data-noninteractive-backing]')).toBeNull();
});

it('keeps the campaign chair switcher visible on Work after Back to a scrolled Home', async () => {
  setPlatform('ios');
  port.language = 'en';
  port.demo = true;
  port.demoHat = 'vp';
  port.pathname = '/home';
  screen = await render(h(HatSwitcher, { scrollsWithHome: true }));
  const mounted = screen;
  const label = 'Demo, switch role, Campaign chair';
  const show = async (pathname: string) => {
    port.pathname = pathname;
    await mounted.rerender(h(HatSwitcher, { scrollsWithHome: pathname === '/home' }));
  };
  await act(async () => {
    homeScrollOffset.setValue(180);
    syncHomeAwayFromTop(180);
    syncHomeDrawerReveal(1);
    setDockSuppressed(true);
  });
  await show('/feature/chapter-invitations');
  expect(getExposed(mounted.container, label)).toBeTruthy();
  await act(async () => { syncHomeDrawerReveal(0); setDockSuppressed(false); });
  await show('/home');
  expect(exposedNames(mounted.container)).not.toContain(label);

  const homeHost = mounted.container.querySelector('[data-testid="demo-signed-in-vp"]')?.parentElement;
  if (!homeHost) throw new Error('The scrolled Home pill needs an animation host');
  // Model Fabric's native write: the Home host is painted transparent outside
  // React. Dropping the native animation does not restore the host's opacity.
  homeHost.style.opacity = '0';
  await show('/work');
  const workTrigger = getExposed(mounted.container, label);
  expect(workTrigger.parentElement?.style.opacity).not.toBe('0');
  await press(workTrigger);
  expect(getExposed(mounted.container, 'Campaign chair').getAttribute('aria-selected')).toBe('true');
});

it.each([
  { Route: FeatureRoute, heading: 'Ese espacio no está en la app', body: 'Union Ground solo abre espacios de trabajo disponibles en el producto.' },
  { Route: LegalRoute, heading: 'No se encontró el documento', body: 'Esa página legal no forma parte de Union Ground.' },
])('shows $heading and a Spanish Home control', async ({ Route, heading, body }) => {
  port.language = 'es';
  port.canGoBack = false;
  screen = await render(h(Route));
  expect(screen.container.textContent).toContain(heading);
  expect(screen.container.textContent).toContain(body);
  expect(getExposed(screen.container, 'Inicio')).toBeTruthy();
  expect(screen.container.querySelector('[aria-label="Home"]')).toBeNull();
});

describe('Your mentions channel settings', () => {
  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Loading your mentions. Checking your campaign channels.', 'Could not check mention search.', 'Try again'],
    ['es', 'Cargando tus menciones. Consultando los canales de tu campaña.', 'No se pudo revisar la búsqueda de menciones.', 'Reintentar'],
  ])('offers one retry after a failed settings read in %s', async (language, loading, warning, retry) => {
    port.language = language;
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    let failInitialRead!: (error: Error) => void;
    const initialRead = new Promise<ChannelControls>((_resolve, reject) => { failInitialRead = reject; });
    let finishRetry!: (controls: ChannelControls) => void;
    const pending = new Promise<ChannelControls>((resolve) => { finishRetry = resolve; });
    port.loadControls.mockReturnValueOnce(initialRead).mockReturnValueOnce(pending);
    screen = await render(h(MentionsRoute));
    await vi.waitFor(() => expect(announce).toHaveBeenNthCalledWith(1, loading, { queue: true }));

    await act(async () => { failInitialRead(new Error('Settings read failed')); });
    expect(screen.container.textContent).toContain(warning);
    await vi.waitFor(() => expect(announce).toHaveBeenNthCalledWith(2, warning, { queue: true }));
    expect(screen.container.querySelector('input')).toBeNull();
    expect(port.searchMentions).not.toHaveBeenCalled();

    await press(getExposed(screen.container, retry));
    const retryButton = getExposed(screen.container, retry);
    expect(retryButton.getAttribute('aria-busy')).toBe('true');
    await press(retryButton);
    expect(port.loadControls).toHaveBeenCalledTimes(2);

    await act(async () => { finishRetry(controlsOn); });
    expect(screen.container.textContent).not.toContain(warning);
    expect(screen.container.querySelector('input')).not.toBeNull();
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'No channel posts mention you yet.', 'Searching…', 'No mentions match this search.'],
    ['es', 'Aún no hay publicaciones de canal que te mencionen.', 'Buscando…', 'Ninguna mención coincide con tu búsqueda.'],
  ])('does not reuse the previous empty result while a mention query is pending in %s', async (language, oldEmpty, pendingCopy, newEmpty) => {
    port.language = language;
    setPlatform('android');
    let finish!: (rows: MentionHit[]) => void;
    const pending = new Promise<MentionHit[]>((resolve) => { finish = resolve; });
    port.searchMentions.mockResolvedValueOnce([]).mockReturnValueOnce(pending);
    screen = await render(h(MentionsRoute));
    await vi.waitFor(() => expect(screen?.container.textContent).toContain(oldEmpty));
    await type(screen.container.querySelector('input')!, 'shift');
    expect(screen.container.textContent).not.toContain(oldEmpty);
    expect(screen.container.textContent).toContain(pendingCopy);
    await vi.waitFor(() => expect(port.searchMentions).toHaveBeenCalledWith('shift'));
    await act(async () => { finish([]); });
    expect(screen.container.textContent).not.toContain(pendingCopy);
    expect(screen.container.textContent).toContain(newEmpty);
  });

  it('ignores a mention reply from the previous query during the new debounce', async () => {
    port.language = 'en';
    let finish!: (rows: MentionHit[]) => void;
    port.searchMentions.mockReturnValueOnce(new Promise<MentionHit[]>((resolve) => { finish = resolve; }));
    screen = await render(h(MentionsRoute));
    await vi.waitFor(() => expect(port.searchMentions).toHaveBeenCalledWith(''));
    await type(screen.container.querySelector('input')!, 'shift');
    await act(async () => { finish([{
      postId: 'old', threadId: 'old-thread', spaceId: 'chapter',
      threadTitle: 'Old thread', spaceName: 'Campaign', reason: 'mention',
      authorName: 'Alex', body: 'Result for the first query',
      createdAt: '2026-11-22T12:00:00Z',
    }]); });
    expect(screen.container.textContent).toContain('Searching…');
    expect(screen.container.textContent).not.toContain('Result for the first query');
  });

  it.each([
    ['en', 'ios', 'Search your mentions', 'Alex Rivera mentioned you in Shift news', 'Someone used @here in Shift news', 'Open the post in Shift news'],
    ['es', 'ios', 'Buscar en tus menciones', 'Alex Rivera te mencionó en Shift news', 'Alguien usó @here en Shift news', 'Abrir la publicación en Shift news'],
    ['es', 'android', 'Buscar en tus menciones', 'Alex Rivera te mencionó en Shift news', 'Alguien usó @here en Shift news', 'Abrir la publicación en Shift news'],
  ] satisfies ['en' | 'es', 'ios' | 'android', string, string, string, string][])(
    'shows %s search and result labels on %s without changing authored content',
    async (language, platform, search, mention, here, open) => {
      port.language = language;
      port.dashboardLanguage = 'en';
      setPlatform(platform);
      const post = {
        threadId: 'shift', spaceId: 'chapter', threadTitle: 'Shift news',
        spaceName: 'River Campaign', createdAt: '2026-11-22T12:00:00Z',
      };
      port.searchMentions.mockResolvedValue([
        { ...post, postId: 'mention', reason: 'mention', authorName: 'Alex Rivera', body: 'Please read the schedule.' },
        { ...post, postId: 'here', reason: 'here', authorName: null, body: '@here shift starts soon.' },
      ]);

      screen = await render(h(MentionsRoute));
      const input = screen.container.querySelector('input');
      expect(input?.placeholder).toBe(search);
      expect(input?.getAttribute('aria-label')).toBe(platform === 'android' ? search : null);
      await vi.waitFor(() => expect(screen?.container.textContent).toContain(mention));
      expect(screen.container.textContent).toContain(here);
      expect(screen.container.textContent).toContain('Please read the schedule.');
      expect(screen.container.textContent).toContain('@here shift starts soon.');
      expect(exposedNames(screen.container)).toContain(open);
    },
  );

  it('explains a failed search in Spanish and distinguishes a successful empty retry', async () => {
    port.searchMentions.mockRejectedValueOnce(new Error('Search read failed'));
    screen = await render(h(MentionsRoute));

    await vi.waitFor(() => expect(screen?.container.textContent).toContain('No se pudieron cargar las menciones.'));
    expect(screen.container.textContent).not.toContain('Aún no hay publicaciones de canal que le mencionen.');
    await press(getExposed(screen.container, 'Reintentar'));
    expect(port.searchMentions).toHaveBeenCalledTimes(2);
    expect(screen.container.textContent).toContain('Aún no hay publicaciones de canal que te mencionen.');
  });

  it('makes retry actionable again after a second settings read fails', async () => {
    port.loadControls
      .mockRejectedValueOnce(new Error('Initial settings read failed'))
      .mockRejectedValueOnce(new Error('Retried settings read failed'));
    screen = await render(h(MentionsRoute));
    await press(getExposed(screen.container, 'Reintentar'));
    expect(port.loadControls).toHaveBeenCalledTimes(2);
    expect(port.searchMentions).not.toHaveBeenCalled();
    expect(screen.container.querySelector('input')).toBeNull();
    expect(screen.container.textContent).toContain('No se pudo revisar la búsqueda de menciones.');

    await press(getExposed(screen.container, 'Reintentar'));
    expect(port.loadControls).toHaveBeenCalledTimes(3);
    expect(screen.container.querySelector('input')).not.toBeNull();
  });

  it('ignores the previous account’s successful settings retry after an account change', async () => {
    let finishOldRetry!: (controls: ChannelControls) => void;
    let finishCurrentRead!: (controls: ChannelControls) => void;
    const oldRetry = new Promise<ChannelControls>((resolve) => { finishOldRetry = resolve; });
    const currentRead = new Promise<ChannelControls>((resolve) => { finishCurrentRead = resolve; });
    port.loadControls.mockRejectedValueOnce(new Error('Initial settings read failed'))
      .mockReturnValueOnce(oldRetry).mockReturnValueOnce(currentRead);
    screen = await render(h(MentionsRoute));
    await press(getExposed(screen.container, 'Reintentar'));
    expect(getExposed(screen.container, 'Reintentar').getAttribute('aria-busy')).toBe('true');

    port.memberId = 'member-b';
    await screen.rerender(h(MentionsRoute));
    expect(port.loadControls).toHaveBeenCalledTimes(3);
    await act(async () => { finishOldRetry(controlsOn); });
    expect(screen.container.textContent).toContain('Cargando tus menciones');
    expect(screen.container.querySelector('input')).toBeNull();
    expect(port.searchMentions).not.toHaveBeenCalled();

    const controlsOff = normalizeChannelControls({ available: true, switches: { mentionSearch: false } });
    await act(async () => { finishCurrentRead(controlsOff); });
    expect(screen.container.textContent).toContain('La búsqueda de menciones no está activa.');
    expect(screen.container.querySelector('input')).toBeNull();
  });

  it('explains a confirmed disabled setting without offering a retry or search', async () => {
    port.language = 'es';
    port.loadControls.mockResolvedValueOnce(normalizeChannelControls({ available: true, switches: { mentionSearch: false } }));
    screen = await render(h(MentionsRoute));
    expect(screen.container.textContent).toContain('La búsqueda de menciones no está activa.');
    expect(exposedNames(screen.container)).not.toContain('Reintentar');
    expect(screen.container.querySelector('input')).toBeNull();
    expect(port.searchMentions).not.toHaveBeenCalled();
  });
});


describe('Account most-used places reset', () => {
  it.each([
    ['en', 'Most used places', 'Reset most used', 'They are counted on this phone only and never sent to Union Ground.',
      'That couldn’t be reset. Try again.', 'Reset. Home is back to its usual order on this phone.'],
    ['es', 'Lugares más usados', 'Restablecer los más usados', 'Solo se cuentan en este teléfono y nunca se envían a Union Ground.',
      'No se pudo restablecer el orden. Inténtalo de nuevo.', 'Se restableció el orden habitual de Inicio en este teléfono.'],
  ] satisfies ['en' | 'es', string, string, string, string, string][])(
    'explains a failed reset and the successful retry in %s',
    async (language, heading, button, privacy, failed, done) => {
      port.language = language;
      port.dashboardLanguage = 'en';
      port.resetNavigationUsage.mockRejectedValueOnce(new Error('Reset refused')).mockResolvedValueOnce(undefined);
      screen = await render(h(NavUsageResetCard));
      expect(screen.container.textContent).toContain(heading);
      expect(screen.container.textContent).toContain(privacy);

      await press(getExposed(screen.container, button));
      expect(screen.container.textContent).toContain(failed);
      expect(screen.container.textContent).not.toContain(done);
      expect(port.resetNavigationUsage).toHaveBeenCalledExactlyOnceWith(port.memberId);

      await press(getExposed(screen.container, button));
      expect(screen.container.textContent).toContain(done);
      expect(screen.container.textContent).not.toContain(failed);
      expect(port.resetNavigationUsage).toHaveBeenCalledTimes(2);
    },
  );
});
