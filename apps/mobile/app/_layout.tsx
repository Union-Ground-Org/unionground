import '../src/services/observabilityInit';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationThemeProvider, useNavigationContainerRef, usePathname, useRouter } from 'expo-router';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { InteractionManager, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Modal, PlainCover } from '../src/components/AdaptiveModal';
import { AppCoverLayer } from '../src/components/AppCoverLayer';
import { AppCoverContext, appCover } from '../src/lib/appCover';
import { useAlertsUnderCover } from '../src/lib/coveredAlerts';
import { resumeDraftScopeOf } from '../src/lib/resumeDraftOwnership';
import { Text } from '../src/components/Text';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WindowBottomInsetPublisher } from '../src/lib/windowInsets';

import { NativeDeletionCompletion } from '../src/features/NativeDeletionCompletion';
import { HatSwitcher } from '../src/components/HatSwitcher';
import { RoleSwitchCover } from '../src/components/RoleSwitchCover';
import { RoleSwitchStatus } from '../src/components/RoleSwitchStatus';
import { NoticeAnnouncementsDeferred, useHatSwitchCover } from '../src/lib/hatSwitchCover';
import { DemoPracticeNotice } from '../src/components/DemoPracticeNotice';
import { StoreDemoExit } from '../src/components/StoreDemoExit';
import { storeDemoExitPlacement } from '../src/lib/storeDemo';
import { mobileConfig } from '../src/lib/config';
import { TabRootExitBandProvider, tabRootExitBandShown } from '../src/lib/tabRootExitBand';
import { CompactDemoPillProvider, CompactRolePillProvider, compactDemoPillShown, compactRolePillShown } from '../src/lib/trailingControl';
import { NativeDeepLinkProofGate } from '../src/components/NativeDeepLinkProofGate';
import { NavUsageRecorder } from '../src/features/home/NavUsage';
import { RootErrorBoundary } from '../src/components/RootErrorBoundary';
import { NativeQuickActionGate } from '../src/components/NativeQuickActionGate';
import { HomeWidgetGate } from '../src/components/HomeWidgetGate';
import { PhoneFeatureReleaseGate } from '../src/components/PhoneFeatureReleaseGate';
import { usePhoneFeatureReleased } from '../src/services/phoneFeatureRelease';
import { QuickActionsDrawer } from '../src/components/QuickActionsDrawer';
import { SecureShareIntakeGate } from '../src/components/SecureShareIntakeGate';
import { AppFeedbackDraftRetirement } from '../src/features/appFeedbackResume';
import { SwipeDownKeyboardDismiss } from '../src/components/SwipeDownKeyboardDismiss';
import { SessionCheckStatus } from '../src/components/SessionCheckStatus';
import { SignOutFailedPanel, SigningOutStatus } from '../src/components/SigningOutStatus';
import { LockedTaskSelection } from '../src/components/LockedTaskSelection';
import { HeldWorkKeptPanel } from '../src/components/HeldWorkKeptPanel';
import { Body, Button, Heading } from '../src/components/ui';
import { PRIVACY_COVER_CHECKING_LABEL, PRIVACY_COVER_DEMO_LABEL, coverOpensDemo, privacyCoverContent } from '../src/lib/privacyCoverState';
import { rootNavigatorIsReady, useRootNavigatorReady, useRootSessionNavigation } from '../src/lib/rootLayoutNavigation';
import { isPublicAppRoute, routeFromNotification, routerPath, type AppRoute } from '../src/lib/routes';
import { recordLifecycleEvent } from '../src/services/lifecycleDiagnostics';
import { initializeHapticPreference } from '../src/services/hapticPreference';
import { configureNotificationCategories } from '../src/services/notifications';
import { ProtectedScreenshotNotice } from '../src/components/ProtectedScreenshotNotice';
import { peerInboxForVisit } from '../src/lib/peerConversations';
import { PeerInbox } from '../src/features/PeerInbox';
import { detailLayout } from '../src/features/detailLayout';
import { ReadingRegionsProvider } from '../src/components/ReadingRegionsProvider';
import { ReadingPanes } from '../src/components/ReadingPanes';
import { usePeerConversations } from '../src/features/usePeerConversations';
import { peerConversationScope } from '../src/lib/peerConversationScope';
import { SecondStepOffer } from '../src/features/SecondStepOffer';
import { AppProvider, useApp } from '../src/state/AppProvider';
import { useAppActive } from '../src/state/useAppActive';
import { ThemeProvider, useTheme, useThemePreference } from '../src/theme/ThemeProvider';
import { minimumTouchTarget, spacing } from '../src/theme/tokens';

import { typeface } from '../src/theme/typeface';
import { useNativeUi } from '../src/lib/useNativeUi';
import { NativeLanguageContext } from '../src/lib/nativeLanguageContext';
import { localizeSignOutMessage } from '../src/services/signOutFailure';
import { RefreshButtonPreferenceProvider } from '../src/lib/refreshButtonPreference';
import { noteScreenPath } from '../src/lib/screenIds';
import { sessionIDFromAccessToken } from '../src/lib/sessionLineage';
import { taskAttachmentIdentity } from '../src/lib/taskDocumentHandoff';
import { noteNativeScreen } from '../src/services/troubleshootingCapture';
import { knownOrganization, nextTrailScope, type TrailScope } from '../../../src/lib/actionTrail.js';
import { noteReportProblemPlace } from '../src/lib/reportProblemDraft';
import { resumeDraftReadsConfirmed } from '../src/lib/resumeDraftHolder';
import { LAUNCH_SETTLE_MS, holdLaunchSplash, releaseLaunchSplash } from '../src/lib/launchSplash';

// #12779 (launch): the native splash stays until the first screen has drawn.
holdLaunchSplash();

function NavigationRoot() {
  const { catalogLabel, language, t } = useNativeUi();
  const [hatMenuOpen, setHatMenuOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  // #12991: the offline guides are held until released; the locked cover links to them only after.
  const offlineReleased = usePhoneFeatureReleased('phone_offline_and_low_data');
  const navigationRef = useNavigationContainerRef();
  const navigatorReady = useRootNavigatorReady();
  // #12779 (launch): until the launch settles, the root Stack changes screens
  // without a push (Android already does), so the index redirect draws the
  // first screen in place under the held splash. Two frames after that first
  // route has drawn, the splash hands over to it, with no empty frame or
  // slide between them, and later pushes animate as before.
  // The no-push setting outlasts the release by LAUNCH_SETTLE_MS, so the first
  // route's own transition never picks up the default push mid-way.
  const [launchSettled, setLaunchSettled] = useState(false);
  useEffect(() => {
    if (launchSettled || !navigatorReady || pathname === '/') return undefined;
    let frame: number | null = null;
    let settle: ReturnType<typeof setTimeout> | null = null;
    const task = InteractionManager.runAfterInteractions(() => {
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { releaseLaunchSplash(); settle = setTimeout(() => { setLaunchSettled(true); }, LAUNCH_SETTLE_MS); }); });
    });
    return () => { task.cancel(); if (frame !== null) cancelAnimationFrame(frame); if (settle !== null) clearTimeout(settle); };
  }, [launchSettled, navigatorReady, pathname]);
  const theme = useTheme();
  const { appearance } = useThemePreference();
  // Record 12805 (motion-ios-021): the navigators drew React Navigation's
  // default grey canvas, rgb(242, 242, 242), for a frame before Home slid in
  // at launch and after a role switch. They draw the app's own canvas.
  const navigationTheme = useMemo(() => {
    const base = appearance === 'dark' ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, background: theme.background } };
  }, [appearance, theme.background]);
  const { locked, privacyCovered, signOutError, mode, session, unlock, signOut, deletionOutcome, liveSampleBackend, retrySessionAuthentication, sessionRetryBusy, storeDemo, sampleHat, captureAccountSessionGuard, signOutBusy } = useApp();
  const app = useApp();
  const { dashboard, sharedDemoVisit, organizationID, confirmedMembershipScope, sessionRestricted, sessionRestrictionPending, resumeDraftReads, assuranceUnavailable, secondStepNeeded, conversationPollIntervalMs, conversationPollConnected } = app;
  const [peerReload, setPeerReload] = useState(0);
  const peerScope = mode === 'authenticated' && !sessionRestricted && session && dashboard?.member.id === session.user.id
    ? peerConversationScope(session.user.id, organizationID, dashboard.member.chapterID, confirmedMembershipScope) : null;
  const peers = usePeerConversations(peerScope, peerReload, conversationPollIntervalMs, conversationPollConnected !== false);
  const peerInbox = useMemo(() => ({
    items: peerInboxForVisit(peers.items, sharedDemoVisit), pending: peers.pending,
    failed: peers.failed || (peers.pending && conversationPollConnected === false), reload: () => setPeerReload((n) => n + 1),
  }), [peers.items, peers.pending, peers.failed, sharedDemoVisit, conversationPollConnected]);

  // The store build's demo can always be left: in the covers, in the DEMO
  // pill's menu, on the sign-in screen, or floating where none of those is
  // drawn (session recovery, an unavailable session).
  const demoExit = storeDemoExitPlacement({ storeDemo, locked, privacyCovered, pathname, mode, sampleHat });
  // Decided in this render with the overlay below, so a tab root and Home's
  // drawers move their start line — and a pushed screen reserves the grown
  // compact Exit demo's width — in the same commit as Exit demo (#11061, ledger 1840).
  const tabRootExitBand = tabRootExitBandShown(demoExit, pathname);
  const compactDemoPill = compactDemoPillShown(demoExit, pathname);
  const compactRolePill = compactRolePillShown({ sampleHat, locked, privacyCovered, pathname });
  // Record 12805: the session check a demo role switch passes through names the
  // role being opened, as the role switch cover under it does. A switch that
  // outlives the cover's limit gets the session check and its Retry back.
  const switchCover = useHatSwitchCover();
  const roleSwitch = switchCover.active;
  // #16275: from the confirmed press until the sign-out is settled the whole
  // app is behind the cover, however long the server takes. Exit demo and a
  // demo role switch sign out under covers of their own.
  const signingOut = signOutBusy && mode !== 'signedOut' && !storeDemo && !roleSwitch;
  // #16084: whatever is open, nothing of it is read or pressed under the lock, the
  // privacy cover or a sign-out. Only the saved guides stay readable while it is locked.
  const cover = appCover({ deletionShown: Boolean(deletionOutcome), privacyCovered, locked, signingOut, pathname });
  const sessionUserID = session?.user.id ?? null;
  const reportSession = session?.access_token ? sessionIDFromAccessToken(session.access_token) : null;
  // The Steward inbox reload temporarily clears all three read proofs,
  // even after foreground authentication. Wait for its result before deciding.
  const reader = !session || mode === 'signedOut' || mode === 'mfaRequired' || assuranceUnavailable || deletionOutcome
    ? null : privacyCovered || mode === 'booting' || sessionRestrictionPending || signOutBusy || app.refreshing ? undefined
      : mode === 'authenticated' && !sessionRestricted && resumeDraftReadsConfirmed({ resumeDraftReads })
        ? JSON.stringify([organizationID, resumeDraftScopeOf(app), app.chosenStaffRole, app.authorizedRoles]) : null;
  useAlertsUnderCover(cover.windows, sessionUserID && JSON.stringify([sessionUserID, reportSession]), signOutBusy, { reader });
  const appActive = useAppActive();
  // The mode as the cover rose, held until it drops (privacyCoverState).
  const modeBeforeCover = useRef(mode);
  if (!privacyCovered) modeBeforeCover.current = mode;
  const coverLabel = coverOpensDemo({ covered: privacyCovered, liveSample: liveSampleBackend, modeBeforeCover: modeBeforeCover.current })
    ? PRIVACY_COVER_DEMO_LABEL
    : PRIVACY_COVER_CHECKING_LABEL;
  // Record 13510 (c): while the cover shows, everything behind it is hidden
  // from VoiceOver and TalkBack, so a screen reader reads only the cover's
  // line. The cover's accessibilityViewIsModal does this on iPhone alone.
  const behindRoleSwitch = switchCover.shown !== null;
  const hideApp = hatMenuOpen || behindRoleSwitch;
  // The screen id for support (#12625), noted in memory after each move so
  // Account's Help row can name the screen the person came from. The recovery
  // screen reads the router's own pathname instead (RootErrorBoundary.tsx).
  // #12625 part 4b: the same screen id starts a step on the in-memory trail.
  // A session check says nothing yet about the organization or a restriction.
  const trailScope = useRef<TrailScope | null>(null);
  trailScope.current = nextTrailScope(trailScope.current, JSON.stringify([sessionUserID, reportSession]),
    [knownOrganization(organizationID, mode === 'authenticated' && resumeDraftReadsConfirmed({ resumeDraftReads })), mode === 'authenticated' && !sessionRestrictionPending ? sessionRestricted : null]);
  const reportScope = String(trailScope.current.id);
  useLayoutEffect(() => {
    noteNativeScreen(noteScreenPath(pathname), reportScope, sessionUserID && reportSession
      ? { userID: sessionUserID, sessionID: reportSession, current: captureAccountSessionGuard(sessionUserID) }
      : undefined);
  }, [pathname, reportScope, sessionUserID, reportSession, captureAccountSessionGuard]);
  useLayoutEffect(() => noteReportProblemPlace({ mode, organizationID, dashboard, resumeDraftReads, assuranceUnavailable, secondStepNeeded }, reportSession),
    [mode, organizationID, dashboard, resumeDraftReads, assuranceUnavailable, secondStepNeeded, reportSession]);
  const modeRef = useRef(mode);
  const pendingRoute = useRef<AppRoute | null>(null);
  const deferredNotification = useRef<AppRoute | null>(null);
  const navigateRef = useRef<(route: AppRoute | null) => void>(() => undefined);
  const handledNotificationResponses = useRef(new Set<string>());
  modeRef.current = mode;
  useRootSessionNavigation(pendingRoute, navigatorReady);

  useEffect(() => { void initializeHapticPreference(); }, []);

  // A seven-node chrome-only dump cannot say whether the root ever mounted, or
  // whether a gate above the Stack was covering the screen at capture time.
  // Both are enumerated or boolean, so neither reveals member data. See
  // BUG-UG-MOBILE-UNKNOWN-SCHEME-ROUTE-DEAD-END-20260905.
  useEffect(() => {
    recordLifecycleEvent({ scope: 'root-layout', step: 'mount' });
    return () => { recordLifecycleEvent({ scope: 'root-layout', step: 'unmount' }); };
  }, []);

  useEffect(() => {
    recordLifecycleEvent({
      scope: 'root-layout',
      step: 'render-gate',
      outcome: mode,
      detail: { locked, privacyCovered, signedIn: sessionUserID !== null },
    });
  }, [locked, mode, privacyCovered, sessionUserID]);

  useEffect(() => {
    // Do not consume the last Production notification response in the demo.
    if (storeDemo) return;
    const navigate = (route: AppRoute | null) => {
      if (!route) return;
      if (!rootNavigatorIsReady(navigationRef)) {
        deferredNotification.current = route;
        return;
      }
      deferredNotification.current = null;
      if (route.kind === 'authCallback') {
        router.push({ pathname: '/auth/callback', params: { code: route.code } });
        return;
      }
      const path = routerPath(route);
      if (!path) return;
      if (modeRef.current === 'booting' && !isPublicAppRoute(route)) {
        pendingRoute.current = route;
        return;
      }
      if (isPublicAppRoute(route) || modeRef.current === 'authenticated' || modeRef.current === 'preview') {
        router.push(path as never);
        return;
      }
      pendingRoute.current = route;
      router.replace(modeRef.current === 'mfaRequired' ? '/mfa-challenge' : '/sign-in');
    };

    const handleNotificationResponse = (response: Notifications.NotificationResponse) => {
      const identifier = response.notification.request.identifier;
      if (handledNotificationResponses.current.has(identifier)) return;
      handledNotificationResponses.current.add(identifier);
      navigate(routeFromNotification(response.notification.request.content.data ?? {}));
    };

    void configureNotificationCategories().catch(() => undefined);
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) handleNotificationResponse(response);
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    });
    navigateRef.current = navigate;
    const notificationSubscription = Notifications.addNotificationResponseReceivedListener(handleNotificationResponse);
    return () => {
      notificationSubscription.remove();
    };
  }, [navigationRef, router, storeDemo]);

  useEffect(() => {
    if (!navigatorReady || !deferredNotification.current) return;
    navigateRef.current(deferredNotification.current);
  }, [navigatorReady]);

  return <NativeLanguageContext.Provider value={language}>
    <SwipeDownKeyboardDismiss>
      <StatusBar style={appearance === 'dark' ? 'light' : 'dark'} />
      <NavigationBar style={appearance === 'dark' ? 'light' : 'dark'} />
      {/* BUG-UG-ANDROID-HAT-SWITCH-CRASHES-FABRIC-ADDVIEWAT-20261011:
          never flattened. These accessibility props alone decide whether
          Fabric gives this View a native view, so each hat menu open or close
          would move the whole Stack under a new parent. On Android that
          detaches and re-attaches the native tab host, which crashed a SAMPLE
          hat switch with "The specified child already has a parent". */}
      <AppCoverContext.Provider value={cover.windows}>
      <NoticeAnnouncementsDeferred.Provider value={hideApp}>
      <View collapsable={false} style={{ flex: 1 }} accessibilityElementsHidden={hideApp || cover.shown} importantForAccessibility={hideApp || cover.shown ? 'no-hide-descendants' : 'auto'}>
      <TabRootExitBandProvider shown={tabRootExitBand}>
      <CompactDemoPillProvider shown={compactDemoPill}>
      <CompactRolePillProvider shown={compactRolePill}>
      <SecondStepOffer>
      <QuickActionsDrawer>
        <PhoneFeatureReleaseGate />
        <NativeQuickActionGate />
        <HomeWidgetGate />
        <SecureShareIntakeGate />
        <AppFeedbackDraftRetirement />
        <RefreshButtonPreferenceProvider userID={sessionUserID} storage={SecureStore}>
        <PeerInbox.Provider value={peerInbox}>
        <NavigationThemeProvider value={navigationTheme}>
        <Stack screenOptions={{
          // System Back can interrupt an Android card push and strand the
          // previous screen. Complete root stack changes without that animation.
          animation: Platform.OS === 'android' || !launchSettled ? 'none' : undefined,
          headerTransparent: true,
          headerTitle: '',
          headerShadowVisible: false,
          headerTintColor: theme.foreground,
          contentStyle: { backgroundColor: theme.background },
          headerBackButtonDisplayMode: 'minimal',
          // No pushed screen draws an edge blur (no bands app-wide).
          // Left at `automatic`, UIKit's iOS 26+
          // top edge effect blurred the top of a pushed page's title before
          // anything scrolled (audit g6-054 on Privacy, Terms and Downloads,
          // record #12767). Tab roots keep their own config (ui.tsx), which
          // wins as the innermost one.
          scrollEdgeEffects: { top: 'hidden', bottom: 'hidden', left: 'hidden', right: 'hidden' },
        }} screenLayout={detailLayout}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="offline" options={{ headerShown: false }} />
        {/* #12779 (welcome, g6-039): a first open lands here from the launch
            redirect, so it too draws in place under the held splash, with no
            fade up from white, until the launch settles. */}
        <Stack.Screen name="welcome" options={{ headerShown: false, animation: launchSettled ? 'fade' : 'none' }} />
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        <Stack.Screen name="mfa-challenge" options={{ headerShown: false }} />
        <Stack.Screen name="auth/callback" options={{ title: 'Secure sign in' }} />
        <Stack.Screen name="os-quick-action/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="swipe" options={{ headerShown: false }} />
        {/* Pushed surfaces draw their own PinnedHeader (porcelain backing,
            scroll hairline, 44pt chevron); the native bar would double it. */}
        <Stack.Screen name="issue/[id]" options={{ title: 'Issue details', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="notifications" options={{ title: 'Notifications', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="notification-channel" options={{ headerShown: false }} />
        <Stack.Screen name="messages" options={{ title: 'Messages', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="pulse" options={{ title: 'Campaign pulse', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="recognition" options={{ title: 'Recognition paths', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="channel/[id]" options={{ title: '', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="conversation/[id]" options={{ title: 'Conversation', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="peer-conversation/[id]" options={{ title: '', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="officer-contact" options={{ title: '', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="reminders" options={{ headerShown: false }} />
        <Stack.Screen name="mentions" options={{ headerShown: false }} />
        <Stack.Screen name="catch-up" options={{ headerShown: false }} />
        <Stack.Screen name="later" options={{ headerShown: false }} />
        <Stack.Screen name="threads" options={{ headerShown: false }} />
        <Stack.Screen name="reported-posts" options={{ headerShown: false }} />
        <Stack.Screen name="task-conversation/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="task/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="workplace-issue/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="feature/[key]" options={{ title: '', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="legal/[page]" options={{ title: '', presentation: 'card', headerShown: false }} />
        <Stack.Screen name="public/unions" options={{ headerShown: false }} />
        <Stack.Screen name="public/unions/[key]" options={{ headerShown: false }} />
        </Stack>
        </NavigationThemeProvider>
        </PeerInbox.Provider>
        </RefreshButtonPreferenceProvider>
      </QuickActionsDrawer>
      </SecondStepOffer>
      </CompactRolePillProvider>
      </CompactDemoPillProvider>
      </TabRootExitBandProvider>
      </View>
      </NoticeAnnouncementsDeferred.Provider>
      </AppCoverContext.Provider>
      <AppCoverLayer shown={cover.shown}>
        {/* The session check, its Retry, the lock and Exit demo stay in one
            pane, clear of an iPhone Duo's fold, with the lock's actions at a
            readable width. */}
        <View style={[styles.coverFrame, { backgroundColor: theme.background }]}>
        <ReadingPanes list={null}>
        <SafeAreaView style={styles.coverFrame} edges={['left', 'right', 'top']}>
        <ScrollView style={styles.coverFrame} contentInsetAdjustmentBehavior="never"
          contentContainerStyle={signingOut || privacyCovered ? styles.privacyCover : [styles.locked, styles.lockedColumn]}>
          {signingOut ? <SigningOutStatus /> : privacyCovered ? (privacyCoverContent(appActive) === 'checking' ? (
            <>
              {roleSwitch ? <RoleSwitchStatus label={roleSwitch.label} /> : <SessionCheckStatus label={coverLabel} onRetry={retrySessionAuthentication} busy={sessionRetryBusy} />}
              {demoExit === 'cover' ? <StoreDemoExit placement="inline" /> : null}
            </>
          ) : null) : (
            <>
              <Ionicons name="lock-closed" size={42} color={theme.primary} accessibilityElementsHidden />
              <Heading whole>{catalogLabel("Union Ground is locked")}</Heading>
              <Body muted>{t('Confirm it’s you to pick up where you left off.')}</Body>
              <Button label={t('Unlock')} onPress={() => { void unlock(language); }} />
              <Button label={t('Sign out')} variant="secondary" onPress={() => { void signOut(); }} testID="native-locked-sign-out" />
              {signOutError && appActive && sessionUserID && reportSession ? (
                <LockedTaskSelection key={JSON.stringify([sessionUserID, reportSession])}
                  identity={taskAttachmentIdentity(sessionUserID, reportSession)} captureCurrent={app.captureAuthenticatedSessionGuard}>
                  <Body style={{ color: theme.destructive }}>{localizeSignOutMessage(signOutError, catalogLabel)}</Body>
                </LockedTaskSelection>
              ) : signOutError ? <Body style={{ color: theme.destructive }}>{localizeSignOutMessage(signOutError, catalogLabel)}</Body> : null}
              {demoExit === 'cover' ? <StoreDemoExit placement="inline" /> : null}
              {/* A secondary escape, so a text link under the actions, as on the
                  sign-in screen (#7309; critic P7 C6, Nov 6, 2026). */}
              {offlineReleased ? (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={t('Saved guides and notes')}
                  onPress={() => router.push('/offline' as never)}
                  style={({ pressed }) => [styles.downloadsLink, { opacity: pressed ? 0.82 : 1 }]}
                >
                  <Ionicons name="download-outline" size={18} color={theme.primary} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                  <Text maxFontSizeMultiplier={2} style={[styles.downloadsLabel, { color: theme.primary }]}>{t('Saved guides and notes')}</Text>
                </Pressable>
              ) : null}
            </>
          )}
        </ScrollView>
        </SafeAreaView>
        </ReadingPanes>
        </View>
      </AppCoverLayer>
      {/* Keep the router mounted while auth redirects underneath the result.
          Completion takes priority over a stale privacy/lock cover. */}
      <Modal visible={Boolean(deletionOutcome)} animationType="none" presentationStyle="fullScreen" onRequestClose={() => {}}>
        <View style={[styles.coverFrame, { backgroundColor: theme.background }]}>
          <ReadingPanes list={null}><NativeDeletionCompletion /></ReadingPanes>
        </View>
      </Modal>
      <NativeDeepLinkProofGate />
      {/* REQ-UG-USAGE-BASED-NAVIGATION-20261001: device-only counts. */}
      <NavUsageRecorder />
      {/* Record 13510 (c): the floating controls sit in one always-mounted,
          never-flattened layer (see the Fabric note above), so a role switch
          can hide them from screen readers without moving them. Touches pass
          through it. */}
      <NoticeAnnouncementsDeferred.Provider value={behindRoleSwitch}>
      <View collapsable={false} pointerEvents="box-none" style={styles.floatingControls} accessibilityElementsHidden={behindRoleSwitch} importantForAccessibility={behindRoleSwitch ? 'no-hide-descendants' : 'auto'}>
        {pathname !== '/offline' && !locked && !privacyCovered && !signingOut ? <HatSwitcher scrollsWithHome={pathname === '/home'} onMenuVisibilityChange={setHatMenuOpen} /> : null}
        {pathname !== '/offline' ? <HeldWorkKeptPanel /> : null}
        {sessionUserID !== null ? <SignOutFailedPanel key={sessionUserID} signingOut={signingOut} /> : null}
        {demoExit === 'floating' ? <StoreDemoExit placement="floating" /> : null}
      </View>
      </NoticeAnnouncementsDeferred.Provider>
      {/* Record 12805: over everything while a demo role switch runs. */}
      <RoleSwitchCover {...switchCover} />
      {cover.shown ? <PlainCover /> : null}
      {sessionUserID !== null ? <DemoPracticeNotice canShow={mode === 'authenticated' && appActive && !locked && !privacyCovered && !signingOut} /> : null}
      {sessionUserID !== null ? <ProtectedScreenshotNotice
        key={sessionUserID}
        canShow={mode === 'authenticated' && appActive && !liveSampleBackend && !storeDemo && !locked && !privacyCovered && !signingOut && !deletionOutcome}
      /> : null}
    </SwipeDownKeyboardDismiss>
  </NativeLanguageContext.Provider>;
}

// Expo Router wraps this layout in the exported boundary, so a render error in
// any screen draws a recovery screen instead of a blank or closed app.
export { RootErrorBoundary as ErrorBoundary };

export default function RootLayout() {
  // #13210: the gesture root lets PressableScale's native touch-down start the
  // press on the UI thread, so a press shows even while JavaScript is busy.
  return (
    <GestureHandlerRootView style={styles.gestureRoot}>
      <SafeAreaProvider>
        <WindowBottomInsetPublisher />
        <ReadingRegionsProvider>
        <AppProvider>
          <ThemeProvider>
            <NavigationRoot />
          </ThemeProvider>
        </AppProvider>
        </ReadingRegionsProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const LOCK_COLUMN_MAX_WIDTH = 480;

const styles = StyleSheet.create({
  gestureRoot: { flex: 1 },
  floatingControls: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  coverFrame: { flex: 1 },
  locked: { flexGrow: 1, justifyContent: 'center', padding: spacing.xl, gap: spacing.lg },
  // An unfolded iPhone Duo pane is wider than a phone; Unlock and Sign out
  // keep a phone's measure there, centred (a portrait phone is narrower).
  lockedColumn: { width: '100%', maxWidth: LOCK_COLUMN_MAX_WIDTH, alignSelf: 'center' },
  privacyCover: { flexGrow: 1, justifyContent: 'center' },
  downloadsLink: { minHeight: minimumTouchTarget, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.sm },
  downloadsLabel: { fontSize: 15, lineHeight: 20, ...typeface.control, textDecorationLine: 'underline', flexShrink: 1 },
});
