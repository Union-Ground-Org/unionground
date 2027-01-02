import { ANDROID_RAIL_WIDTH, SideTools, ToolLane, edgeObstacles, sideToolFrame } from '../../src/lib/sideTabTools';
import { ReadingFrame, useReadingFrame, useReadingRegions } from '../../src/lib/readingRegions';
import { usePeerInbox } from '../../src/features/PeerInbox';
import { useNativeUi } from "../../src/lib/useNativeUi";
import { Ionicons } from '@expo/vector-icons';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { useNavigation, usePathname, useRoute, useRouter } from 'expo-router';
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactElement } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from '../../src/components/Text';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { phoneTabs, usePublishTabUnread } from '../../src/lib/phoneTabs';
import { useToolKeyboardTop } from '../../src/lib/toolKeyboard';
import { AndroidTabCapsule, type AndroidTab } from '../../src/components/AndroidTabCapsule';
import { AndroidTabRail } from '../../src/components/AndroidTabRail';
import { SideToolsFold } from '../../src/components/SideToolsFold';
import { FontScaleRelayout } from '../../src/components/FontScaleRelayout';
import { PressableScale } from '../../src/components/PressableScale';
import { useChannelStore } from '../../src/data/useChannels';
import { requestHomeScrollToTop, useDockSuppressed, useHomeAwayFromTop } from '../../src/lib/chrome';
import { IOS_NATIVE_TAB_BAR_HEIGHT } from '../../src/lib/chromeGeometry';
import { PlusChooser } from '../../src/components/PlusChooser';
import { ScheduleMeetingSheet } from '../../src/components/ScheduleMeetingSheet';
import { PersonalReminderSheet } from '../../src/components/PersonalReminderSheet';
import { LogCallSheet } from '../../src/components/LogCallSheet';
import { WorkplaceIssueSheet } from '../../src/components/WorkplaceIssueSheet';
import { AppFeedbackSheet } from '../../src/components/AppFeedbackSheet';
import { WeeklyCheckInHost } from '../../src/components/WeeklyCheckInHost';
import { usePlusChooser, type PlusChoice } from '../../src/features/usePlusChooser';
import { plusTabFor, type PlusChoiceKey } from '../../src/lib/plusChooser';
import { barCarriesPageAction, useTabStrip } from '../../src/lib/tabBarAction';
import { unfoldTabRoot, useTabRootFolded, useTabRootPillCondensed } from '../../src/lib/tabRootScroll';
import { conversationUnreadStore } from '../../src/lib/conversationUnread';
import { peerConversationScope } from '../../src/lib/peerConversationScope';
import { inboxUnreadBadgeSettles, nativeInboxUnreadItemCount, settleInboxUnreadBadge } from '../../src/lib/messageInbox';
import { rememberSettledBadge, settledBadgeFor } from '../../src/lib/tabBadgeSettled';
import { useScreenReader } from '../../src/lib/screenReader';
import { haptics } from '../../src/services/haptics';
import { useApp } from '../../src/state/AppProvider';
import { elevation } from '../../src/theme/elevation';
import { useTheme } from '../../src/theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../../src/theme/tokens';

import { typeface } from '../../src/theme/typeface';
// System tab hosts on both platforms. iPhone receives UIKit's real tab bar;
// Android receives its platform-native tab treatment. The Union Ground dock
// is exactly Home, Work, Guide, Campaign, Account (the web shell and
// native mobile contract); Messages, Pulse and the other supporting
// destinations open from All tools without displacing these five.
//
// minimizeBehavior: scrolling any tab down condenses the system bar to that
// tab's own control in its leftmost slot for sighted iOS members; returning
// the page to its top restores the full native set (#13568).
// iOS owns this motion and material, and its Reduce Motion setting. VoiceOver
// keeps the full five-tab bar: minimize stands down while a screen reader is
// running so destinations never leave the accessibility tree.
// #13762: beside the bar, the system bottom accessory (iOS 26) carries + on
// every tab, which opens iPhone's menu of the things to add, and on My work
// the page's strip; Android's capsule carries + as a round button whose
// column springs up above it. Pushed screens keep their own layout.
// UX-UNIONGROUND-NATIVE-ANDROID-TAB-BAR-OFF-PALETTE-AND-UNLABELED-TABS-20261109:
// Android labels all five tabs, as iPhone does, and marks the selected one
// with the palette's light green pill (dark green icon and label on it, a
// pair the theme contrast test holds to AA) instead of the platform's stock
// lavender, and a press ripples in the dark green focus color, which reads on
// both the pill and the canvas. The Android prebuild mod keeps the hidden
// bar out of React Native hit testing so Home can scroll to the edge.
export default function TabLayout() {
  const { t } = useNativeUi();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const stackRoutes = useNavigation().getState()?.routes ?? [];
  const hostKey = useRoute().key;
  const hostIndex = stackRoutes.findIndex(({ key }) => key === hostKey);
  // A case pushes a second tab host with the same Messages URL. The route key
  // tells the two hosts apart even while both are still mounted.
  const pushedFromCase = hostIndex > 0 && stackRoutes[hostIndex - 1]?.name === 'issue/[id]';
  // TabRouter reads its Back policy at mount. For a direct link into a
  // non-Home tab, retain its initial-route behavior so Back can reach Home.
  const [androidTabHistory] = useState(Platform.OS === 'android' && pathname === '/home');
  const window = useWindowDimensions();
  const regions = useReadingRegions(window.width, window.height);
  const frame = useReadingFrame();
  const edge = regions?.verticalEdge ?? 0;
  // #15462: an open Android foldable
  // keeps its controls in a column beside the page. That column never covers
  // the page or a Home drawer, so it neither folds nor steps aside.
  const androidRail = Platform.OS === 'android' && edge !== 0;
  const suppressed = useDockSuppressed();
  const hidden = suppressed && !androidRail;
  const homeAwayFromTop = useHomeAwayFromTop();
  const screenReader = useScreenReader();
  const tabAwayFromTop = useTabRootPillCondensed(pathname);
  const tabFolded = useTabRootFolded(pathname);
  const awayFromTop = pathname === '/home' ? homeAwayFromTop : tabAwayFromTop;
  const androidFolded = Platform.OS === 'android' && (pathname === '/home' ? homeAwayFromTop : tabFolded) && !hidden && !androidRail && !screenReader;
  // UIKit expands a minimized bar only on an upward scroll it sees, so a tab
  // back at its top kept the lone control until it was tapped (#9607).
  // When the tab returns to its top the behaviour is 'never' for a moment,
  // which brings the full bar back, then 'onScrollDown' again, so the next
  // scroll down still condenses it from its first swipe.
  const [seenAwayFromTop, setSeenAwayFromTop] = useState(awayFromTop);
  const [restoringState, setRestoringTabBar] = useState(false);
  const awayChanged = seenAwayFromTop !== awayFromTop;
  const restoringTabBar = awayChanged ? !awayFromTop : restoringState;
  if (awayChanged) {
    setSeenAwayFromTop(awayFromTop);
    setRestoringTabBar(restoringTabBar);
  }
  useEffect(() => {
    if (!restoringTabBar) return undefined;
    const timer = setTimeout(() => setRestoringTabBar(false), TAB_BAR_RESTORE_MS);
    return () => clearTimeout(timer);
  }, [restoringTabBar]);
  const { dashboard, mode, previewHat, session, organizationID, confirmedMembershipScope, sessionRestricted } = useApp();
  const store = useChannelStore();
  // BUG-UG-MOBILE-MESSAGES-TAB-BADGE-COUNTS-DIRECT-THREADS-ONLY-20260914:
  // the last count with both channels and private chats ready lives in
  // src/lib/tabBadgeSettled, keyed by reader, organization and chapter so a former
  // account's count never survives into the next session and so a remount of
  // this host (deep link + back) keeps the settled count instead of the
  // direct-only sum. Read by settleInboxUnreadBadge while the store is
  // idle/loading.
  useSyncExternalStore(store.subscribe, store.getVersion);
  // The conversation half subscribes to its own versioned store exactly like
  // the channel half above, so a new committee reply re-renders the badge
  // without waiting for a manual dashboard refresh. Messages is not a dock
  // root, so the settled unread count rides on Home, whose stat band and
  // takeover cards lead to the inbox.
  useSyncExternalStore(conversationUnreadStore.subscribe, conversationUnreadStore.getVersion);
  const channels = store.channels().filter((channel) => (
    mode !== 'preview' || previewHat !== 'member' || !channel.locked
  ));
  // The module-global store is consulted only in authenticated mode: after
  // sign-out or on PREVIEW entry AppProvider resets it, but preferring the
  // dashboard here too guarantees the badge can never count a former live
  // account's conversations against the preview inbox.
  const conversations = (mode === 'authenticated'
    ? conversationUnreadStore.conversations()
    : null) ?? dashboard?.conversations ?? [];
  const authenticated = mode === 'authenticated';
  const peerInbox = usePeerInbox();
  const member = authenticated && !sessionRestricted && session?.user.id && dashboard?.member.id === session.user.id
    ? dashboard.member : null;
  // The root's peer read also permits a confirmed organization-only member.
  // An unconfirmed null placement keeps the direct/channel fallback in a
  // separate badge scope; it cannot certify or inherit a peer count.
  const chapterless = member?.chapterID === null;
  const peerScope = member ? peerConversationScope(member.id, organizationID, member.chapterID, confirmedMembershipScope) : null;
  const settledKey = peerScope ?? (member && chapterless ? JSON.stringify([member.id, organizationID, null, 'direct-only']) : null);
  const peers = peerScope === null ? { items: [], pending: false, failed: false } : peerInbox;
  const peersReady = settledKey !== null && !peers.pending && !peers.failed;
  const computedUnread = nativeInboxUnreadItemCount(conversations, channels, peers.items);
  const storeStatus = store.status();
  if (peersReady && inboxUnreadBadgeSettles(storeStatus)) rememberSettledBadge(settledKey, computedUnread);
  // null = no settled count yet in this session: the badge stays hidden
  // rather than presenting the direct-only sum.
  const lastSettled = settledBadgeFor(settledKey);
  const unreadMessages = settledKey === null ? null : settleInboxUnreadBadge({
    authenticated,
    status: storeStatus,
    channelCount: store.channels().length,
    computed: computedUnread,
    lastSettled,
    peersReady,
  });
  // #12788 (option B): on Android the native bar stays hidden and the
  // floating capsule below is the tab bar; it gives way to the tab's own
  // control while the tab is folded (#13568) and to the Home drawers (dock
  // suppressed).
  const router = useRouter();
  const androidCapsule = Platform.OS === 'android' && !hidden && !androidRail && !androidFolded;
  const androidTabs = phoneTabs(t, unreadMessages);
  usePublishTabUnread(unreadMessages);
  const currentTab = androidTabs.find((tab) => pathname === `/${tab.name}` || pathname.startsWith(`/${tab.name}/`))?.name ?? null;
  const foldedTab = androidTabs.find((tab) => tab.name === currentTab);
  const foldedLabels: Record<AndroidTab['name'], string> = {
    home: t("Home, navigation minimized"),
    work: t("My work, navigation minimized"),
    compass: t("Guide, navigation minimized"),
    campaign: t("Campaign, navigation minimized"),
    account: t("Account, navigation minimized"),
  };
  // #13762: + rides beside the bar on every tab where the person may add
  // something; on iPhones before iOS 26 (without the system bottom accessory)
  // + and the strip sit inside the page just above the tab bar. A pushed
  // screen and the Home drawers show none here. The strip steps aside (kept in
  // place, so iPhone's menu is not torn down) while the choices are open.
  const plus = usePlusChooser(currentTab);
  const [plusOpen, setPlusOpen] = useState(false);
  const keyboardTop = useToolKeyboardTop(edge !== 0);
  const iosSystemAccessory = Platform.OS === 'ios' && !edge && barCarriesPageAction();
  const iosInPageChrome = Platform.OS === 'ios' && !edge && !iosSystemAccessory;
  const chromeCarriesPlus = !pushedFromCase && !hidden && (barCarriesPageAction() || !!edge || iosInPageChrome);
  const plusShown = chromeCarriesPlus && plus.choices.length > 0;
  const plusControl = plusShown ? { choices: plus.choices, choose: plus.choose, onOpenChange: setPlusOpen } : null;
  const tabStrip = useTabStrip(currentTab);
  const pageStrip = !pushedFromCase && !hidden ? tabStrip : null;
  const strip = pageStrip ? (
    <View accessibilityElementsHidden={plusOpen} importantForAccessibility={plusOpen ? 'no-hide-descendants' : 'auto'} pointerEvents={plusOpen ? 'none' : 'box-none'} style={{ opacity: plusOpen ? 0 : 1 }}>
      {Platform.OS === 'ios' ? <FontScaleRelayout>{pageStrip}</FontScaleRelayout> : pageStrip}
    </View>
  ) : null;
  const iosInPageStrip = iosInPageChrome && (pathname === '/home' ? homeAwayFromTop : tabFolded) && !screenReader ? null : strip;
  // The side strip stays reachable even when scrolling would have folded
  // the bottom accessory. Its filters scroll independently of the native +.
  const side = edge === 1 ? 'left' : 'right';
  const tools = edge && !androidRail && (strip || plusControl) ? sideToolFrame(
    side, insets, frame?.height ?? window.height, keyboardTop,
    edgeObstacles(side, insets, window.width, regions?.occlusions),
    !!strip, !!plusControl, frame?.windowY,
  ) : null;
  // The pages beside Android's column read their own width and no right edge.
  const railWidth = androidRail ? ANDROID_RAIL_WIDTH + insets.right : 0;
  const pageFrame = useMemo(() => railWidth ? {
    ...frame,
    width: (frame?.width ?? window.width) - railWidth,
    height: frame?.height ?? window.height,
    contentWidth: (frame?.contentWidth ?? window.width - insets.left - insets.right) - ANDROID_RAIL_WIDTH,
  } : frame, [railWidth, frame, window.width, window.height, insets.left, insets.right]);
  const pageInsets = useMemo(() => railWidth ? { ...insets, right: 0 } : insets, [railWidth, insets]);
  const selectAndroidTab = (tab: AndroidTab['name'], alreadySelected: boolean) => {
    if (alreadySelected) {
      if (tab === 'home') requestHomeScrollToTop();
      return;
    }
    router.navigate(`/${tab}`);
  };
  // Never pad NativeTabs.Trigger's container (contentStyle): that shrinks the
  // ScrollView viewport and creates an opaque bottom clipping band over cards
  // and rows, violating the no-bands contract. Each tab Screen already reserves
  // its own scroll-end bottomInset for the floating + and strip row.
  return (
    <View style={[styles.host, { backgroundColor: theme.background }]}>
      <ToolLane.Provider value={tools?.adjacent ? side : null}>
      <ReadingFrame.Provider value={pageFrame}>
      <SafeAreaInsetsContext.Provider value={pageInsets}>
      <View style={[styles.host, { marginRight: railWidth }]}>
      <NativeTabs
        backBehavior={androidTabHistory ? 'history' : undefined}
        backgroundColor={theme.background}
        disableTransparentOnScrollEdge
        hidden={Platform.OS === 'android' || hidden || androidFolded}
        iconColor={{ default: theme.mutedForeground, selected: theme.primary }}
        indicatorColor={theme.secondary}
        labelVisibilityMode="labeled"
        labelStyle={{
          default: { color: theme.mutedForeground, fontSize: 11, ...typeface.control },
          selected: { color: theme.primary, fontSize: 11, ...typeface.controlStrong },
        }}
        minimizeBehavior={screenReader || currentTab === null || restoringTabBar ? 'never' : 'onScrollDown'}
        badgeBackgroundColor={theme.destructive}
        rippleColor={theme.ring}
        // No separator line along the tab bar's top edge: iOS draws its
        // default hairline when this is left unset
        // (UX-UG-NATIVE-SHARED-CHROME-EDGE-BANDS-20261118).
        shadowColor="transparent"
        tintColor={theme.primary}
      >
        {/* Home retains its native full-height scene/inset contract. Other iOS
            roots keep explicit Screen padding without UIKit adding it again.
            On Android the host would end the scene above the system navigation,
            a cut edge no capsule hides beside an open foldable's column; each
            page already ends clear of both (useNativeTabContentInset). */}
        {iosSystemAccessory && (plusControl || strip) ? (
          <NativeTabs.BottomAccessory>
            <PageAccessory plus={plusControl} strip={strip} />
          </NativeTabs.BottomAccessory>
        ) : null}
        <NativeTabs.Trigger name="home" accessibilityLabel={t("Home, 1 of 5")} testID="native-tab-home" disableAutomaticContentInsets={Platform.OS === 'android'}>
          <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md="home" />
          <NativeTabs.Trigger.Label>{t("Home")}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Badge hidden={unreadMessages === null || unreadMessages === 0}>
            {unreadMessages !== null && unreadMessages > 99 ? '99+' : unreadMessages !== null && unreadMessages > 0 ? String(unreadMessages) : undefined}
          </NativeTabs.Trigger.Badge>
        </NativeTabs.Trigger>
            <NativeTabs.Trigger name="work" accessibilityLabel={t("My work, 2 of 5")} disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon sf={{ default: 'briefcase', selected: 'briefcase.fill' }} md="work" />
          <NativeTabs.Trigger.Label>{t("My work")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="compass" accessibilityLabel={t("Guide, 3 of 5")} disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon sf={{ default: 'location', selected: 'location.fill' }} md="explore" />
          <NativeTabs.Trigger.Label>{t("Guide")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="campaign" accessibilityLabel={t("Campaign, 4 of 5")} disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon sf={{ default: 'flag', selected: 'flag.fill' }} md="flag" />
          <NativeTabs.Trigger.Label>{t("Campaign")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="account" accessibilityLabel={t("Account, 5 of 5")} disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon sf={{ default: 'person.crop.circle', selected: 'person.crop.circle.fill' }} md="account_circle" />
          <NativeTabs.Trigger.Label>{t("Account")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
      </View>
      </SafeAreaInsetsContext.Provider>
      </ReadingFrame.Provider>
      </ToolLane.Provider>
      {androidRail ? (
        <AndroidTabRail
          tabs={androidTabs}
          current={currentTab}
          keyboard={Math.max(0, window.height - keyboardTop)}
          strip={strip}
          plus={plusControl ? <PlusChooser beside choices={plusControl.choices} onChoose={plusControl.choose} onOpenChange={setPlusOpen} /> : null}
          onSelect={selectAndroidTab}
        />
      ) : null}
      {tools ? (
        <View testID={`ios-side-tools-${side}`} pointerEvents="box-none" style={[styles.sideTools, tools.position]}>
          {/* + leads the column: never between the filters and the tabs. */}
          {plusControl ? (
            <View style={[styles.iosEdgePlusShadow, elevation.level2, { backgroundColor: theme.card }]}>
              <View style={[styles.iosEdgePlusCapsule, { backgroundColor: theme.card }]}>
                <PlusChooser choices={plusControl.choices} onChoose={plusControl.choose} onOpenChange={setPlusOpen} />
              </View>
            </View>
          ) : null}
          {strip && tools.folded ? <View style={styles.sideStrip} /> : strip ? (
            <SideTools.Provider value>
              <View style={[styles.sideStrip, { opacity: plusOpen ? 0 : 1 }]}
                accessibilityElementsHidden={plusOpen} pointerEvents={plusOpen ? 'none' : 'box-none'}>{pageStrip}</View>
            </SideTools.Provider>
          ) : null}
        </View>
      ) : null}
      {tools?.folded && pageStrip ? <SideToolsFold strip={pageStrip} side={side} position={tools.position} edges={insets} hidden={plusOpen} /> : null}
      {iosInPageChrome && (plusControl || iosInPageStrip) ? (
        <View pointerEvents="box-none" testID="ios-in-page-strip-row"
          style={[styles.iosInPageRow, {
            position: 'absolute', left: insets.left + spacing.md, right: insets.right + spacing.md,
            bottom: insets.bottom + IOS_NATIVE_TAB_BAR_HEIGHT + spacing.sm,
          }]}>
          {iosInPageStrip ? (
            <View pointerEvents="box-none" style={styles.iosInPageStripSlot}>{iosInPageStrip}</View>
          ) : null}
          {plusControl ? (
            <PlusChooser inPage choices={plusControl.choices} onChoose={plusControl.choose} onOpenChange={setPlusOpen} />
          ) : null}
        </View>
      ) : null}
      {androidCapsule ? (
        <AndroidTabCapsule
          strip={strip}
          tabs={androidTabs}
          current={currentTab}
          plus={plusControl ? <PlusChooser choices={plusControl.choices} onChoose={plusControl.choose} onOpenChange={setPlusOpen} /> : null}
          onSelect={selectAndroidTab}
        />
      ) : null}
      {androidFolded && foldedTab ? (
        <View pointerEvents="box-none" style={[styles.androidHomeHost, { bottom: insets.bottom + spacing.xl }]}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={foldedLabels[foldedTab.name]}
            onPress={() => {
              void haptics.select();
              if (foldedTab.name === 'home') requestHomeScrollToTop();
              else unfoldTabRoot(pathname);
            }}
            resting={elevation.level0}
            style={[styles.androidHome, { backgroundColor: theme.card, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.pill }]}
          >
            <Ionicons name={foldedTab.selectedIcon} size={24} color={theme.primary} />
            {foldedTab.badge ? (
              <View style={[styles.androidFoldedBadge, { backgroundColor: theme.primary }]}>
                <Text allowFontScaling={false} style={[styles.androidFoldedBadgeText, { color: theme.primaryForeground }]}>{foldedTab.badge > 99 ? '99+' : String(foldedTab.badge)}</Text>
              </View>
            ) : null}
          </PressableScale>
        </View>
      ) : null}
      {androidFolded && plusControl ? (
        <View pointerEvents="box-none" style={[styles.androidFoldedAction, { bottom: insets.bottom + spacing.xl }]}>
          <PlusChooser choices={plusControl.choices} onChoose={plusControl.choose} onOpenChange={setPlusOpen} />
        </View>
      ) : null}
      <ScheduleMeetingSheet enabled={chromeCarriesPlus} />
      <LogCallSheet enabled={chromeCarriesPlus} />
      <WorkplaceIssueSheet enabled={chromeCarriesPlus} />
      <PersonalReminderSheet enabled={chromeCarriesPlus && currentTab !== null} />
      <WeeklyCheckInHost enabled={chromeCarriesPlus} tab={currentTab} />
      <AppFeedbackSheet enabled={chromeCarriesPlus} tab={plusTabFor(currentTab)} />
    </View>
  );
}

type PlusControl = { choices: readonly PlusChoice[]; choose: (key: PlusChoiceKey) => void; onOpenChange: (open: boolean) => void };

// With the row to itself (no strip, or folded beside the tab control) + says
// Add beside it; beside the strip it is the round + alone.
function PageAccessory({ plus, strip }: { plus: PlusControl | null; strip: ReactElement | null }) {
  const { t } = useNativeUi();
  const placement = NativeTabs.BottomAccessory.usePlacement();
  if (!strip || placement === 'inline') {
    return plus ? <PlusChooser title={t('Add')} choices={plus.choices} onChoose={plus.choose} onOpenChange={plus.onOpenChange} /> : null;
  }
  return (
    <View style={styles.accessory}>
      <View pointerEvents="box-none" style={styles.accessoryStrip}>{strip}</View>
      {plus ? <PlusChooser choices={plus.choices} onChoose={plus.choose} onOpenChange={plus.onOpenChange} /> : null}
    </View>
  );
}

// Long enough for UIKit to take the 'never' behaviour and expand the bar.
const TAB_BAR_RESTORE_MS = 300;

const styles = StyleSheet.create({
  host: { flex: 1 },
  accessory: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  // The strip gives way to + and scrolls inside what is left. Without this it
  // took the whole row, and the glass cut both the first chip and +.
  accessoryStrip: { flexShrink: 1, minWidth: 0 },
  androidHomeHost: {
    position: 'absolute',
    left: 0,
    width: '20%',
    alignItems: 'center',
  },
  // #12788 (android-member-172): the minimized control is the Home tab's icon
  // in its own slot on a quiet capsule, like the back circle, never a dark
  // filled floating action (apps/mobile/AGENTS.md: "never recenter or enlarge
  // it into a floating primary action"). Its keyline is set inline on the
  // control, which the edge-band check reads as the control's own edge.
  androidHome: {
    width: minimumTouchTarget,
    height: minimumTouchTarget,
    minHeight: minimumTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  androidFoldedBadge: { position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  androidFoldedBadgeText: { fontSize: 11, lineHeight: 14, ...typeface.controlStrong },
  // #13568, #13762: + keeps its place at the right end while the capsule is
  // folded to the tab's own control.
  androidFoldedAction: { position: 'absolute', right: spacing.md },
  // #13762 (area 8): older iPhones before iOS 26 have no system bottom
  // accessory; the strip and + sit inside the page just above the tab bar with
  // no edge band of their own.
  iosInPageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.xs,
  },
  iosInPageStripSlot: { flex: 1, minWidth: 0, alignItems: 'center' },
  sideTools: { position: 'absolute', justifyContent: 'flex-end', gap: spacing.xs },
  sideStrip: { flexShrink: 1, minHeight: minimumTouchTarget },
  iosEdgePlusShadow: { width: minimumTouchTarget, height: minimumTouchTarget, borderRadius: radii.pill },
  iosEdgePlusCapsule: {
    width: minimumTouchTarget,
    height: minimumTouchTarget,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
