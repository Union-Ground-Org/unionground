import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { PageNotice } from './pageNotice';
import { Ionicons } from '@expo/vector-icons';
import { Children, cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ComponentProps, type ComponentRef, type PropsWithChildren, type ReactElement, type ReactNode, type Ref, type RefObject } from 'react';
import { ActivityIndicator, Animated, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View, type AccessibilityValue, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Text, TextInput } from './Text';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScrollViewMarker } from 'react-native-screens/experimental';

import { useAccessibilityAnnouncementQueue } from '../lib/announce';
import { useOutcomeAnnouncement } from '../lib/outcomeAnnouncement';
import { contentStartInset, homeScrollOffset, nativeHeaderContentInset, resetHomeScrollOffset, screenBottomInset, syncHomeAwayFromTop, syncHomeScrollBounds, useHomeScrollToTopRequests } from '../lib/chrome';
import { pinnedRowContentInset } from '../lib/chromeGeometry';
import { sideBarTopOffset, useReadingFrame, useWindowEdges, useWindowMetrics } from '../lib/readingRegions';
import { WIDE_READABLE_MAX_WIDTH } from '../lib/readingSpace';
import { useReduceMotion } from '../lib/reduceMotion';
import { useScreenReaderKnownOff } from '../lib/screenReader';
import { useTabRootExitBand } from '../lib/tabRootExitBand';
import { adjacentToolWidth, ToolLane, usePageHalves, usePageWidth } from '../lib/sideTabTools';
import { useTabRootScrollReporter } from '../lib/tabRootScroll';
import { NativeLanguageContext } from '../lib/nativeLanguageContext';
import { RefreshButtonPreferenceContext } from '../lib/refreshButtonPreference';
import { FontScaleRelayout } from './FontScaleRelayout';
import { KeyboardDockHost } from './KeyboardActionDock';
import { ScreenKeyboardReveal, useRevealAboveKeyboard } from './ScreenKeyboardReveal';
import { useWordFit } from './useWordFit';
import { avatarTextScale } from '../lib/avatarText';
import { TextScaleContext, useTextScale } from '../lib/textScale';
import { actionRowColumns, choiceGridCellWidth, choiceGridColumns } from '../lib/choiceGrid';
import { keepDayHalves, platformTextWrap } from '../lib/lineBreaks';
import { usePinnedHeaderChrome, useScreenNameAlreadySpoken } from './PinnedHeader';
import { PinnedHeaderTitle } from './PinnedHeaderTitle';
import { RevealContext } from './keyboardRevealContext';
import { PressableScale, usePressSpring } from './PressableScale';
import { useOutcomeInView } from './useOutcomeInView';
import type { FocusRingSurface } from '../theme/focusRing';
import { HighlightList, HighlightRow } from './RowHighlight';
import { LoadingSkeleton } from './LoadingSkeleton';
import { elevation } from '../theme/elevation';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { SIGNED_OUT_CARD_RADIUS, SIGNED_OUT_CONTROL_RADIUS, useSignedOutGutter, useSignedOutLayout } from '../theme/signedOutLayout';
import { button as buttonSystem, resolveButtonSystem, SystemBButtonsContext, type ButtonRole } from '../theme/buttonSystem';
import { useTheme } from '../theme/ThemeProvider';
import { keyboardDismissModeFor } from './keyboardDismissGesture';

import { typeface } from '../theme/typeface';
import { NumberFlow } from './NumberFlow';
import { arrivalLength, columnProgress, growStyle } from '../lib/chartArrival';
import { useChartArrival } from '../lib/useChartArrival';
/* No screen draws a band at its top or bottom edge, on iPhone or Android
   (UX-UNIONGROUND-NATIVE-HOME-BOTTOM-BAND-CUT-PILLS-AND-TOP-EDGE-20261122). The
   top ramp is gone, and UIKit's scroll-edge effects are turned off on every edge
   of a tab root: content stays sharp to the bottom edge and the tab bar sits
   directly on it, and content passes sharp under the clock
   (UX-UNIONGROUND-AUDIT-APPS-TOP-EDGE-BAND-20261207, #12845: left at `automatic`,
   the top edge smeared a scrolled button into a blurred band behind the clock on
   Home, Pulse, Messages and Work). Pushed screens get the same four in every
   stack's screenOptions. */

const TAB_BAR_EDGE_EFFECTS: ComponentProps<typeof ScrollViewMarker>['scrollEdgeEffects'] = { top: 'hidden', bottom: 'hidden', left: 'hidden', right: 'hidden' };

export function Screen({ children, refreshing, onRefresh, bottomInset, tabRoot = false, bottomClearance = 0, scrollRef, scrollsTopChrome = false, onScrollProgress, onScrollOffset, onContentHeight, nativeHeaderHeight, scrollEnabled = true, layout = 'page', fillHeight = false, wideLayout = 'readable' }: PropsWithChildren<{
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Tab roots pass the page gap retained above the platform tab bar. */
  bottomInset?: number;
  /** A native tab root (Home, Messages, Pulse, Work), never a pushed screen. */
  tabRoot?: boolean;
  /** Keep a form's scroll viewport above overlaid navigation, not just its footer. */
  bottomClearance?: number;
  /**
   * Opt-in handle on the page's own scroll view, for in-page jump targets
   * (b01-22 "In this document"). Screen still owns the surface and both
   * insets; a caller may only scroll it, never restyle it.
   */
  scrollRef?: RefObject<ScrollView | null>;
  /** Home lets all app-owned top chrome travel with its finite feed. */
  scrollsTopChrome?: boolean;
  /**
   * Reading screens (REQ-UG-CONTEXTUAL-PULSE-PRODUCT-TRIGGERS-20261001)
   * learn how far down the worker has scrolled, 0..100.
   */
  onScrollProgress?: (percent: number) => void;
  /**
   * A screen that keeps the reader in place while it adds rows above them
   * (earlier history, prependAnchor) learns the scroll position and the
   * content height.
   */
  onScrollOffset?: (y: number) => void;
  onContentHeight?: (height: number) => void;
  /**
   * A route that keeps its native stack header passes the header's measured
   * height (HeaderHeightContext), so the first line clears the native back
   * control that the transparent header draws over the scene.
   */
  nativeHeaderHeight?: number;
  /** A drawing surface (the form signature pad) stops the page scrolling while a finger is down. */
  scrollEnabled?: boolean;
  /** Modals and side panels supply their own chrome. */
  layout?: 'page' | 'sheet' | 'panel';
  /**
   * The content is at least as tall as the screen, so a child with flexGrow
   * (a spacer) can push what follows it to the bottom of a short page, such as
   * a conversation's reply field (#12802).
   */
  fillHeight?: boolean;
  /** Wide screens centre single-column pages in a readable column unless the page lays out multi-column grids. */
  wideLayout?: 'readable' | 'full';
}>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const pageChrome = usePinnedHeaderChrome();
  // Signed-out screens keep their text and controls in the one centred
  // column, at least 20 from each side.
  const signedOutGutter = useSignedOutGutter();
  const signedOutPadding = signedOutGutter !== null && layout === 'page' ? { paddingHorizontal: signedOutGutter } : null;
  const pinned = layout === 'page' ? pageChrome : null;
  const ownedScrollRef = useRef<ScrollView | null>(null);
  const scrollOffsetRef = useRef(0);
  // The keyboard reveal's retry after Android lays out its keyboard spacer.
  const contentSizeListenerRef = useRef<((contentHeight: number) => void) | null>(null);
  const scrollListenerRef = useRef<((offset: number) => void) | null>(null);
  const scrollOffsetListener = useRef(onScrollOffset);
  scrollOffsetListener.current = onScrollOffset;
  const contentHeightListener = useRef(onContentHeight);
  contentHeightListener.current = onContentHeight;
  const scrollToTopRequests = useHomeScrollToTopRequests();
  const seenScrollToTopRequests = useRef(scrollToTopRequests);
  // Messages, Pulse and Work report whether they are scrolled past the DEMO
  // pill, which then condenses to its compact corner form (record 12784,
  // option A; src/lib/tabRootScroll.ts). Only a tab's own page reports: not
  // Home, whose pill travels with its feed, and not a sheet or panel.
  const reportTabRootScroll = useTabRootScrollReporter(tabRoot && !scrollsTopChrome && layout === 'page');
  // One content start line on every surface, whatever chrome floats over it:
  // safe-area top + CONTENT_START_OFFSET. The seven competing formulas this
  // replaced are listed in docs/mobile/top-chrome-progressive-blur-spec-20261010.md
  // section 3. Screen supplies both paddings on every path, so iOS automatic
  // content-inset adjustment is never relied on and can never disagree with the
  // chrome (delta-review finding on a6c0da00d5b).
  // A tab root under the store demo's labelled Exit demo starts below that
  // control's tap band, so no content sits where a tap ends the demo (#11061).
  const exitBand = useTabRootExitBand();
  const startLine = pinned?.contentInset ?? (tabRoot && exitBand ? pinnedRowContentInset(insets.top, spacing.xs, 0) : contentStartInset(insets.top));
  // A full-height peer chat has a flexible spacer before its reply field.
  // Shrink the spacer first on side-bar iPhones. Scrolling the entire spacer
  // above the keyboard instead leaves the privacy notice behind the name.
  // The window's own side insets decide it: a paired Duo pane reads 0 at the
  // edge it does not touch (#14617).
  const windowEdges = useWindowEdges();
  const windowDimensions = useWindowMetrics();
  const readingFrame = useReadingFrame();
  const toolLane = useContext(ToolLane);
  const extra = tabRoot && toolLane ? adjacentToolWidth : 0;
  const availableWidth = (readingFrame?.contentWidth ?? Math.max(0, windowDimensions.width - insets.left - insets.right)) - extra;
  // While a fold or hinge divides a tab page, its column stays in the first
  // half. Home's and Pulse's cards reach across into the other (record 15492).
  const halves = usePageHalves();
  const halfPadding = tabRoot && layout === 'page' && halves ? { paddingRight: spacing.lg + halves.gap + halves.right } : null;
  // Single-column pushed and list screens on an open iPhone Duo or Android foldable centre inside
  // a comfortable 680pt measure instead of stretching cards and rows to 850pt.
  const readablePadding = layout === 'page' && !signedOutPadding && !halfPadding && !fillHeight
    && wideLayout === 'readable' && availableWidth > WIDE_READABLE_MAX_WIDTH
    ? { paddingHorizontal: Math.max(spacing.lg, Math.floor((availableWidth - WIDE_READABLE_MAX_WIDTH) / 2)) }
    : null;
  const fittedChat = fillHeight && Platform.OS === 'ios' && !!pinned
    && !!(insets.left || insets.right || windowEdges.left || windowEdges.right);
  const sideBarTop = Platform.OS === 'ios' && !pinned && layout === 'page' && sideBarTopOffset(insets, windowEdges) > 0 ? spacing.md : 0;
  const topPadding = fittedChat ? 0 : layout === 'sheet' ? insets.top + spacing.lg
    : layout === 'panel' ? 0
    : (nativeHeaderHeight === undefined ? startLine : nativeHeaderContentInset(startLine, nativeHeaderHeight)) + sideBarTop;
  // Tab roots pass the native-tab inset. Every other surface owes the home indicator
  // its clearance, regardless of which chrome host owns it: the old fallback
  // ran only under a pinned header or preview chrome, and it collapsed onto the
  // page's own padding on a device reporting no bottom inset (pass-4).
  const bottomPadding = bottomInset ?? (layout === 'sheet' ? insets.bottom + spacing.lg : screenBottomInset(insets.bottom));
  const [panelTop, setPanelTop] = useState<number | null>(null);
  // The close row above a side panel sets its viewport boundary. Until the
  // viewport is measured, dock the action without lifting the field.
  const revealTop = layout === 'panel' ? panelTop ?? Number.POSITIVE_INFINITY : fittedChat ? startLine : topPadding;
  // #12782: Android draws its pull disc (SwipeRefreshLayout) over the page
  // title. Raised for a load the page starts itself, it sat there as a bare
  // white disc for minutes after the load ended. On Android the disc follows
  // `refreshing` only for a refresh the person pulled; any other load shows
  // the in-page indicator below the title instead. iOS is unchanged.
  const [pulled, setPulled] = useState(false);
  useEffect(() => { if (!refreshing) setPulled(false); }, [refreshing]);
  const pullToRefresh = useCallback(() => { setPulled(true); onRefresh?.(); }, [onRefresh]);
  const pullDiscShown = Boolean(refreshing) && (Platform.OS !== 'android' || pulled);

  const attachScroll = useCallback((node: ScrollView | null) => {
    ownedScrollRef.current = node;
    if (scrollRef) scrollRef.current = node;
  }, [scrollRef]);

  useEffect(() => {
    if (!scrollsTopChrome) return;
    resetHomeScrollOffset();
    return () => { resetHomeScrollOffset(); };
  }, [scrollsTopChrome]);

  useEffect(() => {
    if (!scrollsTopChrome || scrollToTopRequests === seenScrollToTopRequests.current) return;
    seenScrollToTopRequests.current = scrollToTopRequests;
    ownedScrollRef.current?.scrollTo({ y: 0, animated: !reduceMotion });
  }, [reduceMotion, scrollToTopRequests, scrollsTopChrome]);

  const publishScrollState = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
    scrollListenerRef.current?.(event.nativeEvent.contentOffset.y);
    scrollOffsetListener.current?.(event.nativeEvent.contentOffset.y);
    if (scrollsTopChrome) syncHomeAwayFromTop(event.nativeEvent.contentOffset.y);
    reportTabRootScroll(event.nativeEvent.contentOffset.y);
    if (onScrollProgress) {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const scrollable = contentSize.height - layoutMeasurement.height;
      onScrollProgress(scrollable > 0 ? Math.max(0, Math.min(100, Math.round((Math.max(0, contentOffset.y) / scrollable) * 100))) : 0);
    }
  }, [onScrollProgress, reportTabRootScroll, scrollsTopChrome]);

  const handleScroll = useMemo(() => scrollsTopChrome
    ? Animated.event(
        [{ nativeEvent: { contentOffset: { y: homeScrollOffset } } }],
        { useNativeDriver: true, listener: publishScrollState },
      )
    : publishScrollState,
  [publishScrollState, scrollsTopChrome]);

  function handleScreenLayout(event: LayoutChangeEvent) {
    if (scrollsTopChrome) syncHomeScrollBounds({ viewportHeight: event.nativeEvent.layout.height });
    if (layout === 'panel') {
      ownedScrollRef.current?.getNativeScrollRef()?.measureInWindow((_x, y) => setPanelTop(y));
    }
  }

  const scrollSurface = (
    <Animated.ScrollView
        ref={attachScroll}
        scrollEnabled={scrollEnabled}
        style={{ marginBottom: bottomClearance }}
        contentContainerStyle={[styles.screen, layout === 'sheet' && styles.modalSheet, fillHeight && styles.screenFill, readablePadding, signedOutPadding, halfPadding, { paddingTop: topPadding, paddingBottom: bottomPadding }]}
        automaticallyAdjustContentInsets={false}
        automaticallyAdjustKeyboardInsets={!fittedChat}
        contentInsetAdjustmentBehavior="never"
        keyboardDismissMode={keyboardDismissModeFor(Platform.OS)}
        keyboardShouldPersistTaps="handled"
        onScroll={handleScroll}
        onLayout={layout === 'panel' || scrollsTopChrome ? handleScreenLayout : undefined}
        onContentSizeChange={(_width, height) => {
          if (scrollsTopChrome) syncHomeScrollBounds({ contentHeight: height });
          contentSizeListenerRef.current?.(height);
          contentHeightListener.current?.(height);
        }}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator
        refreshControl={onRefresh ? <RefreshControl refreshing={pullDiscShown} onRefresh={pullToRefresh} tintColor={theme.primary} colors={[theme.primary]} /> : undefined}
      >
        {/* A pushed screen's title is part of the page and scrolls away with
            it; no band is drawn behind it (#9607 unit 2). */}
        <PinnedHeaderTitle chrome={pinned} />
        {onRefresh ? <ScreenRefresh onRefresh={onRefresh} refreshing={refreshing} /> : null}
        {refreshing && !(onRefresh && pullDiscShown) ? <ScreenRefreshing color={theme.primary} /> : null}
        {/* BUG-UG-NATIVE-HOME-ACCESSIBILITY-TEXT-CLIPPED-20261103: a
            text size change while the app is open remounts the page, so no
            text keeps the frame it measured at the old size. */}
        <FontScaleRelayout>
          {/* BUG-UG-NATIVE-QUICK-NOTE-HIDDEN-BY-KEYBOARD-20261103: a
              focused field can ask the page to lift it and its button above
              the keyboard. */}
          <ScreenKeyboardReveal page={layout === 'page'} scrollRef={ownedScrollRef} scrollOffsetRef={scrollOffsetRef} contentSizeListenerRef={contentSizeListenerRef} scrollListenerRef={scrollListenerRef} minTop={revealTop} animated={!reduceMotion} bottomReserve={bottomPadding}>
            {layout === 'page' ? <PageNotice>{children}</PageNotice> : children}
          </ScreenKeyboardReveal>
        </FontScaleRelayout>
    </Animated.ScrollView>
  );

  const scene = (
    <SafeAreaView style={[styles.safe, { backgroundColor: layout === 'sheet' ? theme.card : theme.background },
      extra ? (toolLane === 'left' ? { marginLeft: extra } : { marginRight: extra }) : null]}
      edges={['left', 'right']} testID={tabRoot ? 'native-tab-content' : undefined}>
      {/* NativeTabs cannot infer Home's scroll surface through the over/under
          drawer hierarchy. Register the direct ScrollView explicitly so the
          real iOS 26 tab bar owns its on-scroll minimization. Every tab root
          route (never a pushed screen) turns UIKit's bottom scroll-edge effect
          off, so no frosted band sits above the tab bar (#9607). */}
      {(scrollsTopChrome || tabRoot) && Platform.OS === 'ios' ? (
        <ScrollViewMarker style={styles.safe} scrollEdgeEffects={TAB_BAR_EDGE_EFFECTS}>{scrollSurface}</ScrollViewMarker>
      ) : fillHeight && Platform.OS === 'ios' ? (
        <KeyboardAvoidingView behavior="padding" enabled={fittedChat}
          style={[styles.safe, fittedChat && { paddingTop: startLine }]}>
          {scrollSurface}
        </KeyboardAvoidingView>
      ) : scrollSurface}
    </SafeAreaView>
  );

  // #11096: a field's actions that cannot clear the keyboard dock on its top
  // edge, drawn over the page.
  return <KeyboardDockHost minTop={revealTop}>{scene}</KeyboardDockHost>;
}

// The in-page wait indicator, labelled in the member's language.
function ScreenRefreshing({ color }: { color: string }) {
  const label = nativeUiText(useContext(NativeLanguageContext))('Refreshing');
  return <ActivityIndicator color={color} accessibilityLabel={label} />;
}

function ScreenRefresh({ onRefresh, refreshing }: { onRefresh: () => void; refreshing?: boolean }) {
  const label = nativeUiText(useContext(NativeLanguageContext))('Refresh');
  const showButton = useContext(RefreshButtonPreferenceContext)?.showButton ?? false;

  const screenReaderKnownOff = useScreenReaderKnownOff();
  if (!showButton && screenReaderKnownOff) return null;

  // Give the screen-reader action its own row so its focus frame cannot
  // overlap the page's first control, even when the button is hidden.
  return <View
    accessible
    importantForAccessibility="yes"
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityState={{ disabled: refreshing, busy: refreshing }}
    accessibilityActions={refreshing ? undefined : [
      { name: 'refresh', label },
      ...(Platform.OS === 'android' ? [{ name: 'activate' }] : []),
    ]}
    onAccessibilityTap={refreshing ? undefined : onRefresh}
    onAccessibilityAction={({ nativeEvent }) => {
      if (!refreshing && (nativeEvent.actionName === 'refresh' || nativeEvent.actionName === 'activate')) onRefresh();
    }}
    style={showButton ? styles.screenRefresh : styles.screenRefreshAction}
  >
    {showButton ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Button label={label} variant="secondary" busy={refreshing} onPress={onRefresh} />
    </View> : null}
  </View>;
}

// True inside a Card. The card is the elevated surface (level 1); a Button on
// it draws no shadow of its own, so one card never shows two elevation levels
// (#12884, ios-member-329; native depth contract: depth shows hierarchy).
const InsideCardContext = createContext(false);
const WIDE_CARD_BUTTON_WIDTH = 600;

export function Card({ children, style, hero = false, pressed = false, accent, testID }: PropsWithChildren<{
  style?: StyleProp<ViewStyle>;
  hero?: boolean;
  pressed?: boolean;
  /**
   * UX-UNIONGROUND-AUDIT-APPS-CARD-EDGES-UNEVEN-20261207 (#12869): a
   * coloured stripe down the card's leading edge, drawn inside the card's own
   * rounded clip. A thick left border bent round the rounded corners into a
   * crescent and pushed the text column in; this stripe sits in the left
   * padding and follows the card's corners, so the text starts where an
   * unstriped card's does.
   */
  accent?: string;
  /** Test and automation hook only; nothing a person sees or hears changes. */
  testID?: string;
}>) {
  const theme = useTheme();
  // The hero role takes the lifted pass: same briefed offset and
  // opacity, one blur step, so a surface's single hero finally separates from
  // the contact rows under it. Every other card stays on the contact shadow.
  const resting = hero ? elevation.level1HeroLift : elevation.level1;
  // Pressed state is owned by the caller here, so the card takes the spring
  // rather than the whole PressableScale.
  const press = usePressSpring(pressed, resting);
  // Signed-out screens take the promo package's 16 card corner.
  const signedOut = useSignedOutLayout();
  return (
    <Animated.View
      testID={testID}
      style={[
        styles.card,
        signedOut ? styles.signedOutCard : null,
        resting,
        { backgroundColor: theme.card, borderColor: theme.border },
        press,
        style,
      ]}
    >
      {accent ? (
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={[styles.accentClip, { borderRadius: cardRadius(style, signedOut ? SIGNED_OUT_CARD_RADIUS : radii.lg) }]}>
          <View style={[styles.accentStripe, { backgroundColor: accent }]} />
        </View>
      ) : null}
      <InsideCardContext.Provider value>{children}</InsideCardContext.Provider>
    </Animated.View>
  );
}

// #12805 (android-coordinator-056, -057, -046): a whole card that opens
// something. Card's own `pressed` spring is driven from JavaScript, so a
// card wrapped in a Pressable showed nothing while the app was busy pushing
// the next screen and the tap looked ignored. This is the same card surface
// on the shared PressableScale, whose press starts on the native touch-down
// (compression and shadow on the UI thread; still under Reduce Motion).
export function PressableCard({ children, style, ...pressableProps }: PropsWithChildren<Omit<ComponentProps<typeof PressableScale>, 'resting' | 'style'> & {
  style?: StyleProp<ViewStyle>;
}>) {
  const theme = useTheme();
  const signedOut = useSignedOutLayout();
  return (
    <PressableScale
      {...pressableProps}
      resting={elevation.level1}
      // PressableScale's style carries the resting elevation, as Card's and
      // Button's do: Android elevation 1 and the green contact shadow.
      style={[styles.card, elevation.level1, { backgroundColor: theme.card, borderColor: theme.border }, signedOut ? styles.signedOutCard : null, style]}
    >
      <InsideCardContext.Provider value>{children}</InsideCardContext.Provider>
    </PressableScale>
  );
}

// The clip follows the card's own corner, whatever radius a screen gives it.
// The last borderRadius wins, as when React Native flattens the style.
function cardRadius(style: StyleProp<ViewStyle>, base: number = radii.lg): number {
  let radius: number = base;
  const visit = (entry: unknown) => {
    if (Array.isArray(entry)) entry.forEach(visit);
    else if (entry && typeof entry === 'object' && typeof (entry as ViewStyle).borderRadius === 'number') radius = (entry as ViewStyle).borderRadius as number;
  };
  visit(style);
  return radius;
}

// The one tile level a card may hold for grouped facts (standards 2.12): the slightly tan inner tile, with no border and no shadow,
// so a box never sits inside another box. Nothing sits inside a tile; a long
// or wide list on it keeps lines between its rows.
export function InnerTile({ children, style, testID }: PropsWithChildren<{
  style?: StyleProp<ViewStyle>;
  /** Test and automation hook only; nothing a person sees or hears changes. */
  testID?: string;
}>) {
  const theme = useTheme();
  return <View testID={testID} style={[styles.innerTile, { backgroundColor: theme.tile }, style]}>{children}</View>;
}

// UX-UNIONGROUND-AUDIT-APPS-TEXT-WRAP-AWKWARD-20261207 (#12874): titles and
// reading text wrap the way each platform's own labels do (platformTextWrap).
// Neither strategy changes the words or what is spoken.
export function Heading({ children, level = 1, fitWords = false, whole = false, testID, focusRef }: PropsWithChildren<{
  level?: 1 | 2 | 3;
  /** Grow with the text size only while the longest word fits its line . */
  fitWords?: boolean;
  /** #14614: a sheet's title that carries a name people type takes the lines it needs, not a page title's two. */
  whole?: boolean;
  /** Test and automation hook only; nothing a person sees or hears changes. */
  testID?: string;
  /** Screen-reader focus target for an in-place view reset. */
  focusRef?: Ref<Text>;
}>) {
  const theme = useTheme();
  // A page title keeps to two lines, so the shared Text leaves it alone: at the
  // largest text "Planificación de acciones" read "Planifica / ción de…".
  const fit = useWordFit(fitWords || level === 1, children, styles[`heading${level}`], 'heading', fitWords ? 'layout' : 'flow');
  // A pushed screen's title row paints and announces its name beside the back
  // control (UX-UG-NATIVE-TITLE-BESIDE-BACK-CONTROL-20261115). A
  // heading with those same words is not drawn again, so the title shows once
  // and the rotor lists one heading for it.
  const echo = useScreenNameAlreadySpoken(children);
  if (echo.duplicate) return null;
  return (
    <Text
      testID={testID}
      ref={focusRef}
      {...platformTextWrap(Platform.OS)}
      accessibilityRole="header"
      // Level 1 is the page-title scale, and a page title takes two lines at most;
      // the 33pt serif used to wrap to three
      // at 320pt.
      numberOfLines={level === 1 ? 2 : undefined}
      {...(whole ? { numberOfLines: undefined } : {})}
      onTextLayout={fit.onTextLayout}
      onLayout={fit.onLayout}
      allowFontScaling={fit.allowFontScaling}
      style={[styles[`heading${level}`], { color: theme.foreground }, fit.style]}
    >
      {children}
    </Text>
  );
}

// A stat's number, rolling its digits (NumberFlow, owner request 2026-09-13).
// It deliberately carries no header role: a bare count is a value, and a
// heading outline made of numbers is noise in VoiceOver's rotor.
export function StatValue({ value, level = 3 }: { value: string; level?: 2 | 3 }) {
  const theme = useTheme();
  return <NumberFlow value={value} style={[styles[`heading${level}`], { color: theme.foreground }]} />;
}

export function Body({ ref, children, muted = false, style, accessibilityRole, accessible, accessibilityElementsHidden, importantForAccessibility, numberOfLines, adjustsFontSizeToFit, maxFontSizeMultiplier, fitWords = false, testID }: PropsWithChildren<{
  ref?: ComponentProps<typeof Text>['ref'];
  testID?: string;
  muted?: boolean;
  style?: ComponentProps<typeof Text>['style'];
  accessibilityRole?: ComponentProps<typeof Text>['accessibilityRole'];
  // So a caller can spread `useScreenNameAlreadySpoken(...).hiddenProps` onto a
  // line that repeats the words the pinned bar is already announcing.
  accessible?: ComponentProps<typeof Text>['accessible'];
  accessibilityElementsHidden?: ComponentProps<typeof Text>['accessibilityElementsHidden'];
  importantForAccessibility?: ComponentProps<typeof Text>['importantForAccessibility'];
  // So a line whose words arrive late can hold one line box at every text size.
  numberOfLines?: ComponentProps<typeof Text>['numberOfLines'];
  adjustsFontSizeToFit?: ComponentProps<typeof Text>['adjustsFontSizeToFit'];
  /** So a screen that caps its controls' text size can cap its reading text with them. */
  maxFontSizeMultiplier?: ComponentProps<typeof Text>['maxFontSizeMultiplier'];
  /** Grow with the text size only while the longest word fits its line . */
  fitWords?: boolean;
}>) {
  const theme = useTheme();
  const fit = useWordFit(fitWords, children, styles.body);
  return (
    <Text
      ref={ref}
      {...platformTextWrap(Platform.OS)}
      onLayout={fit.onLayout}
      allowFontScaling={fit.allowFontScaling}
      accessibilityRole={accessibilityRole}
      accessible={accessible}
      accessibilityElementsHidden={accessibilityElementsHidden}
      importantForAccessibility={importantForAccessibility}
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit={adjustsFontSizeToFit}
      testID={testID}
      // Set only when given: the vote card measures its text with no cap
      // property at all (WhatMattersVoteCardFit).
      {...(maxFontSizeMultiplier === undefined ? {} : { maxFontSizeMultiplier })}
      style={[styles.body, { color: muted ? theme.mutedForeground : theme.foreground }, style, fit.style]}
    >
      {children}
    </Text>
  );
}

export function Button({ label, accessibilityLabel, accessibilityRole, accessibilityValue, accessibilityActions, onAccessibilityAction, onPress, variant = 'primary', disabled = false, disabledReason, disabledReasonInline = true, busy = false, icon, selected, expanded, focusRef, focusSurface, testID, maxFontSizeMultiplier, fitWords = false, keepPill = false, fullWidth = false }: {
  label: string;
  testID?: string;
  /** Caps the label's growth with the system text size, as a form that caps its other controls does. */
  maxFontSizeMultiplier?: number;
  /** Grow with the text size only while the longest word fits its line. */
  fitWords?: boolean;
  /**
   * #14315: a fitted label that wraps keeps the pill (its corner capped at
   * radii.wrappedPill) instead of taking the card corner, and shrinks beside
   * its icon. Choices (`selected`) that fit their words opt in, so they keep
   * the look an unfitted choice has (#14316); every other fitted control keeps
   * radii.lg when it wraps (standards 2.17).
   */
  keepPill?: boolean;
  /** Keep full container width inside a wide card (used by ButtonRow cells). */
  fullWidth?: boolean;
  /** Adds target context for screen readers while keeping the visible label. */
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'radio';
  accessibilityValue?: AccessibilityValue;
  accessibilityActions?: ComponentProps<typeof PressableScale>['accessibilityActions'];
  onAccessibilityAction?: ComponentProps<typeof PressableScale>['onAccessibilityAction'];
  onPress: () => void;
  /**
   * UX-UNIONGROUND-AUDIT-APPS-BUTTON-STYLE-MIXED-20261207 (#12851): one shared
   * set. `primary` (pine fill), `secondary` (soft green fill with the hairline
   * edge), `quiet` (a minor action: no fill, the hairline edge, pine words,
   * only as wide as its words, so it never reads as a full-width slab) and
   * `destructive` (#12821). `danger` is the filled final confirmation of a
   * destructive or urgent step only. The bright Compass green fill is retired:
   * a screen's main action is the pine primary whatever it opens.
   */
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger' | 'destructive';
  disabled?: boolean;
  /**
   * Why a disabled button is unavailable: a greyed-out button that
   * cannot say why reads as a broken screen. With a reason, a disabled button
   * that is not busy stays reachable and pressable: screen readers speak it as
   * dimmed with the reason as its hint, and a press refuses the action, shows
   * the reason under the button and announces it. Presses in quick succession
   * share one announcement of the current reason (the queue keeps the newest).
   */
  disabledReason?: string;
  /** Off when a dock notice already presents the reason; 'always' for the line to stand there before a press. */
  disabledReasonInline?: boolean | 'always';
  /**
   * Loading feedback lives in the owning control (brief §G): the
   * spinner takes the icon slot, the label stays put so the button neither
   * resizes nor loses its name, and the press is refused while it spins.
   */
  busy?: boolean;
  icon?: ReactNode;
  /**
   * Set only for an option inside a single-choice group (a radiogroup
   * container): the control defaults to a radio and exposes the active choice
   * as checked on Android and selected on iOS. A screen can opt into a
   * selected button on iOS.
   */
  selected?: boolean;
  /** A button that opens a folded part of the page says whether it is open (#12813). */
  expanded?: boolean;
  /** The button's host view, so a screen can return accessibility focus to it. */
  focusRef?: Ref<View>;
  /** Surface behind the button for Android's keyboard focus ring (#14602). */
  focusSurface?: FocusRingSurface;
}) {
  const theme = useTheme();
  const insideCard = useContext(InsideCardContext);
  const metrics = useWindowMetrics();
  const pageWidth = usePageWidth(metrics.width);
  // Signed-out screens: the package's 10 control corner instead of a pill.
  // Record #13874's signed-in areas take the same System B roles for the
  // Button alone; a choice keeps its own look there (SystemBButtonsContext).
  const signedOutScreen = useSignedOutLayout();
  const areaRoles = useContext(SystemBButtonsContext) && !signedOutScreen && selected === undefined && accessibilityRole !== 'radio';
  const signedOut = signedOutScreen || areaRoles;
  // There a busy action keeps its fill: the spinner already refuses the press.
  // The look only: inert and the reason come out the same either way.
  const blocked = areaRoles ? disabled && !busy : disabled;
  // The label sits only as wide as its words, so the fit reads its line from
  // a wrapped layout alone (useWordFit, #14316).
  // What sits beside the label (the spinner, an icon or the check) sets its
  // line, so the fit reads the line again when it changes.
  // #15602: at larger text a chosen label takes the line its check leaves, so
  // the check keeps the button's padding, and its words still never break. At
  // the default size the check stands in the padding, as it always has.
  const textScale = useContext(TextScaleContext) ?? metrics.fontScale;
  const besideCheck = selected === true && !busy && !icon && textScale > 1;
  const row = useContext(RowFitContext);
  const beside = busy ? 'busy' : icon ? 'icon' : selected === true ? 'check' : '';
  const fit = useWordFit(fitWords || besideCheck, label, styles.buttonText, 'body', 'wrapped',
    row ? `${row.slot}:${beside}` : beside, beside ? undefined : row?.widestWord);
  const [wrapped, setWrapped] = useState(false);
  // BUG-UNIONGROUND-NATIVE-SETTINGS-PILL-OVERFLOWS-AT-LARGEST-TEXT-20261213
  // (#14315): a wrapped label used to keep the 999 pill unless it fitted its
  // words, so at iOS's largest text a label taller than its button was wide
  // drew the pill as a circle and its words ran past the outline. A wrapped
  // label now always caps the corner (styles.wrappedPill). A fitted label
  // keeps its card corner (styles.wrappedButton) unless the screen opts into
  // keepPill.
  const corner = !wrapped ? null : fitWords && !keepPill ? styles.wrappedButton : styles.wrappedPill;
  const inert = disabled || busy;
  const reason = disabled && !busy ? disabledReason ?? '' : '';
  const announce = useAccessibilityAnnouncementQueue(useId());
  // How often it was pressed for its reason; 0 until then.
  const [explained, setExplained] = useState(0);
  // A button that becomes available forgets the press, so a later block waits
  // for its own press before it shows a reason again.
  if (explained && !reason) setExplained(0);
  // Pressed at the lower edge of a page, the reason stood below what could be seen, so
  // nothing seemed to happen (#16112, Pixel 10a). Each press brings it into view.
  const onPage = useContext(RevealContext).page === true;
  const reasonLine = useOutcomeInView(onPage && explained ? explained : null, false, explained);
  // IA-wave-A review (shared MAJOR): the secondary fill measures 1.08:1
  // against the porcelain canvas, so a link button, a legal button, or a gate's
  // Switch-hat action had no visible edge at all — the label floated on the
  // page and the control's frame had to be guessed. Repaired exactly as the
  // w2b-9 confirmation field was: the shared level-1 hairline
  // (StyleSheet.hairlineWidth + theme.border, audited at 3:1 against the
  // canvas), fill unchanged and no promotion to primary. It rides the variant,
  // not the disabled state, so a disabled secondary keeps its edge too.
  //
  // UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207 (#12816):
  // `selected` used to reach screen readers only, so the chosen option looked
  // like every other one. A selected button is drawn as the primary (theme
  // `primary` #0E4034 with white words, 11.66:1) with a check before its label
  // that screen readers skip; they already hear the selected or checked state.
  // Disabled still wins: a selected button that is disabled takes the disabled
  // outline, and its check stays, in the same quiet ink, so the choice is still
  // visible while it cannot change.
  const look = selected === true ? 'primary' : variant;
  const quiet = look === 'quiet';
  const outlined = look === 'secondary';
  // UX-UNIONGROUND-AUDIT-APPS-DESTRUCTIVE-NOT-MARKED-20261207 (#12821): the
  // one destructive style. An action that removes, revokes, blocks or ends
  // something is quiet but unmistakable: the card fill, the destructive ink
  // for its words (5.25:1 on the card) and a 1px destructive edge (4.69:1 on
  // the canvas), never the loudest control on the screen. Its words name the
  // consequence, so colour is never the only signal, and the action asks
  // before it acts (TransactionalButton, a system alert or the screen's own
  // confirmation).
  // The filled `danger` style is kept for that final confirmation step.
  const destructive = look === 'destructive';
  // The quiet fill is transparent: pine words (11.66:1 on the card, 10.4:1 on
  // the canvas) on whatever surface holds it, edged by the shared hairline.
  // Button system B on the signed-out screens: the role tokens of
  // theme/buttonSystem.ts. Every other screen keeps the set below until its own
  // rollout area.
  const systemBSet = signedOut ? resolveButtonSystem(theme) : null;
  const systemB = systemBSet ? systemBSet[SYSTEM_B_ROLE[look]] : null;
  const colors = systemB
    ? { background: systemB.fill, foreground: systemB.label }
    : look === 'secondary'
    ? { background: theme.secondary, foreground: theme.secondaryForeground }
    : quiet
      ? { background: 'transparent', foreground: theme.primary }
    : destructive
      ? { background: theme.card, foreground: theme.destructive }
      : look === 'danger'
        ? { background: theme.destructive, foreground: theme.destructiveForeground }
        : { background: theme.primary, foreground: theme.primaryForeground };
  const role = accessibilityRole ?? (selected === undefined ? 'button' : 'radio');
  // An inert button, any button on a card, and a quiet button (no fill for a
  // shadow to sit under; #12851) rest flat (level 0).
  const flat = inert || insideCard || quiet || systemB !== null;
  const labelColor = blocked ? (systemBSet ? systemBSet.disabled.label : theme.quietForeground) : colors.foreground;
  // #13874 area 11: the System B disabled fill (a quiet button stays transparent).
  const disabledFill = quiet ? 'transparent' : (systemBSet ? systemBSet.disabled.fill : theme.card);
  // A11Y-UNIONGROUND-NATIVE-SCREEN-READER-MISSES-OUTCOMES-AND-CONTROLS-20261129:
  // TalkBack reads a radio's choice from `checked` only, so a chosen option
  // was read as not checked. VoiceOver reads the selected trait and also
  // appends checked to the value, so iOS keeps `selected` alone and the state
  // is spoken once (pull request 11105).
  const choice = selected === undefined ? {} : role === 'radio' && Platform.OS === 'android' ? { checked: selected } : { selected };
  const signedOutGutter = useSignedOutGutter();
  const isSignedOutColumn = signedOutGutter !== null && signedOutGutter > 0;
  const wideCardAction = insideCard && !fullWidth && !quiet && !isSignedOutColumn
    && selected === undefined && accessibilityRole !== 'radio' && pageWidth >= WIDE_CARD_BUTTON_WIDTH && metrics.fontScale < 1.4;
  const control = (
    <PressableScale
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityValue={accessibilityValue}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      {...(reason ? { accessibilityHint: reason } : {})}
      accessibilityState={{ disabled: inert, busy, ...choice, ...(expanded === undefined ? {} : { expanded }) }}
      // React Native's Pressable lets any explicit `disabled` replace
      // accessibilityState.disabled, so a button with a reason passes none:
      // it stays announced as dimmed while a press still reaches the
      // explanation (Pressability refuses only `disabled === true`).
      {...(reason ? {} : { disabled: inert })}
      onPress={reason ? () => { if (disabledReasonInline) setExplained((presses) => presses + 1); announce(reason); } : onPress}
      ref={focusRef}
      focusSurface={focusSurface}
      testID={testID}
      // Pressed = compress, with the shadow softening on the way down; the
      // spring and the Reduce Motion path both live in PressableScale.
      resting={flat ? elevation.level0 : elevation.level1}
      pressedOpacity={systemB ? 1 : 0.82}
      {...(systemB && !blocked ? { pressedFill: systemB.fillPressed } : {})}
      style={[
        styles.button,
        quiet ? styles.quietButton : null,
        keepPill ? styles.keptPill : null,
        wideCardAction ? styles.wideCardButton : null,
        corner,
        signedOut ? styles.signedOutControl : null,
        // On the signed-out screens the tertiary sits centred, as their other text actions do.
        systemB && quiet ? styles.signedOutTertiary : null,
        flat ? elevation.level0 : elevation.level1,
        // UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207 (#12816):
        // the old disabled look, a full-width muted (khaki) slab with dark
        // text, read as an enabled button of another colour. Disabled is now
        // an empty outline in every variant: the card fill, a 1px dashed edge
        // and the label both in the theme package's ink-3 (#5E6A64, the
        // `quietForeground` token; 5.64:1 on the card, 5.04:1 on the canvas),
        // at full opacity so the label stays readable (subtree opacity drops
        // every variant below 4.5:1). A busy button keeps its own fill: it is
        // still the live control.
        // Every enabled style names its edge as solid: the Android view keeps
        // a borderStyle the next render leaves out, so a button mounted
        // disabled (the case Attachments buttons while their list loads) went
        // on drawing the dashed edge once live (#13874, Pixel 10a).
        systemB && systemBSet
          ? blocked
            ? { backgroundColor: disabledFill, borderWidth: systemBSet.edgeWidth, borderStyle: systemBSet.disabled.edgeStyle, borderColor: systemBSet.disabled.edge }
            : { backgroundColor: colors.background, borderWidth: systemB.edgeStyle === 'none' ? 0 : systemBSet.edgeWidth, borderStyle: 'solid', borderColor: systemB.edge }
          : disabled
          ? { backgroundColor: theme.card, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.quietForeground }
          // The width is named too: Android reads a width the next render leaves
          // out as not-a-number, and a choice that lost its hairline on being
          // chosen then drew its shadow as a square around the pill (#13762).
          : { backgroundColor: colors.background, borderStyle: 'solid', borderWidth: 0 },
        !systemB && !disabled && outlined ? { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border } : null,
        // The quiet action has no fill, so the shared hairline is its whole edge (#12851).
        !systemB && !disabled && quiet ? { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border } : null,
        !systemB && !disabled && destructive ? { borderWidth: 1, borderColor: theme.destructive } : null,
      ]}
    >
      {busy
        ? <ActivityIndicator size="small" color={labelColor} accessibilityElementsHidden />
        : icon ?? (selected === true
          ? <Text accessibilityElementsHidden importantForAccessibility="no" {...(maxFontSizeMultiplier === undefined ? {} : { maxFontSizeMultiplier })}
            style={[styles.buttonText, { color: labelColor }]}>✓</Text>
          : null)}
      <Text {...(maxFontSizeMultiplier === undefined ? {} : { maxFontSizeMultiplier })} style={[styles.buttonText, { color: labelColor }, systemB?.underline && !blocked ? styles.tertiaryLabel : null, keepPill || besideCheck ? styles.shrinkingLabel : null, fit.style]}
        onLayout={fit.onLayout} allowFontScaling={fit.allowFontScaling}
        onTextLayout={(event) => { setWrapped(event.nativeEvent.lines.length > 1); fit.onTextLayout?.(event); }} key={fit.remountKey}>{label}</Text>
    </PressableScale>
  );
  // System B: a disabled button always says why, in one line under it, not only
  // after a press.
  if (systemB && systemBSet && reason && disabledReasonInline) {
    return <>{control}<Text ref={reasonLine} maxFontSizeMultiplier={2} style={[styles.disabledReason, { color: systemBSet.reasonColor }]}>{reason}</Text></>;
  }
  const reasonStands = disabledReasonInline === 'always' || (disabledReasonInline && explained > 0);
  return reasonStands && reason ? <>{control}<Body ref={reasonLine} muted style={explained ? { color: theme.destructive } : undefined}>{reason}</Body></> : control;
}

// The shared Button's variants named as button system B's roles.
const SYSTEM_B_ROLE: Readonly<Record<'primary' | 'secondary' | 'quiet' | 'danger' | 'destructive', ButtonRole>> = {
  primary: 'primary',
  secondary: 'secondary',
  quiet: 'tertiary',
  destructive: 'destructive',
  danger: 'destructiveConfirm',
};

/**
 * UX-UNIONGROUND-AUDIT-APPS-BUTTON-STYLE-MIXED-20261207 (#12851): two or three
 * actions that belong together (Going and Can't go, Open and Mark read, Accept
 * and Decline) sit side by side at equal widths across the card, instead of
 * content-width pills of different widths that leave a hole at the right, or a
 * stack of full-width slabs. A label too long for its share wraps, centred.
 * Three or more take a second line before a word would break (ActionRow).
 * The row may carry a group role (a radiogroup) and its name.
 */
export function ButtonRow({ children, accessibilityRole, accessibilityLabel, testID }: PropsWithChildren<{
  accessibilityRole?: ComponentProps<typeof View>['accessibilityRole'];
  accessibilityLabel?: string;
  /** Test and automation hook only; nothing a person sees or hears changes. */
  testID?: string;
}>) {
  // A share of the row is narrower than a lone button, so a Button in it grows
  // with the text size only while its longest word still fits its line, and a
  // word is never broken mid-word at large text sizes (#12851).
  const items = Children.toArray(children).filter(isValidElement)
    .map((item) => (item.type === Button ? cloneElement(item as ReactElement<ComponentProps<typeof Button>>, { fitWords: true, fullWidth: true }) : item));
  if (accessibilityRole === 'radiogroup' && items.length >= 3 && items.every((item) => item.type === Button)) {
    return <ChoiceGrid items={items as ReactElement<ComponentProps<typeof Button>>[]} accessibilityLabel={accessibilityLabel} testID={testID} />;
  }
  if (items.length >= 3 && items.every((item) => typeof (item.props as { label?: unknown }).label === 'string')) {
    return <ActionRow items={items as RowAction[]} accessibilityRole={accessibilityRole} accessibilityLabel={accessibilityLabel} testID={testID} />;
  }
  return (
    <View testID={testID} {...(accessibilityRole === undefined ? {} : { accessibilityRole })} {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })} style={styles.buttonRow}>
      {items.map((item, index) => <View key={item.key ?? index} style={styles.buttonRowItem}>{item}</View>)}
    </View>
  );
}

type RowAction = ReactElement<{ label: string } & Partial<Pick<ComponentProps<typeof Button>, 'variant' | 'selected' | 'accessibilityRole'>>>;
const ROW_CHECK = '✓';

// A fitted single line cannot report that its cell grew. Remeasure just the
// label in its new slot: replacing the button loses focus and its open reason.
const RowFitContext = createContext<{ slot: string; widestWord?: number } | null>(null);

// Seen on a Pixel 10a, December 31, 2026: four actions of a workplace issue shared one line, and "Change" and
// "grievance" broke inside the word. The row stays one line, drawn as before, while every word fits its button. Otherwise the
// buttons stand two to a line, an odd last one across the whole line, or one to a line (actionRowColumns). The words are
// measured by the phone in the label's own face and at the reader's text size, because an estimate would move rows that fit.
function ActionRow({ items, accessibilityRole, accessibilityLabel, testID }: {
  items: RowAction[];
  accessibilityRole?: ComponentProps<typeof View>['accessibilityRole'];
  accessibilityLabel?: string;
  testID?: string;
}) {
  const signedOut = useSignedOutLayout();
  const systemB = useContext(SystemBButtonsContext);
  const [width, setWidth] = useState(0);
  const [drawn, setDrawn] = useState<Readonly<Record<string, number>>>({});
  const wordsOf = (item: RowAction) => item.props.label.trim().split(/\s+/).filter(Boolean);
  const choosable = (item: RowAction) => item.props.selected !== undefined;
  const words = [...new Set([...items.flatMap(wordsOf), ...(items.some(choosable) ? [ROW_CHECK] : [])])];
  const widest = words.every((word) => drawn[word] !== undefined)
    ? items.map((item) => Math.max(...wordsOf(item).map((word) => drawn[word]!))) : null;
  const needed = widest && Math.max(...items.map((item, index) => {
    // The same choice of padding and edge as the Button's own.
    const system = signedOut || (systemB && !choosable(item) && item.props.accessibilityRole !== 'radio');
    const padding = system ? styles.signedOutControl.paddingHorizontal : item.props.variant === 'quiet' ? styles.quietButton.paddingHorizontal : styles.button.paddingHorizontal;
    const check = choosable(item) ? drawn[ROW_CHECK]! + styles.button.gap : 0;
    return widest[index]! + check + 2 * (padding + (system ? buttonSystem.edgeWidth : StyleSheet.hairlineWidth));
  }));
  const columns = actionRowColumns(items.length, width, styles.buttonRow.gap, needed);
  const cell = columns === items.length ? styles.buttonRowItem : columns === 2 ? styles.buttonRowHalf : styles.buttonRowWhole;
  // Only ordinary spaces are certain breaks: Text can also join a Spanish time.
  const fitFor = (item: RowAction, index: number) => {
    const alone = columns === 2 && items.length % 2 === 1 && index === items.length - 1;
    const measured = item.type === Button && !/[^\S ]/u.test(keepDayHalves(item.props.label));
    return { slot: `${width}:${alone ? 1 : columns}`, widestWord: measured ? widest?.[index] : undefined };
  };
  return (
    <View testID={testID} {...(accessibilityRole === undefined ? {} : { accessibilityRole })} {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={[styles.buttonRow, columns === items.length ? null : styles.buttonRowWrapped]}>
      {items.map((item, index) => <View key={item.key ?? index} style={cell}>
        <RowFitContext.Provider value={fitFor(item, index)}>{item}</RowFitContext.Provider>
      </View>)}
      {/* Takes no room, and nobody sees or hears it. */}
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.rowWords}>
        {words.map((word) => <Text key={word} numberOfLines={1} style={styles.buttonText}
          onLayout={(event) => { const next = event.nativeEvent.layout.width; setDrawn((known) => (known[word] === next ? known : { ...known, [word]: next })); }}>{word}</Text>)}
      </View>
    </View>
  );
}


// BUG-UNIONGROUND-NATIVE-CROWDED-CHOICE-ROWS-20261222 (#15403):
// three or more single choices keep one line only while every label's
// longest word fits its share of the card or pane they are in; otherwise two
// to a line, or one (src/lib/choiceGrid.ts). Cells are percentages of the
// grid, so the measured width chooses the column count and nothing else.
function ChoiceGrid({ items, accessibilityLabel, testID }: {
  items: ReactElement<ComponentProps<typeof Button>>[];
  accessibilityLabel?: string;
  testID?: string;
}) {
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowMetrics();
  const metrics = { fontSize: styles.buttonText.fontSize, paddingHorizontal: styles.button.paddingHorizontal, checkGap: styles.button.gap, cellInset: styles.choiceGridCell.paddingHorizontal };
  const columns = choiceGridColumns(items.map((item) => item.props.label), width, fontScale, metrics);
  const cellWidth = choiceGridCellWidth(columns);
  return (
    <View testID={testID} accessibilityRole="radiogroup" {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.choiceGrid}>
      {items.map((item, index) => <View key={item.key ?? index} style={[styles.choiceGridCell, { width: cellWidth }]}>
        <RowFitContext.Provider value={{ slot: `${width}:${columns}` }}>{item}</RowFitContext.Provider>
      </View>)}
    </View>
  );
}

export { OptionPicker } from './optionPicker';

/**
 * UX-UNIONGROUND-AUDIT-APPS-CONTROL-UNCLEAR-OR-DEAD-20261207 (#12816,
 * ios-coordinator-034, ios-steward-395, ios-advisor-333): checklist steps were
 * typed ✓ and ○ characters (a thin radio circle, a zigzag text column) or a
 * bare number, so a multi-step checklist read as plain text or as "pick one".
 * One mark for every checklist step, in a fixed leading column: the theme
 * package's ink-3 edge (#5E6A64, 5.04:1 on the canvas), filled with `primary`
 * and a white check (11.66:1) when the step is done. A step a person ticks
 * (a checkbox row) draws a rounded square; a read-only step, which only shows
 * progress, draws a numbered circle, so it never looks like a box that does
 * nothing when pressed. It is decorative; the row says the state.
 */
export function StepMark({ done, number }: { done: boolean; number?: number }) {
  const theme = useTheme();
  const round = number !== undefined;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.stepMark, round ? styles.stepMarkRound : null, { borderColor: done ? theme.primary : theme.quietForeground, backgroundColor: done ? theme.primary : 'transparent' }]}>
      {done
        ? <Text style={[styles.stepMarkCheck, { color: theme.primaryForeground }]}>✓</Text>
        : round ? <Text style={[styles.stepMarkCheck, { color: theme.quietForeground }]}>{String(number)}</Text> : null}
    </View>
  );
}

/** A read-only checklist step: the numbered mark in a fixed leading column, the words in their own. */
export function StepRow({ done, number, text, doneLabel }: { done: boolean; number: number; text: string; doneLabel: string }) {
  return (
    <View accessible accessibilityLabel={done ? `${doneLabel}: ${text}` : text} style={styles.stepRow}>
      <StepMark done={done} number={number} />
      <Body style={styles.stepText}>{text}</Body>
    </View>
  );
}

export function PreviewBanner({ language = 'en' }: { language?: NativeLanguage } = {}) {
  const t = nativeUiText(language);
  const theme = useTheme();
  return (
    <View accessibilityRole="summary" style={[styles.banner, { backgroundColor: theme.accent }]}>
      <Text style={[styles.bannerTitle, { color: theme.accentForeground }]}>{t('Unlocked demo account')}</Text>
      <Text style={[styles.bannerBody, { color: theme.accentForeground }]}>{t('Fictional Harborview Care United workspace. Switch roles to tour every desk. Nothing here is a live worker record.')}</Text>
    </View>
  );
}

export function Notice({ children, tone = 'bad', fitWords = false, accessibilityRole, announce = true, spoken }: {
  children: string;
  /** `good` says something went through: a check and the quiet edge, never the red box of a failure. */
  tone?: 'good' | 'bad';
  fitWords?: boolean;
  accessibilityRole?: ComponentProps<typeof View>['accessibilityRole'];
  announce?: boolean;
  /**
   * What is said instead of the drawn words, when those hold a name, a note,
   * typed text or a number of somebody's: a sentence of the app's own that says
   * what happened. The drawn words stay for a screen reader that moves to them.
   */
  spoken?: string;
}) {
  const theme = useTheme();
  useOutcomeAnnouncement(announce ? spoken ?? children : null, spoken === undefined ? undefined : children);
  return (
    <View {...(accessibilityRole === undefined ? {} : { accessibilityRole })} style={[styles.notice, { backgroundColor: theme.card, borderColor: tone === 'good' ? theme.border : theme.destructive }]}>
      <Ionicons name={tone === 'good' ? 'checkmark-circle' : 'alert-circle'} size={18} color={tone === 'good' ? theme.primary : theme.destructive} accessibilityElementsHidden />
      <Body style={styles.noticeBody} fitWords={fitWords}>{children}</Body>
    </View>
  );
}

export function StateMessage({ title, body, action, compact = false, fitWords = false, loading = false, skeletonRows, spoken }: {
  title: string;
  body: string;
  /** Said instead of the title and body, as for Notice. */
  spoken?: string;
  action?: ReactNode;
  compact?: boolean;
  fitWords?: boolean;
  /** #12797: a page still reading its list draws its own cards' shape at the page margin, not a bare centred headline. */
  loading?: boolean;
  skeletonRows?: number;
}) {
  const theme = useTheme();
  useOutcomeAnnouncement(spoken ?? `${title}. ${body}`, spoken === undefined ? undefined : `${title}. ${body}`);
  if (loading) {
    // Body-size words, left-aligned at the page margin beside the standard
    // spinner, then still skeleton cards (#12797).
    return (
      <View testID="loading-state" style={styles.loadingState}>
        <View style={styles.loadingLine}>
          <ActivityIndicator size="small" color={theme.mutedForeground} />
          <View style={styles.loadingWords}>
            <Body style={typeface.controlStrong} fitWords={fitWords}>{title}</Body>
            <Body muted fitWords={fitWords}>{body}</Body>
          </View>
        </View>
        {action}
        {/* skeletonRows={0}: the words and spinner only, beside real content already on the page (#12797). */}
        {skeletonRows === 0 ? null : <LoadingSkeleton rows={skeletonRows} />}
      </View>
    );
  }
  return (
    <View
      style={compact
        ? [styles.stateCompact, elevation.level1, { backgroundColor: theme.card, borderColor: theme.border }]
        : styles.state}
    >
      {/* #12875: one empty state everywhere, left-aligned at the page margin
          with a quiet icon, and a title one step below the section heading
          it sits under (it was centred over a left-ragged body). */}
      {compact ? null : <Ionicons name="information-circle-outline" size={28} color={theme.mutedForeground} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />}
      <Heading level={3} fitWords={fitWords}>{title}</Heading>
      <Body muted fitWords={fitWords}>{body}</Body>
      {action}
    </View>
  );
}

export function Avatar({ initials, size = 44, square = false, glowUserId = null, glowSelf = false }: {
  initials: string;
  size?: number;
  square?: boolean;
  /** #13167: whose avatar this is, so a Glow frame they wear rings it. */
  glowUserId?: string | null;
  /** #13167: the signed-in person's own avatar. */
  glowSelf?: boolean;
}) {
  const theme = useTheme();
  const corner = square ? Math.round(size * 0.27) : size / 2;
  // #15602: the shape keeps its size, so the initials grow with the text only
  // as far as they fit inside it.
  const fontSize = size < 40 ? 13 : 16;
  const largest = avatarTextScale(initials, size, fontSize);
  const capped = useTextScale() > largest;
  // Slack-style rounded squares for conversation surfaces; circles elsewhere.
  return (
      <View
        accessible
        accessibilityLabel={initials}
        style={[
          styles.avatar,
          { width: size, height: size, borderRadius: corner, backgroundColor: theme.primary },
        ]}
      >
        <Text allowFontScaling={!capped} style={[styles.avatarText, { color: theme.primaryForeground, fontSize: capped ? fontSize * largest : fontSize }]}>{initials}</Text>
      </View>
  );
}

// The status pill moved to its own module when it grew the state ramp and the
// leading dot (brief §C). It is re-exported here so every existing call site
// keeps importing it from the shared ui module.
export { StatusPill } from './StatusPill';
export { useOutcomeAnnouncement };

/** The text field inside SearchField, for a press elsewhere that leads to it. */
export type SearchFieldInput = ComponentRef<typeof TextInput>;

export function SparkBars({ values, color, height = 64, track, arrivalKey }: { values: number[]; color: string; height?: number; track?: string; arrivalKey?: string }) {
  const theme = useTheme();
  // Arrives once, the first time it is seen ( lib/chartArrival.ts).
  const { ref, elapsed } = useChartArrival(arrivalKey ?? null, arrivalLength({ columns: values.length }));
  const max = Math.max(1, ...values);
  return (
    <View ref={ref} style={[styles.spark, { height }]} accessibilityElementsHidden>
      {values.map((value, index) => (
        <View
          key={index}
          style={[
            styles.sparkBar,
            {
              height: Math.max(6, (height * value) / max),
              backgroundColor: index === values.length - 1 ? color : (track ?? theme.secondary),
            },
            growStyle(columnProgress(elapsed, index, values.length), 'y'),
          ]}
        />
      ))}
    </View>
  );
}

export function SearchField({
  value,
  onChangeText,
  placeholder,
  accessibilityLabel,
  accessibilityHint,
  onSubmit,
  inputRef,
}: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** The keyboard's Search key; without it the key only closes the keyboard. */
  onSubmit?: () => void;
  /** For a press elsewhere on the screen that leads to this field. */
  inputRef?: Ref<SearchFieldInput>;
}) {
  const theme = useTheme();
  // BUG-UG-NATIVE-MESSAGES-SEARCH-HIDDEN-BY-KEYBOARD-ANDROID-20261103:
  // a focused search lifts its whole row above the keyboard; Messages' field
  // sat behind Gboard with nothing scrolling it into view. Outside a Screen
  // the reveal does nothing.
  const keyboardReveal = useRevealAboveKeyboard();
  const rowRef = useRef<View>(null);
  return (
    // #12809 (android-advisor-135): the field was a mint-filled pill; it now
    // draws the fill and outline every other text field draws.
    <View ref={rowRef} style={[styles.search, { backgroundColor: theme.input, borderColor: theme.border }]}>
      <Ionicons name="search" size={18} color={theme.mutedForeground} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      <TextInput
        ref={inputRef}
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        onFocus={() => keyboardReveal.reveal(rowRef.current)}
        onBlur={() => keyboardReveal.release(rowRef.current)}
        keyboardAppearance={theme.appearance}
        placeholder={placeholder}
        placeholderTextColor={theme.quietForeground}
        value={value}
        onChangeText={onChangeText}
        returnKeyType={onSubmit ? 'search' : 'default'}
        onSubmitEditing={onSubmit}
        style={[styles.searchInput, { color: theme.foreground }]}
      />
    </View>
  );
}

// The shared inset list. Its rows carry the gliding highlight (RowHighlight,
// owner request 2026-09-13) so every Group list tracks the finger the same way
// rather than each screen growing its own press fill.
export function Group({ children }: PropsWithChildren) {
  const theme = useTheme();
  return <HighlightList style={[styles.group, { backgroundColor: theme.card, borderColor: theme.border }]}>{children}</HighlightList>;
}

// `highlight={false}` for a row a touch cannot act on: the bar promises a
// tappable row, so a read-only row stays out of it.
export function GroupRow({ children, last = false, highlight = true }: PropsWithChildren<{ last?: boolean; highlight?: boolean }>) {
  const theme = useTheme();
  const rowStyle = [styles.groupRow, last ? null : { borderBottomColor: theme.border, borderBottomWidth: StyleSheet.hairlineWidth }];
  if (!highlight) return <View style={rowStyle}>{children}</View>;
  return <HighlightRow style={rowStyle}>{children}</HighlightRow>;
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  screenRefresh: { alignSelf: 'flex-end' },
  screenRefreshAction: { alignSelf: 'flex-end', width: minimumTouchTarget, height: minimumTouchTarget },
  screen: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  screenFill: { flexGrow: 1 },
  modalSheet: { gap: spacing.md },
  card: { borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, padding: spacing.lg, gap: spacing.sm },
  innerTile: { borderRadius: radii.md, padding: spacing.md, gap: spacing.sm },
  accentClip: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' },
  accentStripe: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 4 },
  // One title scale: 22/28, two lines at
  // most. The 33/38 Georgia serif left page titles; Home's greeting keeps it in
  // app/(tabs)/home.tsx `styles.greeting`.
  // Every heading is Archivo 800 and running text Public Sans (theme rule 8,
  // UX-UG-NATIVE-ARCHIVO-AND-PUBLIC-SANS-TYPEFACES-20261115); the
  // family and weight come from the typography tokens, never a screen.
  heading1: { ...typeface.heading, fontSize: 22, lineHeight: 28, letterSpacing: -0.25 },
  // #12859: a section or card heading sits one step under the page title, so
  // a card never outranks the page it is on: 22 page, 19 section, 17 sub.
  heading2: { ...typeface.heading, fontSize: 19, lineHeight: 25, letterSpacing: -0.15 },
  heading3: { ...typeface.heading, fontSize: 17, lineHeight: 23 },
  body: { ...typeface.body, fontSize: 16, lineHeight: 23 },
  // maxWidth (#15602): a check beside words that wrap is wider than the words'
  // line, and a button that sizes to its content ran past its card's edge.
  button: { minHeight: minimumTouchTarget, maxWidth: '100%', borderRadius: radii.pill, paddingHorizontal: spacing.xl, paddingVertical: spacing.md, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  // A minor action is only as wide as its words (#12851).
  quietButton: { alignSelf: 'flex-start', paddingHorizontal: spacing.lg },
  wideCardButton: { alignSelf: 'flex-start', minWidth: 180 },
  buttonRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  buttonRowItem: { flex: 1, flexBasis: 0, minWidth: 0 },
  // Two shares of 40% and the gap fill one line and leave no room for a third, so an odd last button grows to the whole line.
  // Widths, not bases: the iPhone draws a percentage basis in a wrapping row wrongly (#15416).
  buttonRowWrapped: { flexWrap: 'wrap' },
  buttonRowHalf: { flexGrow: 1, width: '40%', minWidth: 0 },
  buttonRowWhole: { width: '100%', minWidth: 0 },
  // Wide enough that no word is measured against the page's edge.
  rowWords: { position: 'absolute', left: 0, top: 0, width: 4096, height: 0, overflow: 'hidden', opacity: 0, alignItems: 'flex-start' },
  // The cells' insets meet at the row's spacing.sm gap; the grid reaches past
  // the card's padding by one inset on each side so its outer edges line up.
  choiceGrid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', alignSelf: 'stretch', marginHorizontal: -spacing.xs, rowGap: spacing.sm },
  choiceGridCell: { paddingHorizontal: spacing.xs },
  // A control's label: Public Sans 600, the theme's control weight.
  // A pill clips the corners of a large, multiline label.
  wrappedButton: { borderRadius: radii.lg },
  // #14315: the largest corner that keeps a wrapped label inside its outline.
  // A label's box sits spacing.md (12) in from the top and bottom and at least
  // spacing.lg (16) in from the sides; its corner stays inside a rounded
  // corner of radius r while r <= 12 + 16 + sqrt(2 * 12 * 16), about 47.6.
  // React Native draws a radius past half the shorter side as that half, so a
  // label of up to three lines at the default text size (88 points tall at
  // most) keeps exactly the full pill it had.
  wrappedPill: { borderRadius: radii.wrappedPill },
  // A chosen option gains its check after the first layout: at large text the
  // pill then ran past the card's edge instead of shrinking its label (#14680).
  keptPill: { maxWidth: '100%' },
  // A kept-pill label wraps within what its icon leaves in the row; Yoga's
  // default flexShrink of 0 would lay it out at the full inner width (#14315).
  shrinkingLabel: { flexShrink: 1 },
  // On the signed-out screens buttons take the
  // package's control corner and cards its card corner.
  signedOutControl: { borderRadius: SIGNED_OUT_CONTROL_RADIUS, minHeight: buttonSystem.minHeight, paddingHorizontal: spacing.lg },
  // Button system B's tertiary words: underlined, the role's only mark.
  tertiaryLabel: { textDecorationLine: 'underline' },
  signedOutTertiary: { alignSelf: 'center' },
  // The written reason under a disabled button (system B).
  disabledReason: { fontSize: 14, lineHeight: 20 },
  signedOutCard: { borderRadius: SIGNED_OUT_CARD_RADIUS },
  // A label that wraps stays centred, like a one-line label (#12874, ios-admin-401).
  buttonText: { ...typeface.control, fontSize: 16, lineHeight: 20, textAlign: 'center' },
  stepMark: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  stepMarkRound: { width: 24, height: 24, borderRadius: 12 },
  stepMarkCheck: { ...typeface.controlStrong, fontSize: 13, lineHeight: 18 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  stepText: { flex: 1, flexShrink: 1, minWidth: 0 },
  banner: { borderRadius: radii.md, padding: spacing.md, gap: spacing.xs },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, padding: spacing.md },
  noticeBody: { flex: 1 },
  bannerTitle: { fontSize: 15, lineHeight: 20, ...typeface.heading },
  bannerBody: { fontSize: 14, lineHeight: 20, ...typeface.bodyMedium },
  state: { alignItems: 'stretch', paddingVertical: spacing.xl, gap: spacing.sm },
  stateCompact: { borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, padding: spacing.lg, gap: spacing.sm },
  loadingState: { gap: spacing.md },
  loadingLine: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  loadingWords: { flex: 1, gap: spacing.xs },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { ...typeface.controlStrong },
  spark: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 64 },
  sparkBar: { flex: 1, borderRadius: 6 },
  search: {
    minHeight: minimumTouchTarget,
    borderRadius: radii.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  searchInput: { flex: 1, minHeight: minimumTouchTarget, fontSize: 16, paddingVertical: spacing.sm },
  group: { borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  groupRow: { minHeight: 56, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, justifyContent: 'center' },
});

export const uiStyles = styles;
