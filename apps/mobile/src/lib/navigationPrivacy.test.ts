// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement, useContext, useEffect, type PropsWithChildren } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Animated, exposedNames, getExposed, render, setPlatform } from '../testing/reactNativeStandIn';
import type { AttachmentCandidate } from '../services/attachments';
import { SIGN_OUT_UNSENT_FILE_MESSAGE } from '../services/signOutFailure';
import { releaseTaskAttachmentHandoffs } from './taskDocumentHandoff';
import { NoticeAnnouncementsDeferred, beginHatSwitchCover, endHatSwitchCover, readHatSwitchCover } from './hatSwitchCover';
import { captureShare } from './coveredShares';

// Render the actual lock overlay with the saved language. Native views are
// stand-ins; useNativeUi and both production catalogues stay real.
const state = vi.hoisted(() => {
  const locale: { language: 'en' | 'es' } = { language: 'en' };
  return { locale, empty: () => null, locked: true, hat: 'member', reader: {} as Record<string, unknown> };
});

const container = ({ children }: PropsWithChildren) => createElement('div', null, children);
function LayerProbe({ id }: { id: string }) {
  return createElement('span', { id, 'data-covered': useContext(NoticeAnnouncementsDeferred) });
}
vi.mock('react-native', async () => {
  const native = await import('../testing/reactNativeStandIn');
  return {
    ...native,
    View: (props: Parameters<typeof native.View>[0]) => props.importantForAccessibility
      ? createElement('div', { 'data-android': props.importantForAccessibility, 'data-ios': props.accessibilityElementsHidden }, createElement(native.View, props))
      : createElement(native.View, props),
  };
});
vi.mock('../services/phoneFeatureRelease', () => ({ usePhoneFeatureReleased: () => true }));
vi.mock('../components/PhoneFeatureReleaseGate', () => ({ PhoneFeatureReleaseGate: state.empty }));
vi.mock('../services/troubleshootingCapture', () => ({ noteNativeScreen: state.empty }));
vi.mock('./refreshButtonPreference', () => ({ RefreshButtonPreferenceProvider: container }));
vi.mock('./reduceMotion', () => ({ useReduceMotion: () => false }));
vi.mock('./launchSplash', () => ({ holdLaunchSplash: state.empty, releaseLaunchSplash: state.empty }));
vi.mock('../features/OpenedScreen', () => ({ OpenedScreen: container }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: container, SafeAreaProvider: container, SafeAreaInsetsContext: { Provider: container }, useSafeAreaInsets: () => ({ left: 0, right: 0, top: 0, bottom: 0 }) }));
vi.mock('react-native-screens', () => ({ FullWindowOverlay: container }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: state.empty }));
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('expo-notifications', () => ({}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-navigation-bar', () => ({ NavigationBar: state.empty }));
vi.mock('expo-status-bar', () => ({ StatusBar: state.empty }));
vi.mock('expo-router', () => ({
  Stack: Object.assign(() => createElement(LayerProbe, { id: 'stack' }), { Screen: state.empty }),
  DefaultTheme: { dark: false, colors: {} },
  DarkTheme: { dark: true, colors: {} },
  ThemeProvider: container,
  useNavigationContainerRef: () => ({}),
  useIsFocused: () => true,
  usePathname: () => '/home',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../features/usePeerConversations', () => ({
  usePeerConversations: () => ({ items: [], pending: false, failed: false }),
}));
vi.mock('../state/AppProvider', () => ({
  AppProvider: container,
  useApp: () => ({ memberLanguage: state.locale.language, locked: state.locked, sampleHat: state.hat, session: { user: { id: state.hat } }, dashboard: { member: { id: state.hat } }, storeDemo: true, privacyCovered: false, signOutBusy: false, mode: 'authenticated', ...state.reader }),
}));
vi.mock('../state/useAppActive', () => ({ useAppActive: () => true }));
vi.mock('../theme/ThemeProvider', () => ({
  ThemeProvider: container,
  useTheme: () => ({}),
  useThemePreference: () => ({ appearance: 'light' }),
}));
vi.mock('../services/observabilityInit', () => ({}));
vi.mock('../services/lifecycleDiagnostics', () => ({ recordLifecycleEvent: state.empty }));
vi.mock('../services/hapticPreference', () => ({ initializeHapticPreference: state.empty }));
vi.mock('../services/screenProtection', () => ({}));
vi.mock('../components/ProtectedScreenshotNotice', () => ({ ProtectedScreenshotNotice: state.empty }));
vi.mock('../components/DemoPracticeNotice', () => ({ DemoPracticeNotice: state.empty }));
vi.mock('../services/notifications', () => ({}));
vi.mock('./config', () => ({ mobileConfig: {} }));
// Icons draw nothing here, so there is no icon class for it to wrap.
vi.mock('./iconDensity', () => ({}));
vi.mock('./windowInsets', () => ({ WindowBottomInsetPublisher: state.empty }));
vi.mock('./rootLayoutNavigation', () => ({ useRootNavigatorReady: () => false, useRootSessionNavigation: state.empty }));
vi.mock('./storeDemo', () => ({ storeDemoExitPlacement: () => null }));
vi.mock('./tabRootExitBand', () => ({ TabRootExitBandProvider: container, tabRootExitBandShown: () => false }));
vi.mock('../features/NativeDeletionCompletion', () => ({ NativeDeletionCompletion: state.empty }));
vi.mock('../features/home/NavUsage', () => ({ NavUsageRecorder: state.empty }));
vi.mock('../components/HatSwitcher', () => ({
  HatSwitcher: ({ onMenuVisibilityChange }: { onMenuVisibilityChange: (open: boolean) => void }) =>
    createElement('button', { onClick: () => onMenuVisibilityChange(true) }, createElement(LayerProbe, { id: 'floating' })),
}));
vi.mock('../components/StoreDemoExit', () => ({ StoreDemoExit: state.empty }));
vi.mock('../components/NativeDeepLinkProofGate', () => ({ NativeDeepLinkProofGate: state.empty }));
vi.mock('../components/RootErrorBoundary', () => ({ RootErrorBoundary: state.empty }));
vi.mock('../components/NativeQuickActionGate', () => ({ NativeQuickActionGate: state.empty }));
vi.mock('../components/HomeWidgetGate', () => ({ HomeWidgetGate: state.empty }));
vi.mock('../components/QuickActionsDrawer', () => ({ QuickActionsDrawer: container }));
vi.mock('../components/SecureShareIntakeGate', () => ({ SecureShareIntakeGate: state.empty }));
vi.mock('../components/SwipeDownKeyboardDismiss', () => ({ SwipeDownKeyboardDismiss: container }));
vi.mock('../components/SessionCheckStatus', () => ({ SessionCheckStatus: state.empty }));
vi.mock('../components/HeldWorkKeptPanel', () => ({ HeldWorkKeptPanel: state.empty }));
vi.mock('../services/biometrics', () => ({ deviceCanConfirmOwner: async () => false }));
vi.mock('../services/attachments', () => ({ cleanupAttachmentCandidate: async () => undefined }));
vi.mock('../components/Text', () => ({ Text: container }));
vi.mock('../components/ui', () => ({
  Body: ({ children }: PropsWithChildren) => createElement('p', null, children),
  Heading: ({ children, whole }: PropsWithChildren<{ whole?: boolean }>) => createElement('h1', { 'data-whole': whole }, children),
  Button: ({ label }: { label: string }) => createElement('button', { 'aria-label': label }, label),
}));

const RootLayout = (await import('../../app/_layout')).default;
const { TaskDocumentHandoffProvider, useTaskDocumentHandoff } = await import('../features/TaskDocumentHandoffProvider');
const layout = readFileSync(resolve(__dirname, '../../app/_layout.tsx'), 'utf8');
const sessionNavigation = readFileSync(resolve(__dirname, 'rootLayoutNavigation.ts'), 'utf8');

// The task owns the file through its real provider. Never supply the login
// identity here: the lock page must find the owner the route registered.
function HeldTask() {
  const { active, store } = useTaskDocumentHandoff();
  useEffect(() => {
    if (!active) return;
    const candidate: AttachmentCandidate = {
      uri: 'file:///cache/private.pdf', filename: 'private.pdf', mimeType: 'application/pdf', sizeBytes: 24, cacheOwned: true,
    };
    store.authorizeTasks(['task-1']);
    store.setOpen('task-1', true);
    expect(store.hold('task-1', candidate, {
      stem: 'August agenda',
      selection: { targetKey: 'task-1', kind: 'document', candidate, extension: '.pdf', converted: false, preview: null },
    })).toBe(true);
  }, [active, store]);
  return null;
}

it.each<{ language: 'en' | 'es'; title: string; discard: string }>([
  { language: 'en', title: 'Union Ground is locked', discard: 'Discard selection' },
  { language: 'es', title: 'Union Ground está bloqueado', discard: 'Descartar selección' },
])('offers $discard on the locked page after sign-out is refused and the phone cannot unlock', async ({ language, title, discard }) => {
  const payload = btoa(JSON.stringify({ session_id: '0b6f1c2e-3d4a-4b5c-8d6e-7f8091a2b3c4' }));
  const capture = () => () => true;
  state.reader = {
    memberLanguage: language,
    session: { user: { id: 'reader' }, access_token: `header.${payload}.signature` },
    chapterMemberships: [{ selected: true, chapterID: 'chapter' }], chapterRoles: ['steward'], organizationID: 'org',
    captureAccountSessionGuard: capture, captureAuthenticatedSessionGuard: capture,
  };
  state.locked = false;
  const page = () => createElement(TaskDocumentHandoffProvider, null, createElement(HeldTask), createElement(RootLayout));
  const view = await render(page());
  try {
    state.locked = true;
    await view.rerender(page());
    expect(exposedNames(view.container)).not.toContain(discard);
    await act(async () => releaseTaskAttachmentHandoffs(() => true, 'sign-out'));
    state.reader.signOutError = SIGN_OUT_UNSENT_FILE_MESSAGE;
    await view.rerender(page());
    expect(view.container.querySelector('h1')?.textContent).toBe(title);
    expect(getExposed(view.container, discard).tagName).toBe('BUTTON');
    expect(view.container.textContent).not.toMatch(/task-1|private\.pdf|August agenda/);
  } finally {
    await view.unmount();
    state.reader = {};
    state.locked = true;
  }
});

it.each([true, false])('waits for the committee member inbox reload after Unlock (access confirmed: %s)', async confirmed => {
  state.reader = {
    session: { user: { id: 'reader' } }, dashboard: { member: { id: 'reader', chapterID: 'chapter' } },
    organizationID: 'org', authorizedRoles: ['steward'], chosenStaffRole: 'steward',
  };
  state.locked = false;
  const view = await render(createElement(RootLayout));
  const present = captureShare();
  const share = vi.fn(async () => undefined);
  try {
    state.locked = true;
    await view.rerender(createElement(RootLayout));
    const outcome = present(share, () => true).then(() => 'shown', () => 'lost');
    state.reader.refreshing = true;
    state.reader.resumeDraftReads = { dashboard: false, memberships: false, staff: false };
    await view.rerender(createElement(RootLayout));
    state.locked = false;
    await view.rerender(createElement(RootLayout));
    expect(share).not.toHaveBeenCalled();
    state.reader.refreshing = false;
    state.reader.resumeDraftReads = { dashboard: true, memberships: true, staff: confirmed };
    state.reader.chapterMemberships = [{ selected: true, chapterID: 'chapter' }];
    await view.rerender(createElement(RootLayout));
    expect(await outcome).toBe(confirmed ? 'shown' : 'lost');
    expect(share).toHaveBeenCalledTimes(confirmed ? 1 : 0);
  } finally {
    state.reader = {};
    state.locked = true;
    await view.unmount();
  }
});

it('keeps both layers and their notices isolated until the visible cover finishes fading', async () => {
  state.locked = false;
  state.locale.language = 'en';
  setPlatform('android');
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 0; });
  vi.stubGlobal('cancelAnimationFrame', state.empty);
  let finish!: () => void;
  vi.spyOn(Animated, 'timing').mockImplementation(() => ({
    start: callback => { finish = () => callback?.({ finished: true }); }, stop: state.empty, reset: state.empty,
  }));
  const view = await render(createElement(RootLayout));
  const checkLayers = (cover: boolean, menu = false) => {
    for (const id of ['stack', 'floating']) {
      const hidden = cover || (id === 'stack' && menu);
      const probe = view.container.querySelector<HTMLElement>('#' + id)!;
      const layer = probe.closest<HTMLElement>('[data-android]')!;
      expect(layer.dataset.android).toBe(hidden ? 'no-hide-descendants' : 'auto');
      expect(layer.dataset.ios).toBe(String(hidden));
      expect(probe.dataset.covered).toBe(String(hidden));
    }
  };
  try {
    checkLayers(false);
    await act(async () => { beginHatSwitchCover('steward', 'Committee'); });
    checkLayers(true);
    state.hat = 'steward';
    await view.rerender(createElement(RootLayout));
    expect(readHatSwitchCover()).toBeNull();
    expect(view.container.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe('Opening the Committee view…');
    checkLayers(true);
    await act(async () => finish());
    expect(view.container.querySelector('[data-testid="role-switch-cover"]')).toBeNull();
    checkLayers(false);
    // A failed switch returns to the open role menu. Release that layer
    // for Retry, but the menu still owns isolation of the underlying page.
    await act(async () => view.container.querySelector<HTMLElement>('#floating')!.click());
    checkLayers(false, true);
    await act(async () => { beginHatSwitchCover('member', 'Worker'); });
    await act(async () => endHatSwitchCover());
    checkLayers(true, true);
    await act(async () => finish());
    checkLayers(false, true);
  } finally {
    await view.unmount();
    endHatSwitchCover();
    state.locked = true;
    state.hat = 'member';
    setPlatform('ios');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

describe('protected pending-route lifecycle', () => {
  it('drops the previous identity route when an established session signs out', () => {
    expect(layout).toContain('useRootSessionNavigation(pendingRoute, navigatorReady);');
    expect(sessionNavigation).toContain('const previousSessionUserID = sessionUserIDRef.current;');
    expect(sessionNavigation).toMatch(/const sessionEnded = mode === 'signedOut' && \([\s\S]*previousSessionUserID !== null[\s\S]*previousMode !== 'booting'/);
    expect(sessionNavigation).toContain('if (sessionEnded) pendingRoute.current = null;');
    expect(sessionNavigation).toContain('if (!sessionEnded) pendingRoute.current = currentRoute;');
    expect(sessionNavigation.indexOf('rootNavigatorIsReady(navigationRef)')).toBeLessThan(sessionNavigation.indexOf("router.replace(mode === 'mfaRequired'"));
  });

  it('keeps screen protection active and queues protected notifications during resume authorization', () => {
    const navigate = layout.slice(layout.indexOf('const navigate ='), layout.indexOf('const handleNotificationResponse'));
    const notice = readFileSync(resolve(__dirname, '../components/ProtectedScreenshotNotice.tsx'), 'utf8');

    expect(layout).toContain('modeRef.current = mode;');
    // The session owns capture protection even while its screen is covered.
    // canShow controls only the feedback card, never the protection effect.
    expect(layout).toMatch(/\{sessionUserID !== null \? <ProtectedScreenshotNotice\s+key=\{sessionUserID\}/);
    expect(notice).toContain('useEffect(() => startAuthenticatedScreenProtection(() => onScreenshot()), []);');
    expect(navigate).toContain("if (modeRef.current === 'booting' && !isPublicAppRoute(route)) {");
    expect(navigate.indexOf("modeRef.current === 'booting'")).toBeLessThan(navigate.indexOf('router.replace('));
  });
});

// Critic P7 C6 (Nov 6, 2026): on the biometric lock screen "Read public
// downloads" is a secondary escape, so it is a text link under Unlock and
// Sign out, as on the sign-in screen (#7309), not a full-width button.
describe('lock screen secondary actions', () => {
  it.each([
    { english: 'Confirm it’s you to pick up where you left off.', spanish: 'Confirma que eres tú para continuar donde te quedaste.' },
    { english: 'Unlock', spanish: 'Desbloquear' },
    { english: 'Sign out', spanish: 'Cerrar sesión' },
  ])('renders $english in the worker’s saved language', ({ english, spanish }) => {
    state.locale.language = 'en';
    expect(renderToStaticMarkup(createElement(RootLayout))).toContain(english);
    state.locale.language = 'es';
    const spanishScreen = renderToStaticMarkup(createElement(RootLayout));
    expect(spanishScreen).toContain('Union Ground está bloqueado');
    expect(spanishScreen).toContain(spanish);
    expect(spanishScreen).not.toContain(english);
  });

  // #16989: a check on return that got no answer clears the profile and leaves
  // the lock up. The page keeps the language this person was last known to use.
  it.each<{ remembered: 'en' | 'es'; title: string; unlock: string; signOut: string }>([
    { remembered: 'es', title: 'Union Ground está bloqueado', unlock: 'Desbloquear', signOut: 'Cerrar sesión' },
    { remembered: 'en', title: 'Union Ground is locked', unlock: 'Unlock', signOut: 'Sign out' },
  ])('stays in the person’s language ($remembered) after an unanswered check, with its whole title', ({ remembered, title, unlock, signOut }) => {
    state.reader = { memberLanguage: null, dashboard: null, privacyCoverLanguage: remembered, mode: 'mfaRequired', assuranceUnavailable: true };
    try {
      const page = renderToStaticMarkup(createElement(RootLayout));
      expect(page).toContain(`<h1 data-whole="true">${title}</h1>`);
      expect(page).toContain(`aria-label="${unlock}"`);
      expect(page).toContain(`aria-label="${signOut}"`);
    } finally {
      state.reader = {};
    }
  });

  it('keeps Unlock and Sign out as buttons and public downloads as a trailing text link', () => {
    const lockHeading = '<Heading whole>{catalogLabel("Union Ground is locked")}</Heading>';
    const lock = layout.slice(layout.indexOf(lockHeading), layout.indexOf('</Modal>', layout.indexOf(lockHeading)));
    expect(lock).toContain("<Button label={t('Unlock')}");
    expect(lock).toContain("<Button label={t('Sign out')}");
    expect(lock).not.toContain('<Button label="Saved guides and notes"');
    const link = lock.slice(lock.indexOf('accessibilityRole="link"'));
    expect(link).toContain(">{t('Saved guides and notes')}</Text>");
    expect(lock.indexOf("<Button label={t('Sign out')}")).toBeLessThan(lock.indexOf('accessibilityRole="link"'));
  });
});
