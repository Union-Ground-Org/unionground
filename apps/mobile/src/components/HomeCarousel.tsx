import { useWorkplaceIssuesReleased, withoutHeldWorkplaceIssueGroups } from '../features/workplaceIssues/workplaceIssuesRelease';
import { useNativeUi } from "../lib/useNativeUi";
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Animated, BackHandler, Easing, Keyboard, PanResponder, Platform, Pressable, StyleSheet, useWindowDimensions, View, type TextProps, type ViewStyle } from 'react-native';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { contentStartInset, homeScrollOffset, readHomeScrollPosition, nativeTabContentInset, setDockSuppressed, syncHomeDrawerReveal, useDockSuppressed, useHomeAwayFromTop, useHomeHandleRowTop, useHomeScrollToTopRequests } from '../lib/chrome';
import { HOME_HANDLE_FADE, homeHandleClipInset, homeHandleDrawn, homeHandleReach, homeHandleWholeFromOffset, pinnedRowContentInset } from '../lib/chromeGeometry';
import { useScreenReader } from '../lib/screenReader';
import { TabHalves, useReadingFrame, useSideTabs } from '../lib/readingRegions';
import { drawerFrame, interactiveDrawer, type OpenDrawer } from '../lib/drawerEdgeGeometry';
import { DRAWER_DRAG_IDLE_MS, DRAWER_SPRING, DRAWER_SPRING_DEADLINE_MS, useDrawerRecoveryTimer } from '../lib/drawerRecovery';
import { fontScaleLayoutKey } from '../lib/fontScaleRelayout';
import { featureGroupsForHat, withMyCampaignGroup } from '../lib/hatFunctions';
import { GuidedListToggle } from '../features/onboardingGuide/OnboardingGuideCard';
import { useOnboardingGuide } from '../features/onboardingGuide/useOnboardingGuide';
import { searchableToolGroups } from '../features/searchTools';
import { guidedDestinationGroups, hiddenDestinationCount } from '../lib/onboardingGuide';
import { quickActionsScope } from '../lib/quickActions';
import { useReduceMotion } from '../lib/reduceMotion';
import { useTabRootExitBand } from '../lib/tabRootExitBand';
import { haptics } from '../services/haptics';
import { useApp } from '../state/AppProvider';
import { elevation, revealedShadow } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { FunctionDeck } from './FunctionDeck';

import { typeface } from '../theme/typeface';
// The side card: each drawer takes
// 83% of the width, so a 17% strip of Home stays showing.
const DRAWER_WIDTH_RATIO = 0.83;
// BUG-UNIONGROUND-NATIVE-HOME-DRAWER-FRAME-SEAMS-20261102:
// the moving Home sheet is a rounded panel with a shadow, not a
// flat edge with a hairline, with the level-3 shadow (src/theme/elevation.ts).
// Its corner is the screen's own corner, at
// full size from the first pixel of a swipe and on Apple's continuous curve
// (iPhone only; Android draws the plain curve), so the whole screen appears to
// slide aside.
const HOME_CARD_RADIUS = radii.screenCornerRadius;
const PEEK_THRESHOLD = 8;
const DIRECTION_LOCK = 10;
// Dynamic Type on the handle labels follows the floating hat pill: scale to
// 1.4x, then truncate with an ellipsis.
// BUG-UG-NATIVE-HOME-HANDLE-PILL-LABELS-MISSING-LARGEST-LIGHT-20261103:
// iOS's fit-to-width pass (adjustsFontSizeToFit) left both labels blank at
// the largest size, so a label that does not fit is now cut with an ellipsis,
// never shrunk.
const handleLabelText: Pick<TextProps, 'ellipsizeMode' | 'maxFontSizeMultiplier' | 'numberOfLines'> = { ellipsizeMode: 'tail', maxFontSizeMultiplier: 1.4, numberOfLines: 1 };
const MemoFunctionDeck = memo(FunctionDeck);
// Which drawer a sheet offset reveals: past the peek threshold, or none.
// Home's one drawer is All features on
// the left. Its right edge opens Compass (QuickActionsDrawer), as on every
// other screen, and the Work page that sat there is retired.
const drawerAt = (offset: number): OpenDrawer => offset > PEEK_THRESHOLD ? 'features' : null;

export function HomeCarousel({ children }: PropsWithChildren) {
  const { t } = useNativeUi();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  // `snapTo` is reached from the pan responder, and that responder is memoised
  // on the geometry alone — so a `snapTo` that read `reduceMotion` from the
  // closure would answer with whatever the setting was on the first render and
  // keep animating after a worker turned Reduce Motion on mid-session. The ref
  // is the live value at gesture time; the state above still drives renders.
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const window = useWindowDimensions();
  const { fontScale } = window;
  const { width, height } = useReadingFrame() ?? window;
  // The handles sit outside Screen's FontScaleRelayout, so their labels take
  // the same key and are measured again at a text-size change, never drawn
  // inside a frame measured at the old size (#6928).
  const handleLabelKey = fontScaleLayoutKey(fontScale);
  const {
    authorizedRoles,
    chapterRoles,
    coordinatorNotices,
    organizationRoles,
    mode,
    previewHat,
    duesContext,
  } = useApp();
  // While a fold or hinge divides Home (record 15492) the drawer fills the
  // first half and Home slides over to the other, so neither crosses it.
  const halves = useContext(TabHalves);
  const deckWidth = halves ? insets.left + halves.leading : width * DRAWER_WIDTH_RATIO;
  const drawerWidth = deckWidth + (halves?.gap ?? 0);
  const homePeekWidth = width - drawerWidth;
  // The labelled handle may take the row inside the feed's inset less one
  // 48pt control column and a gap at its right end, so it never reaches the
  // right edge where a swipe opens Compass (#4750: the last
  // 28pt on iPhone, 64pt on Android, both inside that column and the inset).
  // Half the row cut Spanish's "Todas las funciones" at the default size
  // (record 14689, area 2); the pill still sizes to its label, so English is
  // unchanged. A label that still does not fit truncates; its full name
  // stays in the accessibility label.
  const handleBudget = Math.floor((halves ? deckWidth : width) - spacing.lg * 2 - minimumTouchTarget - spacing.sm);
  // The one content start line, the same on the drawer as on every other
  // surface (REQ-UG-MOBILE-TOP-CHROME-PROGRESSIVE-BLUR-FLOATING-PILL-20261010).
  // No drawer draws a band at its top: scrolled rows pass behind the clock
  // (#9607).
  // Under the store demo's labelled Exit demo the drawer starts below its
  // 48pt tap band, as Home's feed does, so its first row (All features'
  // Close and return to home) never sits where a tap ends the demo (#11061;
  // #11072).
  const exitBand = useTabRootExitBand();
  const topPad = exitBand ? pinnedRowContentInset(insets.top, spacing.xs, 0) : contentStartInset(insets.top);
  // Home publishes a dedicated feed row so neither handle covers a card.
  const handleRowTop = useHomeHandleRowTop();
  // Loading and welcome-back Home publish no row, so their handles stay
  // centred. A measured row rides with the feed like the hat pill. The clip
  // follows the visible navigation without hiding handles solely on scroll.
  const homeAwayFromTop = useHomeAwayFromTop();
  const screenReader = useScreenReader();
  const sideTabs = useSideTabs();
  const handleClipInset = homeHandleClipInset(
    insets.bottom,
    Platform.OS,
    useDockSuppressed(),
    // Beside the page, Android's tabs cover none of its bottom edge.
    sideTabs ? 0 : homeAwayFromTop && !screenReader ? spacing.xl + minimumTouchTarget : undefined,
  );
  // UX-UNIONGROUND-NATIVE-HOME-BOTTOM-BAND-CUT-PILLS-AND-TOP-EDGE-20261122:
  // the clip above the tab band cut the pills in half while their row crossed
  // it. A handle is now drawn only while it is whole inside the clip, and a
  // hidden one takes no tap.
  // The clip and the pills are mounted again only when the window or the text
  // size changes (#9630): a new mount reports every size, so a
  // pill whose frame did not move is still measured. Each mount has its own
  // number, and a report from an older mount is dropped (#9630 split, Sol
  // answer 4). A drawer only moves the clip's bottom edge: the clip reports
  // its new size itself, the pills keep theirs, and the trigger stays the
  // same native view, focus included (Sol answer 5).
  const handleMountKey = `${width}x${height}@${fontScale}`;
  const handleMount = useRef({ key: handleMountKey, id: 0 });
  if (handleMount.current.key !== handleMountKey) handleMount.current = { key: handleMountKey, id: handleMount.current.id + 1 };
  const handleMountId = handleMount.current.id;
  // The clip runs from Home's top to its inset, so the height it reported
  // plus the inset it reported at is Home's own height. A drawer that changes
  // the inset gives the clip's new height at once, never a stale one
  // (#9630), and the clip's next report confirms it.
  const [clipMeasure, setClipMeasure] = useState({ mount: -1, height: 0, inset: 0 });
  const handleClipHeight = clipMeasure.mount === handleMountId && clipMeasure.height > 0 ? clipMeasure.height + clipMeasure.inset - handleClipInset : 0;
  // The pill's current height (#9630): a pill that gets
  // shorter, after a text size change, is whole again as soon as it fits.
  const [pillMeasure, setPillMeasure] = useState({ mount: -1, features: 0 });
  const pillHeights = pillMeasure.mount === handleMountId ? pillMeasure : { features: 0 };
  // Each pill has its own threshold, so a short pill is not held hidden by a
  // taller one. A measured row waits for the clip and
  // that pill before the pill is drawn, so it is never shown cut on its first
  // layout. A pill whole at rest has no threshold and is drawn as on Main.
  const pillWholeFrom = (pillHeight: number) => handleRowTop > 0 && (handleClipHeight <= 0 || pillHeight <= 0)
    ? Number.POSITIVE_INFINITY
    : homeHandleWholeFromOffset(handleRowTop, homeHandleReach(minimumTouchTarget, pillHeight), handleClipHeight);
  const featuresWholeFrom = pillWholeFrom(pillHeights.features);
  // iOS can report a negative offset during a pull or bounce at the top.
  // Even a pill that fits at rest can be clipped then. Let the pill follow
  // the row only as far down as it fits; the feed still bounces.
  const restingReach = featuresWholeFrom === null ? homeHandleReach(minimumTouchTarget, pillHeights.features) : 0;
  const lowestHandleOffset = Math.min(0, handleRowTop + restingReach - handleClipHeight);
  // Record 12805 (motion-ios-002): the row travels with the feed both ways, a
  // pull past the top included. It used to stop at the lowest place its pills
  // fit, so on a pull-down the feed slid on under it and the pills sat on the
  // stats card. Past that place the pills now fade instead, over the last
  // HOME_HANDLE_PULL_FADE points, so the clip never draws a cut sliver.
  const handleTravel = useMemo(() => homeScrollOffset.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -1],
    extrapolate: 'extend',
  }), []);
  // Gone by the lowest place the pills fit, and never dimmed at rest or while
  // scrolling up (the fade lies wholly below offset 0).
  const pullFadeEnd = Math.min(lowestHandleOffset + HOME_HANDLE_PULL_FADE, 0);
  const pullFadeStart = Math.min(lowestHandleOffset, pullFadeEnd - 1);
  const handlePullFade = useMemo(() => homeScrollOffset.interpolate({
    inputRange: [pullFadeStart, pullFadeEnd],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  }), [pullFadeStart, pullFadeEnd]);
  // The scroll listener reads the latest values through refs and re-renders
  // only when a pill changes between drawn and hidden, never per frame.
  const handleOffset = useRef(readHomeScrollPosition());
  const handleWholeFromRef = useRef({ features: featuresWholeFrom });
  handleWholeFromRef.current = { features: featuresWholeFrom };
  // A pill acts and is announced only once its fade has ended and it is
  // fully drawn.
  const drawnNow = (offset: number) => ({
    features: homeHandleDrawn(offset, handleWholeFromRef.current.features),
  });
  const handlesDrawn = drawnNow(handleOffset.current);
  const handlesDrawnRef = useRef(handlesDrawn);
  handlesDrawnRef.current = handlesDrawn;
  const [, redrawHandles] = useState(0);
  useEffect(() => {
    const follow = (offset: number) => {
      handleOffset.current = offset;
      const next = drawnNow(offset);
      if (next.features !== handlesDrawnRef.current.features) redrawHandles((count) => count + 1);
    };
    const listener = homeScrollOffset.addListener(({ value }) => follow(value));
    // A scroll between the first read and this listener is not missed
    // (#9630 split, Sol answer 6).
    follow(readHomeScrollPosition());
    return () => homeScrollOffset.removeListener(listener);
  }, []); // follow and drawnNow read only refs.
  // The fade starts where the pill is already whole (#9630),
  // so no partly drawn frame can show a cut sliver, and ends where it acts.
  const pillOpacity = (wholeFrom: number | null) => wholeFrom === null
    ? 1
    : wholeFrom === Number.POSITIVE_INFINITY
      ? 0
      : homeScrollOffset.interpolate({ inputRange: [wholeFrom, wholeFrom + HOME_HANDLE_FADE], outputRange: [0, 1], extrapolate: 'clamp' });
  const featuresOpacity = useMemo(() => pillOpacity(featuresWholeFrom), [featuresWholeFrom]);
  const measurePill = useCallback((height: number) => {
    if (handleMount.current.id !== handleMountId) return;
    setPillMeasure((current) => current.mount === handleMountId && current.features === height ? current : { mount: handleMountId, features: height });
  }, [handleMountId]);
  const measureClip = useCallback((height: number) => {
    if (handleMount.current.id !== handleMountId) return;
    setClipMeasure((current) => current.mount === handleMountId && current.height === height && current.inset === handleClipInset ? current : { mount: handleMountId, height, inset: handleClipInset });
  }, [handleMountId, handleClipInset]);
  const handleRowMeasured = handleRowTop > 0;
  const handleRow = (handleOpacity: Animated.AnimatedInterpolation<number> | number) => handleRowMeasured
    ? { top: handleRowTop, opacity: Animated.multiply(handlePullFade, handleOpacity), transform: [{ translateY: handleTravel }] }
    : styles.drawerOpenHandleCentred;
  // A hidden handle is also hidden from VoiceOver and TalkBack, and its press
  // does nothing (#9630). The drawer stays reachable through the
  // "Home navigation" action while it is hidden.
  const handleState = (drawn: boolean): { pointerEvents: 'box-none' | 'none'; accessibilityElementsHidden?: boolean; importantForAccessibility?: 'no-hide-descendants' } => drawn
    ? { pointerEvents: 'box-none' }
    : { pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' };
  const bottomPad = nativeTabContentInset() + insets.bottom;
  const runsDues = duesContext?.runsDues ?? null;
  // The phone's Search lists tools from the same groups (record #14728).
  const issuesReleased = useWorkplaceIssuesReleased();
  const allGroups = useMemo(() => withoutHeldWorkplaceIssueGroups(mode === 'preview' ? withMyCampaignGroup(featureGroupsForHat(previewHat)) : searchableToolGroups(chapterRoles, organizationRoles, coordinatorNotices, runsDues), issuesReleased), [mode, previewHat, chapterRoles, organizationRoles, coordinatorNotices, runsDues, issuesReleased]);
  // REQ-UG-PROGRESSIVE-DISCLOSURE-AND-FEATURE-DRIP-20261001: while a live
  // worker onboards, All tools holds only the core destinations; the
  // footer control below the groups is the visible way to everything.
  const onboarding = useOnboardingGuide();
  const guide = onboarding.guide;
  const guideShowAll = onboarding.showAll;
  const setGuideShowAll = onboarding.setShowAll;
  const groups = useMemo(() => guidedDestinationGroups(allGroups, guide, guideShowAll), [allGroups, guide, guideShowAll]);
  const guideFooter = guide.progressiveDisclosureActive ? (
    <GuidedListToggle
      guide={guide}
      showAll={guideShowAll}
      hiddenCount={hiddenDestinationCount(allGroups.flatMap((group) => group.items), guide)}
      onToggle={setGuideShowAll}
    />
  ) : null;
  const translateX = useRef(new Animated.Value(0)).current;
  const translateValue = useRef(0);
  const gestureStart = useRef(0);
  const dragging = useRef(false);
  const { clearRecovery, recoverAfter } = useDrawerRecoveryTimer();
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const snapDestination = useRef(0);
  // The destination of a snap that a pan grant stopped, kept until that pan
  // either moves the sheet or is refused (#11264).
  const interruptedSnap = useRef<number | null>(null);
  const moved = useRef(false);
  const returnHomeForBack = useRef<() => void>(() => {});
  const [renderOffset, setRenderOffset] = useState(0);
  const [isMoving, setIsMoving] = useState(false);
  const [settledDrawer, setSettledDrawer] = useState<OpenDrawer>(null);
  const frame = drawerFrame(renderOffset, drawerWidth, HOME_CARD_RADIUS);
  const visibleDrawer = frame.side;
  const activeDrawer = interactiveDrawer(visibleDrawer, settledDrawer, isMoving);

  useLayoutEffect(() => {
    syncHomeDrawerReveal(frame.reveal);
    setDockSuppressed(visibleDrawer != null || isMoving);
  }, [frame.reveal, visibleDrawer, isMoving]);

  useEffect(() => {
    const listener = translateX.addListener(({ value }) => {
      translateValue.current = value;
      // No Animated view consumes translateX directly. Translation, underlay,
      // opacity, clip and SVG all paint this same immutable render sample.
      setRenderOffset(value);
    });
    return () => translateX.removeListener(listener);
  }, [drawerWidth, translateX]);

  const markSettled = useCallback((next: OpenDrawer) => {
    setSettledDrawer(next);
    setIsMoving(false);
    // The drawer is the top layer once settled, so the dock stands down.
    setDockSuppressed(next != null);
  }, []);

  const stopSnap = useCallback(() => {
    clearRecovery();
    const previous = animation.current;
    // stop() can deliver a completion immediately or after the next drag starts.
    animation.current = null;
    previous?.stop();
  }, [clearRecovery]);

  // The spring stores points. After a fold, keep the same endpoint,
  // not the translation that was correct for the old pane.
  const previousWidth = useRef(drawerWidth);
  useLayoutEffect(() => {
    const old = previousWidth.current;
    previousWidth.current = drawerWidth;
    if (old === drawerWidth) return;
    const open = dragging.current ? translateValue.current > old / 2
      : animation.current ? snapDestination.current > 0 : settledDrawer !== null;
    dragging.current = false;
    stopSnap();
    const next = open ? drawerWidth : 0;
    translateValue.current = next;
    translateX.setValue(next);
    setRenderOffset(next);
    markSettled(drawerAt(next));
  }, [drawerWidth, settledDrawer, stopSnap, translateX, markSettled]);

  useEffect(() => () => {
    dragging.current = false;
    stopSnap();
    setDockSuppressed(false);
    syncHomeDrawerReveal(0);
  }, [stopSnap]);

  useFocusEffect(useCallback(() => {
    const back = Platform.OS === 'android' ? BackHandler.addEventListener('hardwareBackPress', () => {
      // An opening drawer owns Back even before the first animation frame.
      if (!animation.current && !dragging.current && translateValue.current === 0) return false;
      if (!animation.current || snapDestination.current !== 0) returnHomeForBack.current();
      return true;
    }) : null;
    return () => {
      back?.remove();
      // Drawer destinations may push a sibling tab directly. Reset the retained
      // Home scene on blur so the destination receives native tabs and returning
      // to Home never reveals a stale underlay.
      dragging.current = false;
      stopSnap();
      translateX.setValue(0);
      translateValue.current = 0;
      setRenderOffset(0);
      setIsMoving(false);
      setSettledDrawer(null);
      setDockSuppressed(false);
      syncHomeDrawerReveal(0);
    };
  }, [stopSnap, translateX]));

  const snapTo = useCallback((target: number) => {
    const destination = Math.max(0, Math.min(drawerWidth, target));
    const drawer = drawerAt(destination);
    dragging.current = false;
    stopSnap();
    snapDestination.current = destination;
    setIsMoving(true);
    // Reduce Motion is the same instant swap every other motion primitive in
    // the app takes: the layer still changes, it simply does not travel.
    if (reduceMotionRef.current) {
      translateX.setValue(destination);
      markSettled(drawer);
      return;
    }
    // Record 12805: one spring opens and closes the drawer (DRAWER_SPRING).
    const snap = Animated.spring(translateX, {
      toValue: destination,
      ...DRAWER_SPRING,
      // This value supplies a clock to one React render path, including SVG.
      useNativeDriver: false,
    });
    animation.current = snap;
    function finishSnap(finished: boolean) {
      if (animation.current !== snap) return;
      animation.current = null;
      clearRecovery();
      // If nothing replaced this snap, land at its endpoint and restore input.
      if (!finished) translateX.setValue(destination);
      markSettled(drawer);
    }
    recoverAfter(DRAWER_SPRING_DEADLINE_MS, () => finishSnap(false));
    // Record 12805 (motion-ios-011): the press's own work (the moving state,
    // the tab bar standing down, the chips leaving) draws first; the spring
    // starts on the next frame, so none of its travel is spent behind that
    // frame and the drawer never lands in one step. A snap replaced before
    // then never starts.
    requestAnimationFrame(() => {
      if (animation.current !== snap) return;
      snap.start(({ finished }) => finishSnap(finished));
    });
  }, [drawerWidth, translateX, markSettled, stopSnap, clearRecovery, recoverAfter]);

  // BUG-UNIONGROUND-NATIVE-IOS-VERTICAL-SCROLL-FREEZE-20261201 (#11264): React
  // Native runs this pan's grant before it asks the current responder to step
  // aside. A feed that has already scrolled refuses, and the pan then gets only
  // a reject: no move, release or terminate. The reject undoes the grant at
  // once, and a snap the grant stopped still lands where it was going.
  const rejectDrag = useCallback(() => {
    if (!dragging.current) return;
    dragging.current = false;
    clearRecovery();
    const resting = translateValue.current;
    const destination = interruptedSnap.current
      ?? (resting > drawerWidth * 0.5 ? drawerWidth : 0);
    interruptedSnap.current = null;
    if (resting !== destination) {
      snapTo(destination);
      return;
    }
    stopSnap();
    markSettled(drawerAt(destination));
  }, [drawerWidth, clearRecovery, markSettled, snapTo, stopSnap]);

  const cancelDrag = useCallback(() => {
    if (!dragging.current) return;
    snapTo(translateValue.current > drawerWidth * 0.5 ? drawerWidth : 0);
  }, [drawerWidth, snapTo]);

  const returnHome = useCallback(() => {
    snapTo(0);
    void haptics.select();
  }, [snapTo]);
  returnHomeForBack.current = returnHome;

  // An open Android foldable keeps its tabs beside an open drawer; Home there
  // closes the drawer, as the strip of Home beside it does.
  const homeRequests = useHomeScrollToTopRequests();
  const seenHomeRequests = useRef(homeRequests);
  useEffect(() => {
    if (homeRequests === seenHomeRequests.current) return;
    seenHomeRequests.current = homeRequests;
    if (settledDrawer !== null) returnHomeForBack.current();
  }, [homeRequests, settledDrawer]);

  // An open drawer is a level of Home, not a screen, so the stack has nothing
  // to pop: without this the Android Back press sent the whole app to the
  // background instead of closing the drawer (emulator acceptance, Nov 9,
  // 2026). Registered only while Home is focused and a drawer is open, so Back
  // on any other screen, or on Home at rest, keeps its normal meaning.
  useFocusEffect(useCallback(() => {
    if (activeDrawer == null) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      returnHome();
      return true;
    });
    return () => subscription.remove();
  }, [activeDrawer, returnHome]));

  const openFeatures = useCallback(() => {
    snapTo(drawerWidth);
    void haptics.select();
  }, [drawerWidth, snapTo]);

  // A press acts only while its pill is fully drawn (#9630), read
  // at the press from the live offset and the current threshold.
  const openFeaturesHandle = useCallback(() => { if (homeHandleDrawn(handleOffset.current, handleWholeFromRef.current.features)) openFeatures(); }, [openFeatures]);

  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    // Any decisively horizontal drag toward the right on the Home card arms
    // All features. The old edge-only strips sat exactly inside the band
    // Android gesture navigation reserves for system back, so on a Pixel the
    // OS consumed the swipe before the app ever saw it; the direction lock
    // alone keeps the vertical feed and taps unclaimed. A drag toward the left
    // is refused while the sheet is at rest, so it reaches the app-wide
    // Compass drawer above (QuickActionsDrawer);
    // with All features open it closes the drawer.
    onMoveShouldSetPanResponder: (_event, gesture) => {
      if (Math.abs(gesture.dx) <= DIRECTION_LOCK) return false;
      if (Math.abs(gesture.dx) <= Math.abs(gesture.dy) * 1.15) return false;
      return gesture.dx > 0 || translateValue.current > 0;
    },
    onPanResponderTerminationRequest: () => false,
    // The grant may still be refused (#11264), so it changes nothing a member
    // can see: the feed's input, VoiceOver and the tab bar stand down only once
    // the drag moves the sheet.
    onPanResponderGrant: () => {
      interruptedSnap.current = animation.current ? snapDestination.current : null;
      stopSnap();
      dragging.current = true;
      moved.current = false;
      recoverAfter(DRAWER_DRAG_IDLE_MS, cancelDrag);
      gestureStart.current = translateValue.current;
    },
    onPanResponderReject: rejectDrag,
    onPanResponderMove: (_, gesture) => {
      if (!dragging.current) return;
      recoverAfter(DRAWER_DRAG_IDLE_MS, cancelDrag);
      if (!moved.current) {
        moved.current = true;
        interruptedSnap.current = null;
        setIsMoving(true);
        Keyboard.dismiss();
      }
      translateX.setValue(Math.max(0, Math.min(drawerWidth, gestureStart.current + gesture.dx)));
    },
    onPanResponderRelease: (_, gesture) => {
      if (!dragging.current) return;
      const current = translateValue.current;
      const projected = current + gesture.vx * 220;
      const destination = projected > drawerWidth * 0.35 || current > drawerWidth * 0.5 ? drawerWidth : 0;
      snapTo(destination);
      if (Math.sign(destination) !== Math.sign(gestureStart.current)) void haptics.select();
    },
    onPanResponderTerminate: cancelDrag,
  }), [drawerWidth, translateX, snapTo, stopSnap, recoverAfter, cancelDrag, rejectDrag]);

  // Only the revealed side rounds; the other edge stays flush with the screen.
  const edgeRadiusStyle: ViewStyle = {
    borderCurve: 'continuous',
    borderTopLeftRadius: frame.radius,
    borderBottomLeftRadius: frame.radius,
  };

  return (
    <View style={[styles.homeBox, { backgroundColor: theme.muted }]}>
      {settledDrawer == null ? (
        <View
          accessible
          accessibilityRole="summary"
          accessibilityLabel={t("Home navigation")}
          accessibilityActions={[
            { name: 'openFeatures', label: t("Open All tools") },
          ]}
          importantForAccessibility="yes"
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'openFeatures') openFeatures();
          }}
          pointerEvents="none"
          style={styles.homeDrawerActions}
        />
      ) : null}
      <View
        accessibilityElementsHidden={activeDrawer !== 'features'}
        importantForAccessibility={activeDrawer === 'features' ? 'auto' : 'no-hide-descendants'}
        pointerEvents={activeDrawer === 'features' ? 'auto' : 'none'}
        style={[styles.drawer, styles.drawerLeft, {
          width: deckWidth,
          zIndex: visibleDrawer === 'features' ? 1 : 0,
          // Only the revealed drawer paints. The other one used to sit beneath
          // the sheet at zIndex 0 and showed through the facing corners as a
          // white block of its own cards, with its row text bleeding past the
          // bottom curve — the third-page residue the owner correction bans.
          opacity: visibleDrawer === 'features' ? 1 : 0,
        }]}
      >
        <MemoFunctionDeck
          width={deckWidth}
          height={height}
          topPad={topPad}
          bottomPad={bottomPad}
          groups={groups}
          footer={guideFooter}
          onHome={returnHome}
          shortcutScope={quickActionsScope(mode, previewHat, authorizedRoles)}
        />
      </View>

      {/* The sheet's outer view casts the panel shadow and must not clip, or
          iOS drops the shadow; the inner view clips the feed to the same
          corners. */}
      <View
        {...(settledDrawer ? {} : pan.panHandlers)}
        onTouchCancel={cancelDrag}
        accessibilityElementsHidden={visibleDrawer != null || isMoving}
        importantForAccessibility={visibleDrawer != null || isMoving ? 'no-hide-descendants' : 'auto'}
        pointerEvents={settledDrawer ? 'none' : 'auto'}
        style={[
          styles.homeCard,
          revealedShadow(elevation.level3, frame.reveal, 'left'),
          {
            backgroundColor: theme.background,
            transform: [{ translateX: frame.x }],
          },
          edgeRadiusStyle,
        ]}
      >
        {/* The strip of
            Home left showing beside an open drawer stays at full contrast,
            with no veil over it. */}
        <View style={[styles.homeCardClip, edgeRadiusStyle]}>
          <View style={styles.fill} pointerEvents={visibleDrawer != null || isMoving ? 'none' : 'auto'}>{children}</View>
        </View>
      </View>

        <View
          {...pan.panHandlers}
          onTouchCancel={cancelDrag}
          pointerEvents={settledDrawer ? 'auto' : 'none'}
          accessibilityElementsHidden={activeDrawer == null}
          importantForAccessibility={activeDrawer == null ? 'no-hide-descendants' : 'auto'}
          style={[styles.homePeek, { right: 0, width: homePeekWidth }]}
        >
          {activeDrawer != null ? <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Close drawer and return to Home")}
            onPress={returnHome}
            style={styles.homePeekTarget}
          /> : null}
        </View>
      {(
        // Record 12805 (motion-ios-012): the handles ride with the Home card
        // (the same frame.x), so they slide away under the opening drawer and
        // come back with Home instead of sitting over the drawer list and
        // popping out or back in after the slide. With a drawer open they stay
        // drawn on the strip of Home beside it, out of touch and of the
        // accessibility tree (the strip's own control returns to Home).
        // Keyed by the mount: a window or text size change mounts the clip and
        // the pill again, and each reports its size. React Native calls
        // onLayout only on mount or when a frame moves.
        <View key={handleMountId} testID="home-drawer-handle-clip" pointerEvents={settledDrawer ? 'none' : 'box-none'} accessibilityElementsHidden={settledDrawer != null} importantForAccessibility={settledDrawer != null ? 'no-hide-descendants' : 'auto'} onLayout={(event) => measureClip(event.nativeEvent.layout.height)} style={[styles.drawerHandleClip, { bottom: handleClipInset, transform: [{ translateX: frame.x }] }]}>
          {/* Preserve the handles' full-height coordinate plane (including the
              loading-state centre). Only this transparent sibling is clipped;
              the sheet and feed remain full-edge. */}
          <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { bottom: -handleClipInset }]}>
          <Animated.View
            {...handleState(handlesDrawn.features)}
            style={[styles.drawerOpenHandleColumn, styles.drawerOpenHandleLeft, handleRow(featuresOpacity)]}
          >
            {/* UX-UG-NATIVE-HOME-DRAWERS-UNLABELED-CHEVRONS-20261018:
                each handle names its drawer in visible text, not only for a
                screen reader. The onboarding audit (F9) read the bare
                left-pointing chevron on the root screen as navigation, not as
                "everything else in the app". The pill is the secondary-button
                recipe from ./ui (secondary fill, audited 4.5:1 label, the
                level-1 hairline edge) at the 48pt minimum. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("Open All tools")}
              onLayout={(event) => measurePill(event.nativeEvent.layout.height)}
              onPress={openFeaturesHandle}
              style={[styles.drawerOpenHandle, { maxWidth: handleBudget, backgroundColor: theme.secondary, borderColor: theme.border }]}
            >
              <Ionicons name="chevron-back" size={18} color={theme.secondaryForeground} accessibilityElementsHidden />
              <Text key={handleLabelKey} {...handleLabelText} style={[styles.drawerOpenHandleLabel, { color: theme.secondaryForeground }]}>{t("All tools")}</Text>
            </Pressable>
          </Animated.View>
          </View>
        </View>
      )}
    </View>
  );
}

// How far a pull past Home's top takes to fade the drawer pills out.
const HOME_HANDLE_PULL_FADE = 24;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // Home's own box clips the drawer handles that ride their row below it.
  homeBox: { flex: 1, overflow: 'hidden' },
  // Sibling VoiceOver host for drawer actions; keep it tiny so it cannot group
  // or overlay the Home feed.
  homeDrawerActions: { position: 'absolute', width: 1, height: 1 },
  drawer: { position: 'absolute', top: 0, bottom: 0, zIndex: 0 },
  drawerLeft: { left: 0 },
  // One transformed sheet: the outer view shadows, the inner view clips. No
  // edge is outlined; a hairline down the facing edge read as the frame of a
  // second phone screen inside the display (#6811).
  homeCard: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 2 },
  homeCardClip: { flex: 1, overflow: 'hidden' },
  homePeek: { position: 'absolute', top: 0, bottom: 0, zIndex: 4 },
  homePeekTarget: { flex: 1, minHeight: minimumTouchTarget },
  // Its own row, placed at the measured bottom of Home's stat band, not a
  // full-height column centred wherever the feed happens to put that band.
  // Each column is as wide as its labelled pill; the row keeps the 48pt
  // minimum height, and the pills sit on the feed's own horizontal inset so
  // they line up with the stat band above instead of touching the screen edge.
  drawerHandleClip: {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
    overflow: 'hidden', zIndex: 3,
    elevation: (elevation.level3.elevation ?? 0) + 1,
  },
  drawerOpenHandleColumn: {
    position: 'absolute',
    height: minimumTouchTarget,
    zIndex: 3,
    // Android orders siblings by elevation before zIndex, so while the sheet
    // moves with its level-3 elevation the handles sit one step above it
    // instead of under the opaque sheet. The column
    // has no fill, so it casts no shadow of its own.
    elevation: (elevation.level3.elevation ?? 0) + 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  drawerOpenHandleCentred: { top: '50%', marginTop: -minimumTouchTarget / 2 },
  drawerOpenHandleLeft: { left: spacing.lg },
  drawerOpenHandle: {
    minHeight: minimumTouchTarget,
    minWidth: minimumTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  drawerOpenHandleLabel: { fontSize: 15, lineHeight: 20, ...typeface.controlStrong, flexShrink: 1 },
});
