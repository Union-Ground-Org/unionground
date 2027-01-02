// Pure layout-chrome geometry. Dependency-free so vitest can execute the
// inset math directly (chromeGeometry.test.ts); chrome.ts re-exports these
// alongside the React hooks.

import { wordFitMultiplier } from './wordFit';

// NativeTabs owns the actual platform bar. The root quick-actions gesture
// layer still spans the window, so it needs the platform bar's occupied band
// to avoid stealing tab presses without importing a removed custom dock.
export const IOS_NATIVE_TAB_BAR_HEIGHT = 49;
// The band Android tab chrome occupies above the safe area. It was Material
// 3's BottomNavigationView (m3_bottom_nav_min_height); since #12788 (option B)
// Android draws a floating capsule instead (AndroidTabCapsule), which sits
// ANDROID_TAB_CAPSULE_BOTTOM_GAP up and is ANDROID_TAB_CAPSULE_HEIGHT tall,
// inside this band, so every inset that reserves it still clears the capsule.
export const ANDROID_NATIVE_TAB_BAR_HEIGHT = 80;
export const ANDROID_TAB_CAPSULE_HEIGHT = 64;
export const ANDROID_TAB_CAPSULE_BOTTOM_GAP = 8;

// Minimum gap between a level-1 surface and any level-2 floating control
// (visual-language brief §E).
export const CHROME_CLEARANCE = 12;

/**
 * Clip the drawer handles above the visible navigation controls. The feed
 * viewport remains full height, including around the minimized Home button.
 */
export function homeHandleClipInset(
  safeAreaBottom: number,
  platform: string,
  tabsSuppressed: boolean,
  androidMinimizedControlHeight?: number,
): number {
  if (tabsSuppressed || (platform !== 'ios' && platform !== 'android')) return 0;
  const occupiedHeight = platform === 'android' && androidMinimizedControlHeight !== undefined
    ? androidMinimizedControlHeight
    : platformTabBarHeight(platform);
  return safeAreaBottom + occupiedHeight + CHROME_CLEARANCE;
}

/**
 * How far below its row top a drawer handle reaches: the 48pt row, or more
 * when a larger text size makes the pill taller than the row it is centred on.
 */
export function homeHandleReach(rowHeight: number, pillHeight: number): number {
  return Math.max(rowHeight, (rowHeight + pillHeight) / 2);
}

/**
 * The scroll offset from which Home's drawer handles are drawn whole inside
 * their clip (UX-UG-NATIVE-HOME-BOTTOM-BAND-CUT-PILLS-AND-TOP-EDGE-20261122):
 * at any smaller offset, overscroll included, a handle would cross the clip's
 * bottom edge and be cut, so it is not drawn at all. null while the row or
 * the clip is unmeasured, and for a handle whole at rest: both are drawn as before.
 */
export function homeHandleWholeFromOffset(handleRowTop: number, handleReach: number, clipHeight: number): number | null {
  if (handleRowTop <= 0 || clipHeight <= 0) return null;
  // A handle already whole at rest is drawn from the start, as on Main
  // ( split, Sol answer 7).
  const wholeFrom = handleRowTop + handleReach - clipHeight;
  return wholeFrom <= 0 ? null : wholeFrom;
}

/** How far past the whole offset a handle fades in, in points. */
export const HOME_HANDLE_FADE = 0.5;

/**
 * Whether a handle is fully drawn at this scroll offset, its fade ended. Only
 * then does it take taps and reach VoiceOver and TalkBack,
 * so no invisible or half-faded pill ever acts.
 */
export function homeHandleDrawn(scrollOffset: number, wholeFrom: number | null): boolean {
  return wholeFrom === null || scrollOffset >= wholeFrom + HOME_HANDLE_FADE;
}

// --- the top edge ---------------------------------------------------------
//
// No screen draws a band at its top edge (replacing the top ramp of docs/mobile/top-chrome-progressive-blur-spec-20261010.md):
//
// content scrolls up behind the clock. Every surface still starts its content
// on the same line, and the floating controls keep their own frosted capsule.

/** The content start line: the same distance from the safe-area top everywhere. */
export const CONTENT_START_OFFSET = 28;

/** Height of a floating control (hat pill, compact pill, back circle). */
export const FLOATING_CONTROL_SIZE = 26;

/**
 * How far a floating control's top edge sits above the safe-area line. The
 * fallback is used for all three controls together if the device check in the
 * record's verification shows the status bar taking taps on the overlap.
 */
export const FLOATING_CONTROL_LIFT = 8;
export const FLOATING_CONTROL_LIFT_FALLBACK = 4;

/** Inset of a floating control's painted edge from the screen edge. */
export const FLOATING_CONTROL_GUTTER = 12;

/** Width of a floating control's tap target. */
export const FLOATING_CONTROL_HIT_WIDTH = 48;

/**
 * Minimum height of a floating control's tap target: the repository's touch
 * minimum (`minimumTouchTarget` in theme/tokens.ts, which this module cannot
 * import and chromeGeometry.test.ts keeps in step). Set by
 * BUG-UG-NATIVE-TOUCH-TARGETS-UNDER-48PX-20261019, which closes the
 * spec's open question 4: the 36pt band measured on the iPhone 16e and the
 * Pixel 10a is replaced by a 48pt one.
 */
export const FLOATING_CONTROL_HIT_HEIGHT = 48;

/** Frosted capsule backing, shared by the pills and the back circle. */
export const FROSTED_BACKING_OPACITY = 0.74;
export const FROSTED_BACKING_BLUR = 14;

/** One slow sheen across the pill's keyline and fill; off under Reduce Motion. */
export const PILL_SHEEN_CYCLE_MS = 9000;

/**
 * The one content start line. Every surface pads to this — tab roots, pushed
 * screens, Pulse, Compass, the quick-actions drawer and the Home drawers — so
 * the first line of content never jumps between surfaces.
 */
export function contentStartInset(safeAreaTop: number): number {
  return safeAreaTop + CONTENT_START_OFFSET;
}

/**
 * Where a channel opens (#12802, owner window ruling of Dec 7, 7:27 PM ET). A
 * short channel, whose newest message already shows on the first screen, opens
 * at its top, so its first messages never start under the clock and the
 * floating title. A longer thread keeps opening at its newest message. No band
 * is drawn behind the top chrome (#9607); the content start line does the work.
 * The strip under the system bar at the bottom (Android navigation bar, iPhone
 * home indicator) is not part of the first screen (#12957).
 */
export function channelOpensAtNewest({ contentTop, threadBottom, viewportHeight, bottomInset }: { contentTop: number; threadBottom: number; viewportHeight: number; bottomInset: number }): boolean {
  return contentTop + threadBottom > viewportHeight - bottomInset;
}

/**
 * The content start line under a native stack header that a route keeps
 * (auth/callback, whose invitation and reset-link screens put their heading
 * first). The root Stack draws that header transparent over the scene, so the
 * line moves down until the header's measured height, safe-area top included,
 * is cleared by CHROME_CLEARANCE. It never moves up past the one start line
 * (BUG-UG-NATIVE-INVITE-HEADING-UNDER-BACK-ARROW-20261102).
 */
export function nativeHeaderContentInset(contentStart: number, nativeHeaderHeight: number): number {
  return Math.max(contentStart, nativeHeaderHeight + CHROME_CLEARANCE);
}

/**
 * Top edge of a floating control: `lift` above the safe-area line, floored so a
 * device reporting no top inset still draws the control on screen.
 */
export function floatingControlTop(
  safeAreaTop: number,
  minimumTop: number,
  lift: number = FLOATING_CONTROL_LIFT,
): number {
  return Math.max(safeAreaTop - lift, minimumTop);
}

/**
 * Left edge of a `FLOATING_CONTROL_HIT_WIDTH` tap target centred on a control
 * painted `FLOATING_CONTROL_GUTTER` from the screen edge.
 */
export function floatingControlHitInset(): number {
  return Math.max(0, FLOATING_CONTROL_GUTTER - (FLOATING_CONTROL_HIT_WIDTH - FLOATING_CONTROL_SIZE) / 2);
}

/**
 * A floating control's tap target starts at its own top edge and runs down far
 * enough that `FLOATING_CONTROL_HIT_HEIGHT` of it sits below the safe-area
 * line, or to the content start line if that is further. The part of the band
 * above that line (the lift, 8pt) is counted as system-owned: the status-bar
 * frame takes the tap on both platforms, so it is added to the band rather
 * than counted toward the minimum. At the 8pt lift the band is 56pt and ends 20pt below the content
 * start line, which is the title line on a pushed surface and Home's greeting:
 * text, not an action, under every control column; Home's first buttons start
 * 24pt below that line (BUG-UG-NATIVE-TOUCH-TARGETS-UNDER-48PX-20261019).
 */
export function floatingControlHitHeight(safeAreaTop: number, controlTop: number): number {
  const systemOverlap = Math.max(0, safeAreaTop - controlTop);
  return Math.max(FLOATING_CONTROL_HIT_HEIGHT + systemOverlap, contentStartInset(safeAreaTop) - controlTop);
}

/**
 * The part of the band the app can actually receive: from the safe-area line
 * (or the control top, whichever is lower) to the band's bottom edge. This is
 * the number the record's acceptance measures, and it is 48pt everywhere.
 */
export function floatingControlDeliverableHitHeight(safeAreaTop: number, controlTop: number): number {
  return controlTop + floatingControlHitHeight(safeAreaTop, controlTop) - Math.max(controlTop, safeAreaTop);
}

/**
 * How far the tap band reaches past the content start line, for the layout
 * tests and the touch-target audit: 20pt on any phone with a status bar (the
 * band bottom is safe-area + 48, the content start safe-area + 28, at either
 * lift), up to 24pt on a device with no top inset at all.
 */
export function floatingControlHitOverrun(safeAreaTop: number, controlTop: number): number {
  return Math.max(0, controlTop + floatingControlHitHeight(safeAreaTop, controlTop) - contentStartInset(safeAreaTop));
}

// --- the pushed-screen title row ------------------------------------------
//
// UX-UG-NATIVE-TITLE-BESIDE-BACK-CONTROL-20261115, the phone layout plan: a
// pushed screen's title sits on one row
// beside the back control (iPhone: the frosted circle, then the title; Android:
// the arrow, then the title) instead of being painted as a scrolled heading
// under a floating circle. The back control keeps its place and its 48pt tap
// band; the title is drawn to its right on the same row, the content starts
// below the row, and a canvas backing behind the row keeps scrolled text from
// reading through the title.

/** The page title scale: 22/28. */
export const PINNED_TITLE_LINE_HEIGHT = 28;

/**
 * The row title stops growing at this text size, as fixed chrome does (the hat
 * pill stops at 1.4x): two lines of it at the cap still leave most of the
 * screen to the content. Its full words stay with the screen reader.
 */
export const PINNED_TITLE_TEXT_CAP = 1.6;

/** Gap between the back control's 48pt tap target and the title. */
export const PINNED_TITLE_CONTROL_GAP = 4;

/** Left edge of the title on a pushed screen with no back control: the page gutter. */
export const PINNED_TITLE_BARE_INSET = 16;

/** Gap between the title and the compact hat capsule's column. */
export const PINNED_TITLE_TRAILING_GAP = 8;

/** Gap between the bottom of the row and the first line of content. */
export const PINNED_ROW_CONTENT_GAP = 16;

/**
 * Left edge of the title: just past the back control's tap target, so a tap on
 * the title never lands on Back and the title never runs under the circle.
 */
export function pinnedTitleLeft(hasBack: boolean): number {
  return hasBack
    ? floatingControlHitInset() + FLOATING_CONTROL_HIT_WIDTH + PINNED_TITLE_CONTROL_GAP
    : PINNED_TITLE_BARE_INSET;
}

/**
 * Right edge inset of the title. The compact hat capsule's column at the
 * right gutter is always kept clear, so a title never runs under it whether or
 * not this session shows one (live accounts never do). While a compact demo
 * pill is on screen and wider than that column (Android at large text, / ledger
 * 1835), the title keeps its full width clear.
 */
export function pinnedTitleRight(demoPillWidth: number = FLOATING_CONTROL_HIT_WIDTH): number {
  return FLOATING_CONTROL_GUTTER + Math.max(FLOATING_CONTROL_HIT_WIDTH, demoPillWidth) + PINNED_TITLE_TRAILING_GAP;
}

/**
 * Top edge of the title: its first 28pt line centred on the 26pt back circle at
 * the default text size. Larger text grows the title downwards from here, never
 * up into the status bar.
 */
export function pinnedTitleTop(controlTop: number): number {
  return controlTop + (FLOATING_CONTROL_SIZE - PINNED_TITLE_LINE_HEIGHT) / 2;
}

/** The page title's font size at the default text size. */
export const PINNED_TITLE_FONT_SIZE = 22;

/**
 * The scale the row title is drawn at for a system text size: the text size
 * itself, up to the cap. The row applies it to the font size and the line
 * height together, because Android scaled the line height past
 * `maxFontSizeMultiplier` (at font scale 2.0 the lines spread apart and a
 * one-line title hung below the arrow).
 */
export function pinnedTitleScale(fontScale: number): number {
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  return Math.min(scale, PINNED_TITLE_TEXT_CAP);
}

/**
 * The row title scale fitted so its longest word fits `availableWidth` without
 * breaking mid-word (e.g. Spanish "representantes" in Archivo 800 at 35.2pt on
 * a 390pt phone, #15973). Titles whose longest word fits at `pinnedTitleScale`
 * keep that exact scale.
 */
export function pinnedTitleScaleForWidth(fontScale: number, words: string, availableWidth: number): number {
  const base = pinnedTitleScale(fontScale);
  const fit = wordFitMultiplier(words, PINNED_TITLE_FONT_SIZE, availableWidth, 'heading');
  return fit === undefined ? base : Math.min(base, fit);
}

/** One line of the title at a text size, before the row has measured it. */
export function pinnedTitleLineEstimate(fontScale: number): number {
  return PINNED_TITLE_LINE_HEIGHT * pinnedTitleScale(fontScale);
}

/**
 * Bottom edge of the row: the back control's tap band, or the title if it runs
 * lower (two lines, large text). `titleHeight` is 0 for a row with no title.
 */
export function pinnedRowBottom(safeAreaTop: number, minimumTop: number, titleHeight: number): number {
  const controlTop = floatingControlTop(safeAreaTop, minimumTop);
  const bandBottom = controlTop + floatingControlHitHeight(safeAreaTop, controlTop);
  return Math.max(bandBottom, titleHeight > 0 ? pinnedTitleTop(controlTop) + titleHeight : 0);
}

/**
 * The content start line 16pt below a whole floating-control row, so neither a
 * title nor a control's tap band ever covers the first line of content. Never
 * above the one start line tab roots use. Used under the store demo's labelled
 * Exit demo on a tab root, Home and the drawers; pushed screens use
 * pushedScreenContentInset.
 */
export function pinnedRowContentInset(safeAreaTop: number, minimumTop: number, titleHeight: number): number {
  return Math.max(
    contentStartInset(safeAreaTop),
    pinnedRowBottom(safeAreaTop, minimumTop, titleHeight) + PINNED_ROW_CONTENT_GAP,
  );
}

/**
 * A pushed screen's content start line (PinnedHeaderScreen). Like
 * pinnedRowContentInset, the back control's tap band never covers the first
 * line of content and the line is never above the tab roots' start line, but
 * the visible gap (PINNED_ROW_CONTENT_GAP) is kept under the painted title
 * only. The tap band paints nothing, so content starts right at its bottom
 * edge, not a further gap below it: that gap left a ~45pt dead band under a
 * one-line title on every pushed screen, iPhone and Android (record #13103).
 * With it gone the first line starts 29pt under a one-line title.
 */
export function pushedScreenContentInset(safeAreaTop: number, minimumTop: number, titleHeight: number): number {
  const controlTop = floatingControlTop(safeAreaTop, minimumTop);
  const bandBottom = controlTop + floatingControlHitHeight(safeAreaTop, controlTop);
  const titleBottom = titleHeight > 0 ? pinnedTitleTop(controlTop) + titleHeight : 0;
  return Math.max(
    contentStartInset(safeAreaTop),
    bandBottom,
    titleHeight > 0 ? titleBottom + PINNED_ROW_CONTENT_GAP : 0,
  );
}

// Hat switcher anatomy. The pill floats in place on every surface; its
// dropdown hangs HAT_MENU_GAP below it, HAT_MENU_WIDTH wide, with rows taller
// than the 48pt repository touch minimum.
export const HAT_MENU_GAP = 8;
export const HAT_MENU_WIDTH = 280;
export const HAT_MENU_ROW_HEIGHT = 52;

// The five dock roots. Pathnames come from expo-router, which strips the
// "(tabs)" group segment.
export const NATIVE_TAB_ROOT_PATHS: readonly string[] = ['/home', '/work', '/compass', '/campaign', '/account'];

// Dock roots without a pinned header (Home, Work) centre the labelled pill.
// Every surface with a PinnedHeader, including the Guide, Campaign and Account
// roots, puts the compact one-line form at the header's right gutter so the
// pill never sits on the screen name.
export const HAT_TAB_ROOT_PATHS: readonly string[] = ['/home', '/work'];

// 'floating': the labelled pill, centred.
// 'pinned-trailing': the compact one-line capsule at the right gutter of a
// pushed surface. It is never hidden: SAMPLE and PREVIEW keep switching on
// every screen (the native owner correction contract).
export type HatPillPlacement = 'floating' | 'pinned-trailing';

export function hatPillPlacementForPath(pathname: string | null | undefined): HatPillPlacement {
  if (!pathname) return 'floating';
  const path = pathname.replace(/\/+$/, '') || '/';
  return HAT_TAB_ROOT_PATHS.includes(path) ? 'floating' : 'pinned-trailing';
}

// #12784 option A: on Messages, Pulse and Work the
// labelled pill condenses to the compact corner pill once the tab scrolls, and
// returns at the top. It condenses at the scroll distance where the first line
// of content reaches the painted pill's bottom edge (28pt start line less the
// pill's 18pt below the safe-area line), so at rest nothing changes. Home
// keeps its own rule: its pill travels away with the feed.
export const DEMO_PILL_CONDENSE_OFFSET = CONTENT_START_OFFSET - (FLOATING_CONTROL_SIZE - FLOATING_CONTROL_LIFT);
export const DEMO_PILL_CONDENSING_TABS: readonly string[] = ['/work', '/campaign'];

export function demoPillCondensed(offset: number): boolean {
  return Number.isFinite(offset) && offset > DEMO_PILL_CONDENSE_OFFSET;
}

// Ledger 1835: on Android above the default text size, shrink-to-fit
// ignores minimumFontScale and shrinks "DEMO" and its glyph toward a 4dp floor.
// Turn shrink-to-fit off there and widen the compact capsule just enough to
// hold the capped label, which stops at 14pt. On iOS and at default sizes the capsule is as
// wide as the label at its own 11pt, so it is never shrunk below that
// (standards 2.4: no text under 11).
export const COMPACT_DEMO_LABEL_TEXT_CAP = 1.27;
export const COMPACT_DEMO_LABEL_WIDTH = 47.2;
export const COMPACT_DEMO_PILL_PADDING = 4;
export const COMPACT_DEMO_PILL_SLACK = 2;

// BUG-UNIONGROUND-ANDROID-DEMO-PILL-LABEL-CLIPPED-AT-LARGEST-TEXT-20261219
// (#14949): the labelled DEMO pill's text. Android capped the font at 1.4x
// through maxFontSizeMultiplier but grew the line height with the full system
// size, so at the largest text the line outgrew the 26pt capsule. On Android
// the label is drawn at these explicit sizes with font scaling off.
export const DEMO_PILL_LABEL_TEXT_CAP = 1.4;
export const DEMO_PILL_LABEL_FONT_SIZE = 12;
export const DEMO_PILL_LABEL_LINE_HEIGHT = 16;

export function demoPillLabelSize(fontScale: number): { fontSize: number; lineHeight: number } {
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? Math.min(fontScale, DEMO_PILL_LABEL_TEXT_CAP) : 1;
  return { fontSize: DEMO_PILL_LABEL_FONT_SIZE * scale, lineHeight: DEMO_PILL_LABEL_LINE_HEIGHT * scale };
}

export function compactDemoPillGrows(fontScale: number, platform: string): boolean {
  return platform === 'android' && Number.isFinite(fontScale) && fontScale > 1;
}

export function compactDemoPillWidth(fontScale: number, platform: string): number {
  const scale = compactDemoPillGrows(fontScale, platform) ? Math.min(fontScale, COMPACT_DEMO_LABEL_TEXT_CAP) : 1;
  return Math.max(
    FLOATING_CONTROL_HIT_WIDTH,
    Math.ceil(COMPACT_DEMO_LABEL_WIDTH * scale + COMPACT_DEMO_PILL_PADDING * 2 + COMPACT_DEMO_PILL_SLACK),
  );
}

// The SAMPLE demo floats the switcher: a live session bound to a sample hat.
// A live account has no sample hat and never renders it.
export function hasFloatingHatChrome(mode: string, sampleHat: string | null | undefined): boolean {
  return mode === 'preview' || (mode === 'authenticated' && Boolean(sampleHat));
}

export function hatMenuTop(pillTop: number, pillHeight: number): number {
  return pillTop + pillHeight + HAT_MENU_GAP;
}

// A short or landscape window scrolls the menu within the available safe area.
export function hatMenuMaxHeight(
  windowHeight: number,
  menuTop: number,
  safeAreaBottom: number,
  bottomGap: number,
): number {
  return Math.max(0, windowHeight - menuTop - safeAreaBottom - bottomGap);
}

// On a tab screen the menu also stops above the platform tab bar; at the
// largest text sizes it otherwise ran down over the tabs (Nov 7, 2026).
export function hatMenuBottomInset(
  safeAreaBottom: number,
  platform: 'ios' | 'android' | 'other',
  tabHosted: boolean,
): number {
  return tabHosted ? safeAreaBottom + platformTabBarHeight(platform) : safeAreaBottom;
}

function platformTabBarHeight(platform: 'ios' | 'android' | 'other'): number {
  return platform === 'ios'
    ? IOS_NATIVE_TAB_BAR_HEIGHT
    : platform === 'android'
      ? ANDROID_NATIVE_TAB_BAR_HEIGHT
      : 56;
}

// Resting gap below the last line of a scroll surface (spacing.xxl).
export const SCREEN_BOTTOM_GAP = 32;

// Base resting rhythm for a NativeTabs scene. The React hook adds the runtime
// bottom safe-area inset because iOS can extend the scene beneath its native
// tab bar; keeping that device-dependent value out of this pure helper makes
// the geometry directly testable without recreating a second custom bar.
export function nativeTabContentInset(): number {
  return SCREEN_BOTTOM_GAP;
}

/**
 * The end padding of a tab root (#12788, option B). The Android tab bar is a
 * floating capsule over a full-height scene, so the page reserves the
 * capsule's band and the clearance itself; the iPhone tab host still insets
 * its scenes and the page adds only its usual gap. An open Android foldable
 * draws its tabs beside the page (record 15462), so nothing covers its end.
 */
export function tabRootContentInset(safeAreaBottom: number, platform: string, sideTabs = false): number {
  if (platform === 'android' && !sideTabs) return safeAreaBottom + ANDROID_NATIVE_TAB_BAR_HEIGHT + CHROME_CLEARANCE;
  return nativeTabContentInset() + safeAreaBottom;
}

// Android Home opts out of the tab host's scene padding. Its scroll content
// must clear both the full tab bar and the higher minimized Home target;
// reserve their union without changing the full-height viewport itself.
export function homeContentBottomInset(
  safeAreaBottom: number,
  platform: string,
  minimizedBottom: number,
  minimizedHeight: number,
  sideTabs = false,
): number {
  if (platform === 'android' && !sideTabs) {
    return safeAreaBottom + Math.max(ANDROID_NATIVE_TAB_BAR_HEIGHT, minimizedBottom + minimizedHeight) + CHROME_CLEARANCE;
  }
  return safeAreaBottom + nativeTabContentInset();
}

// Drawer handles ride their reserved row (HomeHandleRow) at translateY =
// -scrollOffset and nowhere else: the row is there so the handles never cover
// the next section. Pinning a row that had not scrolled above the bottom of
// the Home box to that edge (#7763) drew the handles over the
// staff desk card and desk summary
// (BUG-UG-NATIVE-ANDROID-PINNED-HOME-HANDLES-COVER-DESK-CARDS-20261109).
// Home clips its own children instead, so the part of a handle still drawn is
// inside the box. A row wholly below it draws nothing. Returns the drawn
// span in box coordinates, or
// null when nothing of the row is drawn. An unmeasured row or box is unclipped.
export function homeHandleDrawnSpan(
  scrollOffset: number,
  handleRowTop: number,
  boxHeight: number,
  handleHeight: number,
): { top: number; bottom: number } | null {
  const top = handleRowTop - Math.max(0, scrollOffset);
  const bottom = top + handleHeight;
  if (boxHeight <= 0 || handleRowTop <= 0) return { top, bottom };
  const drawnTop = Math.max(0, top);
  const drawnBottom = Math.min(boxHeight, bottom);
  return drawnBottom > drawnTop ? { top: drawnTop, bottom: drawnBottom } : null;
}

export function nativeTabGestureBandTop(
  viewportHeight: number,
  safeAreaBottom: number,
  platform: 'ios' | 'android' | 'other',
): number {
  return Math.max(0, viewportHeight - safeAreaBottom - platformTabBarHeight(platform));
}

export function quickActionsGestureBandTop(
  viewportHeight: number,
  safeAreaBottom: number,
  platform: 'ios' | 'android' | 'other',
  nativeTabHosted: boolean,
): number {
  return nativeTabHosted
    ? nativeTabGestureBandTop(viewportHeight, safeAreaBottom, platform)
    : Math.max(0, viewportHeight - safeAreaBottom);
}

// Keyboard frame coordinates are window-relative, while NativeTabs scenes end
// above the platform bar. Remove that already-occupied bottom band before
// lifting an anchored scene composer; full-window overlays report zero
// clearance and therefore keep the complete keyboard overlap.
export function keyboardOverlapWithinScene(windowOverlap: number, sceneBottomClearance: number): number {
  return Math.max(0, windowOverlap - sceneBottomClearance);
}

export function anchoredComposerLift(
  windowOverlap: number,
  sceneBottomClearance: number,
  unhostedSafeAreaBottom: number,
  restGap: number,
  keyboardGap: number,
): number {
  return Math.max(
    restGap + unhostedSafeAreaBottom,
    keyboardOverlapWithinScene(windowOverlap, sceneBottomClearance) + keyboardGap,
  );
}

// Bottom content inset for a surface with no floating dock. The home
// indicator's safe area is added to the resting gap, never merged into it, and
// a device that reports no bottom inset still gets the chrome clearance — the
// old fallback was `safeAreaBottom + gap`, which collapses to the page's own
// padding on a zero-inset device and drops the last line onto the physical
// edge (pass-4, pushed detail surfaces).
export function screenBottomInset(safeAreaBottom: number): number {
  return Math.max(safeAreaBottom, CHROME_CLEARANCE) + SCREEN_BOTTOM_GAP;
}

// The offset a native scroll view settles on once its content or viewport
// changes size: it never rests past the last screenful, or above the top.
// BUG-UG-NATIVE-HOME-HANDLES-VANISH-AFTER-TEXT-SIZE-CHANGE-20261103.
export function clampedScrollOffset(offset: number, contentHeight: number, viewportHeight: number): number {
  return Math.max(0, Math.min(offset, contentHeight - viewportHeight));
}
