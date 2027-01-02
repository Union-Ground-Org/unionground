import { ReasonedPressable } from './ReasonedPressable';
import { Ionicons } from '@expo/vector-icons';
import { useNavigationContainerRef, usePathname } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { overlayEdges, sideBarTopOffset, useReadingRegions, useSideTabs } from '../lib/readingRegions';
import { ANDROID_RAIL_WIDTH } from '../lib/sideTabTools';

import { PREVIEW_HATS, type PreviewHatKey } from '../data/preview';
import {
  FLOATING_CONTROL_HIT_WIDTH,
  FLOATING_CONTROL_LIFT,
  FLOATING_CONTROL_SIZE,
  HAT_MENU_ROW_HEIGHT,
  HAT_MENU_WIDTH,
  PILL_SHEEN_CYCLE_MS,
  floatingControlHitHeight,
  floatingControlTop,
  hatMenuBottomInset,
  hatMenuMaxHeight,
  hatMenuTop,
  hatPillPlacementForPath,
  homeDrawerReveal,
  homeScrollOffset,
  useCompassDrawerEngaged,
  useDockSuppressed,
  useHomeAwayFromTop,
} from '../lib/chrome';
import { useHatSwitcherRequests } from '../lib/hatSwitcher';
import { beginHatSwitchCover, endHatSwitchCover } from '../lib/hatSwitchCover';
import { HAT_MENU_CLOSE_MS, HAT_MENU_OPEN_MS, HAT_MENU_START_SCALE, HAT_MENU_TRAVEL, closeHatSwitcherMenu, openHatSwitcherMenu } from '../lib/hatSwitcherSheetMotion';
import { COMPACT_DEMO_LABEL_TEXT_CAP, DEMO_PILL_LABEL_FONT_SIZE, DEMO_PILL_LABEL_LINE_HEIGHT, compactDemoPillGrows, compactDemoPillWidth, demoPillLabelSize } from '../lib/chromeGeometry';
import { pinnedHeaderLayout } from '../lib/pinnedHeaderOrder';
import { openedPath } from '../lib/openedEdge';
import { nativeTabPath } from '../lib/quickActions';
import { demoRoleTipShown, demoRoleTipTop, demoRoleTipWidth } from '../lib/demoRoleTip';
import { setFocusedTabPath, useTabRootPillCondensed } from '../lib/tabRootScroll';
import { TRAILING_CONTROL_SHIFT, useHoldDemoPill, useTrailingControlShown } from '../lib/trailingControl';
import { useReduceMotion } from '../lib/reduceMotion';
import { useReduceTransparency } from '../lib/reduceTransparency';
import { demoRoleTip, useDemoRoleTip } from '../services/demoRoleTip';
import { haptics } from '../services/haptics';
import { SAMPLE_HATS, SAMPLE_NETWORK_LIMIT, SampleNetworkLimitError } from '../services/sampleSession';
import { storeDemoText } from '../lib/storeDemoCopy';
import { useApp } from '../state/AppProvider';
import { useNativeUi } from '../lib/useNativeUi';
import { elevation } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { SHINE_BORDER_WIDTH } from '../theme/shineBorder';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { DemoRoleTip } from './DemoRoleTip';
import { PressableScale } from './PressableScale';
import { ShineBorder } from './ShineBorder';
import { FrostedCapsule } from './TopChrome';
import { Body, useOutcomeAnnouncement } from './ui';

import { typeface } from '../theme/typeface';
import type { HatKey } from '../lib/hatFunctions';
// The pill is its own floating frosted capsule now, the same height as every
// other floating control
// (REQ-UG-MOBILE-TOP-CHROME-PROGRESSIVE-BLUR-FLOATING-PILL-20261010): the
// 36pt pill rode a fixed strip, and on a pushed screen its compact form
// collapsed to a two-line stack 2pt from the screen edge.
const PILL_HEIGHT = FLOATING_CONTROL_SIZE;
// The tap target is the anchor slot, not a hitSlop: it is 48pt wide (as wide as
// the grown capsule on Android at large text, ledger 1704 / 1834) and holds
// 48pt below the safe-area line, anchored at the capsule's top edge so it never
// grows into the status-bar frame, where a tap is never delivered (pull request 4254; the 8pt of overlap is added on top, not counted).
// The band was 36pt, ending at the content start line, until
// BUG-UG-NATIVE-TOUCH-TARGETS-UNDER-48PX-20261019 measured it on both
// phones; it now runs 20pt past that line, over the title text.
const COMPACT_PILL_WIDTH = FLOATING_CONTROL_HIT_WIDTH;

// The failure can mount while the role cover is still fading. The visible
// menu owns it after dismissal; a live region here would race that handoff.
function SwitchFailure({ children }: { children: string }) {
  const theme = useTheme();
  useOutcomeAnnouncement(children);
  return <View><Body style={[styles.status, { color: theme.destructive }]}>{children}</Body></View>;
}

// The sheen on the fill is a hint of the ring's own light, never a second
// surface: the decorative palette would fail contrast if it carried anything.
const PILL_SHEEN_FILL_OPACITY = 0.1;
// Only the words fade while the pill is held, never the ring or the keyline.
const PILL_PRESSED_LABEL_OPACITY = 0.82;

// Content can pass under the pill now, so the capsule carries a frosted
// backing under its shining border. Its dropdown is the only fully opaque
// surface. The menu drops from the pill it belongs to, the way a
// segmented picker or a nav-bar menu does on iOS.
export function HatSwitcher({ scrollsWithHome = false, onMenuVisibilityChange }: { scrollsWithHome?: boolean; onMenuVisibilityChange?: (visible: boolean) => void }) {
  const theme = useTheme();
  const { t, catalogLabel } = useNativeUi();
  const safe = useSafeAreaInsets();
  const dimensions = useWindowDimensions();
  const regions = useReadingRegions(dimensions.width, dimensions.height);
  const windowHeight = dimensions.height;
  const fontScale = dimensions.fontScale;
  // The role descriptions wrap in full at every text size, and from
  // the larger standard sizes (about 1.24 and up) the role menu also takes the
  // screen's width; every line in it stops at the app's 2x text cap. At XXXL
  // a fixed 280 pt menu chopped each role's words mid-line (demo audit, Nov 7,
  // 2026).
  const largeMenuText = fontScale > 1.2;
  const menuTextScale = Math.min(fontScale, HAT_MENU_TEXT_CAP);
  // The radio sits on the role name's line at every size, not the middle of a
  // tall row.
  const radioOffset = Math.max(0, (ROW_TITLE_LINE_HEIGHT * menuTextScale - RADIO_SIZE) / 2);
  const listRef = useRef<ScrollView>(null);
  const pathname = usePathname();
  const navigation = useNavigationContainerRef();
  const { mode, previewHat, switchPreviewHat, sampleHat, switchSampleHat, storeDemo, exitStoreDemo, storeDemoExitBusy, memberLanguage } = useApp();
  const demoText = storeDemoText(memberLanguage);
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [pendingHat, setPendingHat] = useState<HatKey | null>(null);
  const [failure, setFailure] = useState<string | { text: string; switchId: number } | null>(null);
  const switchId = useRef(0);
  // Live accounts have neither hat, so they never get a switcher.
  const activeHat = mode === 'preview' ? previewHat : sampleHat;
  const hats = mode === 'preview' ? PREVIEW_HATS : SAMPLE_HATS;
  const reduceMotion = useReduceMotion();
  // Whenever the list is taller than the menu (large text, a short screen):
  // as soon as it is measured it brings the current role into view, so an
  // Admin or President visitor sees their filled radio, and flashes the scroll
  // indicator; quiet hints then say while roles are hidden above or below.
  const rowLayouts = useRef(new Map<string, { y: number; height: number }>());
  const listViewport = useRef({ offset: 0, height: 0, content: 0 });
  const placedCurrentRole = useRef(false);
  const [endPadding, setEndPadding] = useState(0);
  const [hiddenRoles, setHiddenRoles] = useState({ above: false, below: false });
  const measureList = useCallback((next: Partial<{ offset: number; height: number; content: number }>) => {
    const viewport = { ...listViewport.current, ...next };
    listViewport.current = viewport;
    const overflows = viewport.height > 0 && viewport.content > viewport.height + 1;
    // Wait for every row: dynamic text gives each one a different height, and
    // native layout events need not arrive in role order.
    const selected = activeHat ? rowLayouts.current.get(activeHat) : undefined;
    if (viewport.height > 0 && !placedCurrentRole.current && selected && rowLayouts.current.size === hats.length) {
      const rows = [...rowLayouts.current.values()].sort((a, b) => a.y - b.y);
      const content = Math.max(...rows.map(row => row.y + row.height));
      const bottomClamp = Math.max(0, content - viewport.height);
      // Round the bottom clamp forward to a real row boundary. Rounding back
      // can hide the selected last row; native clamping can cut the first one.
      const boundary = rows.find(row => row.y >= bottomClamp)?.y ?? selected.y;
      const offset = Math.min(selected.y, boundary);
      const padding = Math.max(0, offset + viewport.height - content);
      setEndPadding(padding);
      // First let the trailing space reach native layout, otherwise scrollTo
      // would still be clamped to the old, mid-row maximum.
      if (viewport.content >= content + padding - 1) {
        placedCurrentRole.current = true;
        viewport.offset = offset;
        listRef.current?.scrollTo({ y: viewport.offset, animated: false });
        if (overflows) listRef.current?.flashScrollIndicators();
      }
    }
    const above = overflows && viewport.offset > 1;
    const below = overflows && viewport.offset + viewport.height < viewport.content - 1;
    setHiddenRoles((current) => (current.above === above && current.below === below ? current : { above, below }));
  }, [activeHat, hats.length]);
  // Reduce Transparency asks for opaque chrome: the pill takes the card fill
  // and keeps its ring and keyline, so the demo boundary stays legible either way.
  const reduceTransparency = useReduceTransparency();
  // Press feedback fades only the words, so the keyline keeps its contrast.
  const [pressed, setPressed] = useState(false);
  const pulse = useRef(new Animated.Value(0)).current;
  const menu = useRef(new Animated.Value(0)).current;
  const homeAwayFromTop = useHomeAwayFromTop();
  // The drawer owns the pill only on Home. The retained Home scene can
  // still publish drawer state while a destination is becoming active.
  const homeDrawerOpen = useDockSuppressed();
  const drawerOpen = scrollsWithHome && homeDrawerOpen;
  const compassDrawerOpen = useCompassDrawerEngaged();
  // Home, Messages, Pulse and Work centre the labelled pill at their top.
  // Pushed screens (including Compass, My union and Account) keep a compact
  // trailing trigger beside Back. Both PREVIEW and SAMPLE use the same route
  // classification. Once Messages, Pulse or Work scrolls past the pill it
  // condenses to that compact corner pill and comes back at the top (record
  // 12784, option A); Home's pill travels away with its feed instead.
  const placement = hatPillPlacementForPath(pathname);
  const tabScrolled = useTabRootPillCondensed(placement === 'floating' && !scrollsWithHome ? pathname : null);
  const compact = placement === 'pinned-trailing' || tabScrolled;
  // The switcher is a window overlay. Keep its trailing controls aligned
  // with the pushed header, and its menu entirely on one side of a fold.
  const insets = overlayEdges(dimensions, safe, regions,
    compact ? { x: dimensions.width - safe.right, y: safe.top, width: 0, height: 0 } : null);
  // An open Android foldable's tab pages stop at its side column (record 15462).
  const sideTabs = useSideTabs() && (nativeTabPath(pathname) || openedPath(pathname));
  const sideEdges = { left: insets.left, right: insets.right + (sideTabs && Platform.OS === 'android' ? ANDROID_RAIL_WIDTH : 0) };
  // Record 13576: where a pushed screen's More circle holds the
  // right gutter, the compact pill sits just left of it.
  const besideMore = useTrailingControlShown() && placement === 'pinned-trailing';
  // Ledger 1704 / 1834: on Android above the default text size the compact pill
  // grows to hold DEMO and its chevron at their own size, since Android's
  // shrink-to-fit ignores its floor. A pushed screen's title keeps that width
  // clear while the pill is on screen (PinnedHeader).
  const compactGrows = compactDemoPillGrows(fontScale, Platform.OS);
  const compactWidth = compactDemoPillWidth(fontScale, Platform.OS);
  useHoldDemoPill(Boolean(activeHat) && hats.length > 0);
  // The tab in front, so a tab root learns which tab it is from its first
  // scroll (src/lib/tabRootScroll.ts).
  useEffect(() => {
    setFocusedTabPath(pathname);
    return () => { setFocusedTabPath(null); };
  }, [pathname]);
  const pillOffScreen = scrollsWithHome && homeAwayFromTop;
  // The one-time "tap DEMO to change the view" bubble (lib/demoRoleTip.ts).
  const tipState = useDemoRoleTip(Boolean(activeHat));
  const tipShown = demoRoleTipShown({ state: tipState, hasRole: Boolean(activeHat), compact, menuOpen: open, drawerOpen: drawerOpen || compassDrawerOpen, pillOffScreen });
  const tipIn = useRef(new Animated.Value(0)).current;
  // React Native hit-tests a view at opacity 0, so the tip takes no touch and
  // is hidden from VoiceOver and TalkBack until it has fully arrived; a tap
  // before it is painted would otherwise spend it unseen.
  const [tipReady, setTipReady] = useState(false);
  useEffect(() => {
    if (!tipShown) { tipIn.setValue(0); setTipReady(false); return; }
    if (reduceMotion) { tipIn.setValue(1); setTipReady(true); return; }
    // It arrives after the pill's entry lift, so the two never compete.
    const arrival = Animated.timing(tipIn, { toValue: 1, duration: 280, delay: 600, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    arrival.start(({ finished }) => { if (finished) setTipReady(true); });
    return () => { arrival.stop(); };
  }, [reduceMotion, tipIn, tipShown]);
  const tipWidth = demoRoleTipWidth({ windowWidth: dimensions.width - sideEdges.left - sideEdges.right, menuWidth: HAT_MENU_WIDTH, sidePadding: spacing.lg, edgeControl: minimumTouchTarget });

  useEffect(() => {
    onMenuVisibilityChange?.(open && Boolean(activeHat));
    return () => onMenuVisibilityChange?.(false);
  }, [activeHat, onMenuVisibilityChange, open]);

  useEffect(() => {
    if (!activeHat || reduceMotion) return;
    const pulseAnimation = Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 260, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]);
    pulseAnimation.start();
    return () => { pulseAnimation.stop(); };
  }, [activeHat, pulse, reduceMotion]);

  // An unmounted switcher leaves no running animation behind.
  useEffect(() => () => { menu.stopAnimation(); }, [menu]);

  const openMenu = useCallback(() => {
    void haptics.select();
    ++switchId.current;
    // Whoever has found the role menu no longer needs the tip.
    void demoRoleTip.markSeen();
    setFailure(null);
    // Reset before mounting the list, so no early native layout event can use
    // measurements from the previous role or text size.
    rowLayouts.current.clear();
    listViewport.current = { offset: 0, height: 0, content: 0 };
    placedCurrentRole.current = false;
    setEndPadding(0);
    setHiddenRoles({ above: false, below: false });
    setOpen(true);
    openHatSwitcherMenu(menu, reduceMotion, () =>
      Animated.timing(menu, { toValue: 1, duration: HAT_MENU_OPEN_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    );
  }, [menu, reduceMotion]);

  // b06-17: an authorization gate can ask for this menu from anywhere in the
  // app. The count seen at mount is the baseline, so a request left over from a
  // previous screen never opens the menu on arrival.
  const requests = useHatSwitcherRequests();
  const seenRequests = useRef(requests);
  useEffect(() => {
    if (requests === seenRequests.current) return;
    seenRequests.current = requests;
    openMenu();
  }, [openMenu, requests]);

  const closeMenu = useCallback(() => {
    // A rejection for the old menu must not speak into a reopened one.
    ++switchId.current;
    setFailure(null);
    closeHatSwitcherMenu(
      menu,
      reduceMotion,
      () => Animated.timing(menu, { toValue: 0, duration: HAT_MENU_CLOSE_MS, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
      () => setOpen(false),
    );
  }, [menu, reduceMotion]);

  // Leaving the route closes the menu; a dropdown never outlives its anchor.
  const lastPathname = useRef(pathname);
  useEffect(() => {
    if (lastPathname.current === pathname) return;
    lastPathname.current = pathname;
    if (open) closeMenu();
  }, [closeMenu, open, pathname]);

  // Not a Modal, so Android's back button no longer dismisses it for free.
  useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeMenu();
      return true;
    });
    return () => { subscription.remove(); };
  }, [closeMenu, open]);

  // The offline PREVIEW roster is retired (empty); the SAMPLE roster follows
  // the server's persona list, so a live SAMPLE persona always has its roles
  // (BUG-UG-NATIVE-DEMO-ENTRY-RESTORED-20261107).
  if (!activeHat || hats.length === 0) return null;
  const current = hats.find((item) => item.key === activeHat) ?? hats[0]!;
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] });
  const lift = pulse.interpolate({ inputRange: [0, 1], outputRange: [0, -2] });
  // The pill fades with the Home drawers' reveal: it is Home chrome, so it
  // leaves with the sheet rather than hovering, off-centre, over the drawer.
  const pillDim = Animated.subtract(1, homeDrawerReveal);
  const homeTravel = Animated.multiply(homeScrollOffset, -1);
  // Native scroll events drive both travel and visibility: a busy JS thread
  // must not leave this root sibling painted above the scene's safe viewport.
  const homePillVisibility = homeScrollOffset.interpolate({ inputRange: [0, FLOATING_CONTROL_LIFT], outputRange: [1, 0], extrapolate: 'clamp' });
  const pillOpacity = scrollsWithHome ? Animated.multiply(pillDim, homePillVisibility) : 1;
  const menuSlide = menu.interpolate({ inputRange: [0, 1], outputRange: [HAT_MENU_TRAVEL, 0] });
  // Record 12805 (motion-ios-028, motion-android-009): the menu grows out of the
  // pill it hangs from, not a flat fade; under Reduce Motion it is at full
  // size at once (the menu value snaps to 1).
  const menuScale = menu.interpolate({ inputRange: [0, 1], outputRange: [HAT_MENU_START_SCALE, 1] });
  const chevronTurn = menu.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] });
  // Keep the shared resting position; Home travels and fades over the first
  // control-lift distance rather than moving its content start or viewport.
  const pillTop = floatingControlTop(insets.top, spacing.xs);
  const sideBarLift = Platform.OS === 'ios' ? sideBarTopOffset(insets) : 0;
  const pillBandHeight = floatingControlHitHeight(insets.top, pillTop);
  const menuTop = hatMenuTop(pillTop, PILL_HEIGHT);
  const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'other';
  const menuMaxHeight = hatMenuMaxHeight(windowHeight, menuTop, hatMenuBottomInset(insets.bottom, platform, nativeTabPath(pathname) && !sideTabs), spacing.xl);
  // Visitors meet the same word as the web demo ("Guided demo"); SAMPLE stays
  // the internal name of the build and its sign-in safety marker.
  const modeLabel = mode === 'preview' ? 'PREVIEW' : 'DEMO';
  // Ink sits on the canvas while the pill is transparent, and on the card fill
  // once Reduce Transparency asks for an opaque pill: theme.foreground /
  // theme.cardForeground each pair with their surface at 14.9:1 or better.
  const ink = reduceTransparency ? theme.cardForeground : theme.foreground;

  async function selectHat(key: PreviewHatKey) {
    if (switching) return;
    if (mode === 'preview') {
      switchPreviewHat(key);
      closeMenu();
      return;
    }
    const id = ++switchId.current;
    setSwitching(true);
    setPendingHat(key);
    setFailure(null);
    // Record 12805: one cover names the role being opened while the switch
    // passes through the signed-out screen and the demo wait.
    const chosen = hats.find((item) => item.key === key);
    const attempt = beginHatSwitchCover(key, chosen ? catalogLabel(chosen.label) : key);
    try {
      const switched = await switchSampleHat(key);
      if (switched === true) {
        // Dismissing a case restores the underlying tab (often My work).
        // Reset the stack that owns (tabs) to a fresh Home, dropping every
        // old detail and tab history, including Messages opened from a case.
        navigation.reset({
          index: 0,
          routes: [{ name: '(tabs)', state: { index: 0, routes: [{ name: 'home' }] } }],
        });
      } else {
        // No change of role: keep the current screen, even off Home.
        endHatSwitchCover(attempt);
      }
      closeMenu();
    } catch (error) {
      endHatSwitchCover(attempt);
      if (switchId.current === id) {
        const text = error instanceof SampleNetworkLimitError ? demoText(SAMPLE_NETWORK_LIMIT) : t('Could not switch roles. Try again.');
        setFailure({ text, switchId: id });
      }
    } finally {
      setSwitching(false);
      setPendingHat(null);
    }
  }

  return (
    <>
      <View
        pointerEvents={drawerOpen || pillOffScreen ? 'none' : 'box-none'}
        accessibilityElementsHidden={drawerOpen || open}
        importantForAccessibility={drawerOpen || open ? 'no-hide-descendants' : 'auto'}
        style={[styles.anchor, sideEdges, compact ? styles.anchorTrailing : null, besideMore ? { paddingRight: pinnedHeaderLayout.trailingInset + TRAILING_CONTROL_SHIFT } : null, { top: pillTop, height: pillBandHeight }, sideBarLift ? { marginTop: sideBarLift } : null]}
      >
        {/* Fabric can keep the last native opacity and transform after the Home
            animation detaches. Give the pinned pill a fresh native host. */}
        <Animated.View
          key={scrollsWithHome ? 'home' : 'pinned'}
          accessibilityElementsHidden={scrollsWithHome && homeAwayFromTop}
          importantForAccessibility={scrollsWithHome && homeAwayFromTop ? 'no-hide-descendants' : 'auto'}
          style={{
            opacity: pillOpacity,
            transform: scrollsWithHome
              ? [{ translateY: homeTravel }, { scale }, { translateY: lift }]
              : [{ scale }, { translateY: lift }],
          }}
        >
          {/* Record 12805 (motion-android-024): the pill's press (compression on the
              UI thread, from the native touch-down) shows at once even while
              the app is busy; the label still dims while it is held. */}
          <PressableScale
            accessible
            accessibilityRole="button"
            accessibilityLabel={mode === 'preview' ? t('PREVIEW demo, switch role, {role}', { role: catalogLabel(current.label) }) : t('Demo, switch role, {role}', { role: catalogLabel(current.label) })}
            accessibilityHint={t('Opens the demo role menu')}
            // Names the signed-in demo persona for automation: the hat comes
            // from the session (sampleHatForSession), never from on-screen text.
            testID={`demo-signed-in-${activeHat}`}
            accessibilityState={{ expanded: open }}
            onAccessibilityTap={openMenu}
            onPress={open ? closeMenu : openMenu}
            onPressIn={() => setPressed(true)}
            onPressOut={() => setPressed(false)}
            resting={elevation.level0}
            style={compact ? [styles.compactTarget, { width: compactWidth }] : styles.floatingTarget}
          >
            {/* Frosted capsule: the backing lets the canvas through while the
                ink still reads on it, the ring is the identity, and the sheen
                drifts across keyline and fill together on one slow cycle. Off
                screen, under an open menu or drawer, or under Reduce Motion the
                ring and the sheen hold still. */}
            <FrostedCapsule style={[styles.pill, compact ? [styles.pillCompact, { width: compactWidth }] : styles.pillLabelled]}>
              <ShineBorder
                drift
                duration={PILL_SHEEN_CYCLE_MS}
                fillOpacity={PILL_SHEEN_FILL_OPACITY}
                paused={open || drawerOpen || pillOffScreen}
                style={styles.pillRing}
              >
                {/* The ring's colours are decorative and fall below 3:1 on the
                    light themes; this keyline is the boundary that carries the
                    contrast (theme.border is 3.5:1 or better on every theme). */}
                <View pointerEvents="none" style={[styles.keyline, { borderColor: theme.border }]} />
                <View style={[styles.pillInner, compact ? styles.pillInnerCompact : null, { opacity: pressed ? PILL_PRESSED_LABEL_OPACITY : 1 }]}>
                  {/* iOS fits a shrink-to-fit label once; after the system text
                      size changed with the app open it kept the old fit and the
                      label collapsed to a sliver until a restart (tooling ledger
                      375). Keyed by the font scale, the label is drawn afresh
                      at each new size. Where the compact pill grows (Android
                      above the default size, ledger 1704 / 1834) the label is
                      never shrunk: the capsule is as wide as the capped label. */}
                  {compact ? (
                    <Text key={`demo-mode-${fontScale}`} adjustsFontSizeToFit={!compactGrows} maxFontSizeMultiplier={COMPACT_DEMO_LABEL_TEXT_CAP} minimumFontScale={0.8} numberOfLines={1} style={[styles.compactMode, { color: ink }]}>{modeLabel} <Ionicons name="chevron-down" size={11} color={ink} /></Text>
                  ) : (
                    <>
                      {/* Android's shrink-to-fit collapses this label to a few
                          pixels in the content-sized row once system text is
                          large (font scale 2.0, Nov 8, 2026), so there the
                          label only stops at its 1.4x cap and ends with an
                          ellipsis if a narrow screen runs out of room. */}
                      {/* BUG-UNIONGROUND-ANDROID-DEMO-PILL-LABEL-CLIPPED-AT-LARGEST-TEXT-20261219
                          (record 14949): Android capped the label's font at 1.4x but
                          not its line height, so at the largest text the line
                          outgrew the 26pt capsule and the words were drawn
                          through its lower edge. There the label is drawn at
                          explicit, already-capped sizes; iPhone is unchanged. */}
                      <Text
                        key={`demo-label-${fontScale}`}
                        adjustsFontSizeToFit={Platform.OS !== 'android'}
                        maxFontSizeMultiplier={1.4}
                        allowFontScaling={Platform.OS === 'android' ? false : undefined}
                        minimumFontScale={0.7}
                        numberOfLines={1}
                        style={[styles.pillLabel, Platform.OS === 'android' ? demoPillLabelSize(fontScale) : null, { color: ink }]}
                      >
                        {modeLabel} · {catalogLabel(current.label)}
                      </Text>
                      <Animated.View style={{ transform: [{ rotate: chevronTurn }] }}>
                        <Ionicons name="chevron-down" size={12} color={ink} />
                      </Animated.View>
                    </>
                  )}
                </View>
              </ShineBorder>
            </FrostedCapsule>
          </PressableScale>
        </Animated.View>
      </View>
      {tipShown ? (
        // A sibling of the anchor, not a child: Android delivers no touch
        // outside a parent's bounds, and the anchor is only the pill's band.
        // On Home it hides as soon as the feed leaves its top (pillOffScreen),
        // before the pill's lift; it does not travel with the pill.
        <Animated.View
          pointerEvents={tipReady ? 'box-none' : 'none'}
          accessibilityElementsHidden={!tipReady}
          importantForAccessibility={tipReady ? 'auto' : 'no-hide-descendants'}
          style={[
            styles.tipHost,
            sideEdges,
            sideBarLift ? { marginTop: sideBarLift } : null,
            {
              top: demoRoleTipTop(pillTop, pillBandHeight),
              opacity: scrollsWithHome ? Animated.multiply(Animated.multiply(pillDim, homePillVisibility), tipIn) : tipIn,
              transform: scrollsWithHome ? [{ translateY: homeTravel }] : [],
            },
          ]}
        >
          <DemoRoleTip onOpenMenu={openMenu} onClose={() => { void demoRoleTip.markSeen(); }} width={tipWidth} />
        </Animated.View>
      ) : null}
      {open ? (
        // The overlay is the modal view: VoiceOver ignores its siblings (the
        // pill and the screen), and the two-finger scrub dismisses it.
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none" accessibilityViewIsModal onAccessibilityEscape={closeMenu}>
          {/* Transparent scrim: a dropdown dismisses on any outside tap and
              never dims the screen it hangs from. Assistive tech closes the
              menu with the Close row below, the escape gesture, or Back. */}
          <Pressable
            accessible={false}
            importantForAccessibility="no"
            style={StyleSheet.absoluteFill}
            onPress={closeMenu}
          />
          <View
            pointerEvents="box-none"
            style={[styles.menuHost, sideEdges, compact ? styles.menuHostTrailing : null, { top: menuTop }]}
          >
            <Animated.View
              style={[
                styles.menu,
                largeMenuText ? styles.menuLargeText : null,
                sideBarLift ? { marginTop: sideBarLift } : null,
                {
                  maxHeight: Math.max(0, menuMaxHeight - sideBarLift),
                  backgroundColor: theme.popover,
                  borderColor: theme.border,
                  opacity: menu,
                  transform: [{ translateY: menuSlide }, { scale: menuScale }],
                  transformOrigin: compact ? 'right top' : 'center top',
                },
              ]}
            >
              {/* While roles are hidden above, a small "More above" on the
                  caption's line and a hairline under it say the list is
                  scrolled; neither changes the caption's height, so the list
                  never moves. */}
              <View style={[styles.captionRow, { borderBottomColor: hiddenRoles.above ? theme.border : 'transparent' }]}>
                {/* Record 12805 (motion-ios-015): while a switch runs, the caption
                    line says so in place of "Switch role", so the menu does not
                    grow a new line that pushes Exit demo and Close down. */}
                <Text maxFontSizeMultiplier={HAT_MENU_TEXT_CAP} style={[styles.menuCaption, { color: theme.mutedForeground }]} accessibilityRole="header" accessibilityLiveRegion="polite">
                  {switching ? t('Switching…') : t('Switch role')}
                </Text>
                {hiddenRoles.above ? (
                  <Text maxFontSizeMultiplier={HAT_MENU_TEXT_CAP} numberOfLines={1} accessibilityElementsHidden importantForAccessibility="no" style={[styles.foldHintLabel, styles.moreAbove, { color: theme.mutedForeground }]}>{t('More above')}</Text>
                ) : null}
              </View>
              <View style={styles.listFrame}>
              <ScrollView
                ref={listRef}
                bounces={false}
                style={styles.listScroll}
                contentContainerStyle={{ paddingBottom: endPadding }}
                keyboardShouldPersistTaps="handled"
                scrollEventThrottle={32}
                onLayout={(event) => measureList({ height: event.nativeEvent.layout.height })}
                onContentSizeChange={(_width, height) => measureList({ content: height })}
                onScroll={(event) => measureList({ offset: event.nativeEvent.contentOffset.y })}
              >
                <View accessibilityLabel={t('Switch role')} style={styles.list}>
                  {hats.map((item, index) => {
                    const selected = item.key === (pendingHat ?? activeHat);
                    const role = catalogLabel(item.label);
                    const description = catalogLabel(item.description);
                    return (
                      <ReasonedPressable
                        key={item.key}
                        onLayout={(event) => {
                          const { y, height } = event.nativeEvent.layout;
                          rowLayouts.current.set(item.key, { y, height });
                          measureList({});
                        }}
                        // iOS exposes radio roles as cells; buttons retain an
                        // actionable native trait alongside the selection.
                        accessible
                        accessibilityRole="button"
                        accessibilityState={{ selected, disabled: switching }}
                        accessibilityLabel={role}
                        accessibilityHint={t('Switches the demo to {role}. {description}', { role, description })}
                        disabled={switching} disabledReason={t('Switching…')} reasonShown
                        onPress={() => { void selectHat(item.key); }}
                        style={({ pressed }) => [
                          styles.row,
                          index > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border } : null,
                          { backgroundColor: selected ? theme.secondary : pressed ? theme.muted : 'transparent' },
                        ]}
                      >
                        {/* b03a-2: a radiogroup states its selection with a
                            leading ring on every row, filled on exactly one. */}
                        <View style={[styles.radio, { marginTop: radioOffset, borderColor: selected ? theme.primary : theme.mutedForeground }]}>
                          {selected ? <View style={[styles.radioFill, { backgroundColor: theme.primary }]} /> : null}
                        </View>
                        <View style={styles.rowCopy}>
                          <Text maxFontSizeMultiplier={HAT_MENU_TEXT_CAP} style={[styles.rowTitle, { color: theme.foreground }]}>{role}</Text>
                          {/* Record 14689, area 2: no line cap, so a longer Spanish description
                              wraps whole instead of ending in an ellipsis. */}
                          <Text maxFontSizeMultiplier={HAT_MENU_TEXT_CAP} style={[styles.rowBody, { color: theme.mutedForeground }]}>{description}</Text>
                        </View>
                      </ReasonedPressable>
                    );
                  })}
                </View>
              </ScrollView>
              {/* Over the list's bottom edge, on the menu's own fill: it hides
                  only the part of a row that is cut off anyway, and leaves no
                  band behind when the list reaches its end. */}
              {hiddenRoles.below ? <FoldHint label={t('Scroll for more roles')} scale={menuTextScale} color={theme.mutedForeground} background={theme.popover} border={theme.border} /> : null}
              </View>
              {typeof failure === 'string' ? (
                <View accessibilityLiveRegion="polite">
                  <Body style={[styles.status, { color: theme.destructive }]}>{failure}</Body>
                </View>
              ) : failure ? (
                <SwitchFailure key={failure.switchId}>{failure.text}</SwitchFailure>
              ) : null}
              {/* The store build's demo: the DEMO pill is its banner on every
                  screen, and Exit demo sits in its menu, returning the app to
                  the Production sign-in. */}
              {storeDemo ? (
                <ReasonedPressable
                  accessibilityRole="button"
                  accessibilityLabel={demoText('Exit demo')}
                  accessibilityHint={demoText('Returns to the Union Ground sign-in.')}
                  accessibilityState={{ disabled: switching || storeDemoExitBusy, busy: storeDemoExitBusy }}
                  disabled={switching || storeDemoExitBusy} disabledReason={t('Switching…')} reasonShown
                  onPress={() => {
                    setFailure(null);
                    void exitStoreDemo().catch(() => setFailure(demoText('The demo could not close. Try again.')));
                  }}
                  style={({ pressed }) => [
                    styles.closeRow,
                    { borderTopColor: theme.border, backgroundColor: pressed ? theme.muted : 'transparent' },
                  ]}
                >
                  <Text maxFontSizeMultiplier={HAT_MENU_TEXT_CAP} style={[styles.closeLabel, { color: theme.destructive }]}>{demoText(storeDemoExitBusy ? 'Closing the demo…' : 'Exit demo')}</Text>
                </ReasonedPressable>
              ) : null}
              {/* Screen readers and switch users close the menu from inside it:
                  the scrim behind a modal view is out of their reach. */}
              <ReasonedPressable
                accessibilityRole="button"
                accessibilityLabel={t('Close role menu')}
                accessibilityState={{ disabled: switching }}
                disabled={switching} disabledReason={t('Switching…')} reasonShown
                onPress={closeMenu}
                style={({ pressed }) => [
                  styles.closeRow,
                  { borderTopColor: theme.border, backgroundColor: pressed ? theme.muted : 'transparent' },
                ]}
              >
                <Text maxFontSizeMultiplier={HAT_MENU_TEXT_CAP} style={[styles.closeLabel, { color: theme.foreground }]}>{t('Close')}</Text>
              </ReasonedPressable>
            </Animated.View>
          </View>
        </View>
      ) : null}
    </>
  );
}

// A quiet line, not a control: it says roles are hidden above or below the
// list's edge and that the list scrolls. VoiceOver reaches every role by
// swiping, so the hint stays out of its way.
// It takes the touches that land on it, so a tap on the hint never selects the
// half-hidden role beneath it.
function FoldHint({ label, scale, color, background, border }: { label: string; scale: number; color: string; background: string; border: string }) {
  return (
    <View onStartShouldSetResponder={() => true} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.foldHint, { backgroundColor: background, borderTopColor: border }]}>
      <Ionicons name="chevron-down" size={Math.round(12 * scale)} color={color} />
      <Text maxFontSizeMultiplier={HAT_MENU_TEXT_CAP} style={[styles.foldHintLabel, { color }]}>{label}</Text>
    </View>
  );
}

const HAT_MENU_TEXT_CAP = 2;
const ROW_TITLE_LINE_HEIGHT = 22;
const RADIO_SIZE = 20;

const styles = StyleSheet.create({
  // The anchor is the tap target's band: `top` is the capsule's own top edge
  // and `height` is floatingControlHitHeight (the 48pt touch minimum below the
  // safe-area line plus the lift), so the target never reaches up into the
  // status-bar frame. The Animated.View and the Pressable inherit this height
  // (iOS tree, October 19: Button 36pt tall when the band was 36pt).
  anchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 30,
  },
  // The compact capsule keeps the right gutter of a pushed surface, beside the
  // floating back circle at the left gutter.
  anchorTrailing: {
    alignItems: 'flex-end',
    paddingRight: pinnedHeaderLayout.trailingInset,
  },
  // The pressable fills the band so the whole 48pt-wide column is live down
  // to the band's bottom edge, while the capsule paints only at the top.
  floatingTarget: { flex: 1, alignItems: 'center', justifyContent: 'flex-start' },
  compactTarget: { flex: 1, width: COMPACT_PILL_WIDTH, alignItems: 'center', justifyContent: 'flex-start' },
  pill: { height: PILL_HEIGHT, ...elevation.level2 },
  pillRing: { flex: 1, borderRadius: radii.pill },
  pillLabelled: { minWidth: 140 },
  pillCompact: { width: COMPACT_PILL_WIDTH },

  keyline: {
    position: 'absolute',
    top: SHINE_BORDER_WIDTH,
    right: SHINE_BORDER_WIDTH,
    bottom: SHINE_BORDER_WIDTH,
    left: SHINE_BORDER_WIDTH,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.pill,
  },
  pillInner: {
    flex: 1,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  // One line, never the two-line stack the October 9 capture showed.
  pillInnerCompact: { paddingHorizontal: spacing.xs },
  compactMode: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong },
  pillLabel: { flexShrink: 1, fontSize: DEMO_PILL_LABEL_FONT_SIZE, lineHeight: DEMO_PILL_LABEL_LINE_HEIGHT, ...typeface.controlStrong, letterSpacing: 0.25 },
  menuHost: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  tipHost: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 30,
  },
  menuHostTrailing: {
    alignItems: 'flex-end',
    paddingRight: pinnedHeaderLayout.hitInset,
  },
  menu: {
    // Level 3 (brief §A): the dropdown is the one elevated surface the
    // switcher owns; its rows stay flat on the menu canvas.
    width: HAT_MENU_WIDTH,
    maxWidth: '92%',
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.sm,
    overflow: 'hidden',
    ...elevation.level3,
  },
  menuLargeText: { width: '92%', maxWidth: 520 },
  menuCaption: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    fontSize: 11,
    lineHeight: 15,
    ...typeface.controlStrong,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  listScroll: { flexGrow: 0 },
  list: {},
  row: {
    minHeight: HAT_MENU_ROW_HEIGHT,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  radio: { width: RADIO_SIZE, height: RADIO_SIZE, borderRadius: RADIO_SIZE / 2, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioFill: { width: 10, height: 10, borderRadius: 5 },
  rowCopy: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 16, lineHeight: ROW_TITLE_LINE_HEIGHT, ...typeface.controlStrong },
  rowBody: { fontSize: 13, lineHeight: 18, ...typeface.bodyMedium },
  status: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  closeRow: {
    minHeight: minimumTouchTarget,
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeLabel: { fontSize: 15, lineHeight: 20, ...typeface.control },
  captionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth },
  moreAbove: { flexShrink: 1, marginLeft: spacing.sm, marginBottom: spacing.xs, fontSize: 11, lineHeight: 15 },
  listFrame: { flexShrink: 1 },
  foldHint: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth },
  foldHintLabel: { fontSize: 12, lineHeight: 16, ...typeface.control },
});
