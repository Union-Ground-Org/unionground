import { Ionicons } from '@expo/vector-icons';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type PropsWithChildren, type ReactNode, type Ref } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  FLOATING_CONTROL_HIT_WIDTH,
  FLOATING_CONTROL_SIZE,
  floatingControlHitHeight,
  floatingControlTop,
} from '../lib/chrome';
import { PINNED_TITLE_BARE_INSET, compactDemoPillWidth, pinnedTitleLeft, pinnedTitleLineEstimate, pinnedTitleRight, pinnedTitleScale, pushedScreenContentInset } from '../lib/chromeGeometry';
import { sideBarTopOffset, useWindowEdges } from '../lib/readingRegions';
import { openMoreMenu, type MoreChoice } from '../lib/moreMenu';
import { OpenedEdgeContext } from '../lib/openedEdge';
import { nativeUiText, type NativeLanguage } from '../lib/nativeUiCopy';
import { controlSlotTop, echoesScreenName, pinnedHeaderLayout } from '../lib/pinnedHeaderOrder';
import { runScreenBackInterceptor, useHasScreenBackInterceptor } from '../lib/screenBack';
import { TRAILING_CONTROL_SHIFT, useDemoPillVisibility, useHoldTrailingControl } from '../lib/trailingControl';
import { haptics } from '../services/haptics';
import { useTheme } from '../theme/ThemeProvider';
import { spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { Text } from './Text';
import { FrostedCapsule, withAlpha } from './TopChrome';
import { PinnedHeaderContext, PinnedHeaderNameContext, usePinnedHeaderScreenName, type PinnedHeaderChrome } from './pinnedHeaderContext';

// A pushed surface's top chrome. Since
// UX-UG-NATIVE-TITLE-BESIDE-BACK-CONTROL-20261115 the
// title sits on one row beside the back
// control: on iPhone the frosted back circle, then the title; on Android the
// back arrow, then the title. The compact hat capsule (drawn by HatSwitcher)
// keeps the right end of the same row. No screen draws a band at its top,
// so page titles scroll with their content. Message histories open at
// the newest entry and keep their title in its own capsule. The accessible
// heading spans the screen and reads before Back (pinnedHeaderOrder.ts). Both
// painted copies are hidden from the accessibility tree.
// REQ-UNIONGROUND-PHONE-CONVERSATION-MUSE-LOOK-20261209 (#13576):
// a conversation between two people passes `person` instead of
// `historyTitle`. The person's picture floats at the top centre with a capsule
// under it naming them and their role; Back keeps the top left. Each paints
// only itself, so scrolled history shows around them (no band, blur or fade).
// A More circle takes the top right only when it
// holds something (`more`, Block in a peer conversation), on its own frosted
// circle with a 48 pt target; the compact DEMO pill steps in to sit left of it
// (lib/trailingControl.ts).

/** The other person in a two-person conversation, painted at the top centre. */
export type ConversationPerson = { name: string; role?: string | null; initials: string };

export const PERSON_AVATAR_SIZE = 40;
const PERSON_CAPSULE_LINE = 18;
const PERSON_CAPSULE_PAD = 4;

/**
 * Lines the name capsule may take: from a 1.3 text scale the name and role
 * wrap to a second line rather than lose the role to an ellipsis.
 */
export function conversationPersonLines(fontScale: number): number {
  return pinnedTitleScale(fontScale) >= 1.3 ? 2 : 1;
}

/** Height of the picture and the name capsule under it, at a text size. */
export function conversationPersonHeight(fontScale: number): number {
  return PERSON_AVATAR_SIZE + spacing.xs + conversationPersonLines(fontScale) * PERSON_CAPSULE_LINE * pinnedTitleScale(fontScale) + 2 * PERSON_CAPSULE_PAD;
}

/** The capsule's words and the heading's: the name, then the role when known. */
export function conversationPersonLabel(person: ConversationPerson): string {
  return person.role ? `${person.name} · ${person.role}` : person.name;
}

export const BACK_FALLBACK_ROUTE = '/(tabs)/home';

const NOTHING_TO_ADD: readonly MoreChoice[] = [];

/**
 * A pushed screen's More: shown only when it holds something. A conversation,
 * channel, task or case also holds what the person may add from it, unless the
 * side edge carries those.
 */
export type PinnedHeaderMore =
  | { /** The menu's own choices, read when it opens. */ choices: () => readonly MoreChoice[] }
  | { /** The screen's own sheet, given what may be added to show there. */ onPress: (add?: readonly MoreChoice[]) => void; busy?: boolean }
  /**
   * #17129: the page is being read and its own choices are not known yet. More is busy, so
   * nobody opens a menu that lacks them; where there is nothing to add it is not drawn. A page
   * that could not be read hands over null, and More holds what may be added.
   */
  | { reading: true };

export function PinnedHeader({ title, screenName, headingTestID, headingRef, onBack, language = 'en', historyTitle = false, person = null, more = null, portrait }: {
  /** The surface's page title, or the confirmed thread name for a history. */
  title?: string;
  /**
   * The fallback heading when no title is given. Ordinary pages may paint
   * it in their content. A history capsule paints only the thread's title.
   */
  screenName?: string;
  headingTestID?: string;
  headingRef?: Ref<View>;
  onBack?: (() => void) | null;
  language?: NativeLanguage;
  historyTitle?: boolean;
  person?: ConversationPerson | null;
  portrait?: (size: number) => ReactNode;
  more?: PinnedHeaderMore | null;
}) {
  const theme = useTheme();
  // The back circle's light fill, the one the DEMO pill carries (a control, not a bar).
  const backCircleFill = withAlpha(theme.card, 0.7);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const demoPill = useDemoPillVisibility();
  const demoPillWidth = demoPill.shown ? compactDemoPillWidth(fontScale, Platform.OS) : FLOATING_CONTROL_HIT_WIDTH;
  const titleScale = pinnedTitleScale(fontScale);
  const opened = useContext(OpenedEdgeContext);
  // The side edge of an opened screen may hold Back and More instead.
  const showBack = onBack !== null && !opened?.back;
  // One heading per surface, announced once, on the row.
  const heading = person ? conversationPersonLabel(person) : title ?? screenName;
  // A pushed surface can be the first route in the stack — deep link, push
  // notification tap, cold start on a saved route — and then there is nothing
  // to pop. The chevron used to do nothing at all in that state.
  const canGoBack = router.canGoBack();
  const localBack = useHasScreenBackInterceptor();
  const backLabel = nativeUiText(language)(onBack || localBack || canGoBack ? 'Back' : 'Home');
  const controlTop = floatingControlTop(insets.top, spacing.xs);
  const windowEdges = useWindowEdges();
  const sideBarLift = Platform.OS === 'ios' ? sideBarTopOffset(insets, windowEdges) : 0;
  const bandHeight = floatingControlHitHeight(insets.top, controlTop);
  // The 40pt avatar stays centred on the top row, clear of Back and of the
  // right-hand controls (More and the grown Android compact DEMO pill, verified
  // in chromeGeometry.test.ts). The name capsule sits 18pt below every painted
  // control (pointerEvents="none"), so the slot spans the page gutters rather
  // than squeezing the name symmetrically against the top row's right-hand
  // controls (ledger 1834: 80pt slot / 64pt text cut "Alex Ramirez" to
  // "Alex / Ram..." at 320dp, font scale 2.0). The channel name capsule below
  // shares the control row and keeps the pill's full width clear.
  const personInset = PINNED_TITLE_BARE_INSET;

  function goBack() {
    void haptics.select();
    if (onBack) {
      onBack();
      return;
    }
    // A surface that opened a second level inside itself — the rights reading
    // view over its index — answers Back before the stack does, so the chevron
    // returns to the list instead of popping the whole feature (#1021
    // follow-up 2). Nothing is registered on an ordinary pushed surface, so
    // this is a no-op everywhere else.
    if (runScreenBackInterceptor()) return;
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace(BACK_FALLBACK_ROUTE);
  }

  const add = opened && !opened.tools ? opened.add : NOTHING_TO_ADD;
  function openMore() {
    if (more && 'reading' in more) return;
    if (more && 'onPress' in more) { more.onPress(add); return; }
    const choices = [...add, ...(more?.choices() ?? [])];
    if (opened) opened.menu(choices);
    else openMoreMenu(nativeUiText(language), choices);
  }
  const reading = more !== null && 'reading' in more;
  const hasMore = more !== null && !reading;
  const moreBusy = reading || Boolean(more && 'onPress' in more && more.busy);
  const showMore = !opened?.tools && (hasMore || add.length > 0);
  const latest = useRef({ goBack, openMore });
  latest.current = { goBack, openMore };
  const publish = opened?.publish;
  const edgeBackLabel = onBack === null ? null : backLabel;
  useLayoutEffect(() => {
    if (!publish) return undefined;
    publish({ backLabel: edgeBackLabel, more: hasMore, moreBusy, run: (control) => { if (control === 'back') latest.current.goBack(); else latest.current.openMore(); } });
    return () => publish(null);
  }, [publish, edgeBackLabel, hasMore, moreBusy]);

  return (
    // Only the capsules paint. Scrolled content shows through the rest.
    <View pointerEvents="box-none" style={[styles.header, { height: controlTop + sideBarLift + bandHeight },
      { left: insets.left, right: insets.right }]}>
      {/*
        The slot, not the text, is the heading element, and its frame starts
        `headingSlotLift` above the control band (pinnedHeaderOrder.ts) so the
        heading leads the back control on the top edge as well as on minX.
        React Native never sets `accessibilityElements`, so UIKit orders these
        siblings automatically and the frame is the only lever we have. The
        back circle stays the front-most view in its own slot
        (`styles.leading` keeps `zIndex: 1` and is rendered after this slot,
        which is `pointerEvents="none"`), so taps and explore-by-touch still
        resolve to it even though this frame overlaps it.
      */}
      <View
        ref={headingRef}
        style={[styles.titleSlot, sideBarLift ? { marginTop: sideBarLift } : null, { top: controlTop - pinnedHeaderLayout.headingSlotLift, height: bandHeight + pinnedHeaderLayout.headingSlotLift }]}
        pointerEvents="none"
        accessible={Boolean(heading)}
        accessibilityRole={heading ? 'header' : undefined}
        accessibilityLabel={heading}
        testID={headingTestID}
      />
      {person ? (
        // The person slot spans the page gutters; the centred avatar
        // clears Back and the compact DEMO pill.
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID="conversation-person"
          style={[styles.personSlot, { top: controlTop + sideBarLift, left: personInset, right: personInset }]}
        >
          {/* The picture keeps its initials inside the circle at every text
              size; the heading slot reads the full name and role. */}
          <View style={[styles.personAvatar, { backgroundColor: theme.primary }]}>
            <Text allowFontScaling={false} style={[styles.personInitials, { color: theme.primaryForeground }]}>{person.initials}</Text>
          </View>
          <FrostedCapsule style={styles.personCapsule}>
            {Platform.OS === 'ios' ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: backCircleFill }]} /> : null}
            <Text
              key={titleScale}
              allowFontScaling={false}
              numberOfLines={conversationPersonLines(fontScale)}
              ellipsizeMode="tail"
              style={[styles.personText, { color: theme.foreground, fontSize: 13 * titleScale, lineHeight: PERSON_CAPSULE_LINE * titleScale }]}
            >
              {conversationPersonLabel(person)}
            </Text>
          </FrostedCapsule>
        </View>
      ) : historyTitle && title ? (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.historyTitleSlot, { top: controlTop + sideBarLift, left: pinnedTitleLeft(showBack), right: pinnedTitleRight(demoPillWidth) + (showMore && demoPill.role ? TRAILING_CONTROL_SHIFT : 0) }]}
        >
          <FrostedCapsule style={styles.historyTitleCapsule}>
            {Platform.OS === 'ios' ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: backCircleFill }]} /> : null}
            <Text
              key={titleScale}
              allowFontScaling={false}
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[styles.historyTitleText, { color: theme.foreground, fontSize: 15 * titleScale, lineHeight: 20 * titleScale }]}
            >
              {title}
            </Text>
          </FrostedCapsule>
        </View>
      ) : null}
      {/* Keep the named portrait control outside the decorative heading copy. */}
      {person && portrait ? <View pointerEvents="box-none"
        style={[styles.personSlot, { top: controlTop + sideBarLift, left: personInset, right: personInset, height: bandHeight }]}>
        {portrait(PERSON_AVATAR_SIZE)}
      </View> : null}
      <View style={[styles.leading, { top: controlTop + controlSlotTop(bandHeight, bandHeight), height: bandHeight }, sideBarLift ? { marginTop: sideBarLift } : null]} pointerEvents="box-none">
        {showBack ? (
          // The tap target is the slot: 48pt wide, and tall enough from the
          // circle's top edge that 48pt of it sits below the safe-area line
          // (floatingControlHitHeight), so it never reaches up into the
          // status-bar frame, where a tap is never delivered (#4254).
          // No hitSlop, which would push it there.
          // (BUG-UNIONGROUND-NATIVE-TOUCH-TARGETS-UNDER-48PX-20261019).
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            onPress={goBack}
            style={styles.backTarget}
          >
            {({ pressed }) => Platform.OS === 'android' ? (
              // Android: the Material back arrow, as the platform's own top
              // app bar draws it, on its own capsule (opaque on Android), so
              // it still reads once content has scrolled under it (#9607).
              <FrostedCapsule style={[styles.backCircle, { borderColor: theme.border }, pressed ? { opacity: 0.6 } : null]}>
                <View style={styles.backGlyph}>
                  <Ionicons name="arrow-back" size={18} color={theme.foreground} />
                </View>
              </FrostedCapsule>
            ) : (
              <FrostedCapsule style={[styles.backCircle, { borderColor: theme.border }, pressed ? { opacity: 0.82 } : null]}>
                {/* The DEMO pill shares this light fill over scrolling content. */}
                <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: backCircleFill }]} />
                <View style={styles.backGlyph}>
                  <Ionicons name="chevron-back" size={16} color={theme.foreground} />
                </View>
              </FrostedCapsule>
            )}
          </Pressable>
        ) : null}
      </View>
      {showMore ? <MoreCircle onPress={openMore} busy={moreBusy} top={controlTop + sideBarLift + controlSlotTop(bandHeight, bandHeight)} height={bandHeight} label={nativeUiText(language)('More options')} fill={backCircleFill} /> : null}
    </View>
  );
}

// The More circle: Back's circle at the right gutter, in the column the
// compact DEMO pill otherwise holds. While its screen is in front it tells
// the pill to step in beside it.
function MoreCircle({ onPress, busy, top, height, label, fill }: { onPress: () => void; busy: boolean; top: number; height: number; label: string; fill: string }) {
  const theme = useTheme();
  useHoldTrailingControl(useIsFocused());
  return (
    <View style={[styles.trailing, { top, height }]} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={busy}
        accessibilityState={{ disabled: busy, busy }}
        onPress={() => { void haptics.select(); onPress(); }}
        style={styles.backTarget}
        testID="pinned-header-more"
      >
        {({ pressed }) => (
          <FrostedCapsule style={[styles.backCircle, { borderColor: theme.border }, pressed ? { opacity: Platform.OS === 'android' ? 0.6 : 0.82 } : null]}>
            {Platform.OS === 'ios' ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: fill }]} /> : null}
            <View style={styles.backGlyph}>
              {busy ? <ActivityIndicator size="small" color={theme.foreground} accessible={false} />
                : <Ionicons name="ellipsis-horizontal" size={16} color={theme.foreground} />}
            </View>
          </FrostedCapsule>
        )}
      </Pressable>
    </View>
  );
}

export { OutsidePinnedHeader, usePinnedHeaderChrome, usePinnedHeaderScreenName, type PinnedHeaderChrome } from './pinnedHeaderContext';

export type ScreenNameEcho = {
  /**
   * The title row already paints and announces these exact words, so the
   * scene's own copy of them is not drawn (ui.tsx `Heading` returns nothing).
   */
  duplicate: boolean;
  /**
   * For a scene line that has to stay painted next to the name (a glyph, a
   * band): it leaves the accessibility tree on both platforms, so the name is
   * announced once and the rotor lists one heading for it.
   */
  hiddenProps: {
    accessible?: false;
    accessibilityElementsHidden: boolean;
    importantForAccessibility: 'auto' | 'no-hide-descendants';
  };
};

const SPEAK: ScreenNameEcho = {
  duplicate: false,
  hiddenProps: { accessibilityElementsHidden: false, importantForAccessibility: 'auto' },
};
const ALREADY_SPOKEN: ScreenNameEcho = {
  duplicate: true,
  hiddenProps: { accessible: false, accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' },
};

/**
 * For a scene that paints the surface's own name. The title row paints and
 * announces the name on every pushed screen, so a scene heading with the same
 * words would show and be read twice; `duplicate` tells the scene to leave it
 * out.
 */
export function useScreenNameAlreadySpoken(text: unknown): ScreenNameEcho {
  const screenName = usePinnedHeaderScreenName();
  return echoesScreenName(text, screenName) ? ALREADY_SPOKEN : SPEAK;
}

// Host for a pushed surface: renders the back control and the heading slot
// over the scene, and hands the content start line and the title to paint
// down to whichever scroll surface renders inside it, so callers never repeat
// the arithmetic.
export function PinnedHeaderScreen({ title, screenName, headingTestID, onBack, language, historyTitle = false, wholeTitle = false, person = null, more = null, portrait, children }: PropsWithChildren<{
  title?: string;
  screenName?: string;
  headingTestID?: string;
  onBack?: (() => void) | null;
  /** Required: a screen that left it out had its Back button announced in English to a Spanish reader (#14362). */
  language: NativeLanguage;
  historyTitle?: boolean;
  /** Show every line of the screen's own page title at large text instead of cutting it at two (#15973). */
  wholeTitle?: boolean;
  person?: ConversationPerson | null;
  portrait?: (size: number) => ReactNode;
  more?: PinnedHeaderMore | null;
}>) {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const pageTitle = historyTitle || person ? null : title ?? screenName ?? null;
  // Until the title has laid out, the row is sized for one line at this text
  // size; a second line moves the content start line down once measured.
  const [measuredTitle, setMeasuredTitle] = useState<{ key: string; height: number } | null>(null);
  const titleKey = `${pageTitle ?? ''}|${fontScale}`;
  const titleHeight = person
    ? conversationPersonHeight(fontScale)
    : pageTitle
      ? (measuredTitle?.key === titleKey ? measuredTitle.height : pinnedTitleLineEstimate(fontScale))
      : 0;
  const onTitleLayout = useCallback((height: number) => {
    setMeasuredTitle((current) => (current?.key === titleKey && current.height === height ? current : { key: titleKey, height }));
  }, [titleKey]);
  const windowEdges = useWindowEdges();
  const contentInset = pushedScreenContentInset(insets.top, spacing.xs, titleHeight);
  const effectiveContentInset = contentInset + (Platform.OS === 'ios' ? sideBarTopOffset(insets, windowEdges) : 0);
  const edgeHoldsBack = useContext(OpenedEdgeContext)?.back ?? false;
  const hasBack = onBack !== null && !edgeHoldsBack;
  const heading = person ? conversationPersonLabel(person) : title ?? screenName ?? null;
  const headingRef = useRef<View | null>(null);
  const focusHeading = useCallback(() => {
    if (!heading || !headingRef.current) return false;
    AccessibilityInfo.sendAccessibilityEvent?.(headingRef.current, 'focus');
    return true;
  }, [heading]);
  const chrome = useMemo<PinnedHeaderChrome>(() => ({ contentInset: effectiveContentInset, title: pageTitle, hasBack, whole: wholeTitle, onTitleLayout, focusHeading }), [effectiveContentInset, pageTitle, hasBack, wholeTitle, onTitleLayout, focusHeading]);

  return (
    <PinnedHeaderContext.Provider value={chrome}>
      <PinnedHeaderNameContext.Provider value={person ? conversationPersonLabel(person) : title ?? screenName ?? null}>
        <View style={styles.host}>
          {children}
          <PinnedHeader
            title={title}
            screenName={screenName}
            headingTestID={headingTestID}
            headingRef={headingRef}
            onBack={onBack}
            language={language}
            historyTitle={historyTitle}
            person={person}
            portrait={portrait}
            more={more}
          />
        </View>
      </PinnedHeaderNameContext.Provider>
    </PinnedHeaderContext.Provider>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1 },
  // The transparent frame ends with the back control's tap band.
  header: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 30 },
  // The 48pt-wide tap target, anchored at the circle's top edge and holding
  // 48pt below the safe-area line.
  // Rendered after the heading slot and raised, so the overlapping heading
  // frame never takes its touches.
  leading: {
    position: 'absolute',
    left: pinnedHeaderLayout.hitInset,
    width: FLOATING_CONTROL_HIT_WIDTH,
    zIndex: 1,
  },
  // More keeps the right gutter, in the compact DEMO pill's column.
  trailing: {
    position: 'absolute',
    right: pinnedHeaderLayout.trailingInset,
    width: FLOATING_CONTROL_HIT_WIDTH,
    zIndex: 1,
  },
  backTarget: { flex: 1, alignItems: 'center', justifyContent: 'flex-start' },
  // The painted circle: FLOATING_CONTROL_SIZE square at the top of the target,
  // so the target grows downwards, over the gap below the row, rather than
  // upwards into the status bar.
  // A hairline keyline in theme.border (3.5:1 or better on every theme, the
  // DEMO pill's own boundary), so the circle still reads as a button over the
  // canvas at rest as well as over scrolled content.
  backCircle: { width: FLOATING_CONTROL_SIZE, height: FLOATING_CONTROL_SIZE, borderWidth: StyleSheet.hairlineWidth },
  backGlyph: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  historyTitleSlot: { position: 'absolute', alignItems: 'flex-start' },
  historyTitleCapsule: {
    maxWidth: '100%',
    minHeight: FLOATING_CONTROL_SIZE,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  historyTitleText: { ...typeface.controlStrong, includeFontPadding: false },
  personSlot: { position: 'absolute', alignItems: 'center', gap: spacing.xs },
  personAvatar: { width: PERSON_AVATAR_SIZE, height: PERSON_AVATAR_SIZE, borderRadius: PERSON_AVATAR_SIZE / 2, alignItems: 'center', justifyContent: 'center' },
  personInitials: { fontSize: 16, lineHeight: 20, ...typeface.controlStrong, includeFontPadding: false },
  personCapsule: {
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: PERSON_CAPSULE_PAD,
  },
  personText: { ...typeface.controlStrong, includeFontPadding: false, textAlign: 'center' },
  // Stretched across the screen rather than shrink-wrapped: the frame is what
  // iOS sorts, and it paints nothing at all.
  titleSlot: {
    position: 'absolute',
    left: pinnedHeaderLayout.titleSlotInset,
    right: pinnedHeaderLayout.titleSlotInset,
  },
});
