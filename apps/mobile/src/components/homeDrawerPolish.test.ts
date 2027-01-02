import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { PREVIEW_HATS, previewDeskFor } from '../data/preview';
import { featureGroupsForHat } from '../lib/hatFunctions';
import { featureGroupsForRoles, type LiveStaffRole } from '../lib/hatFunctions';

const LIVE_STAFF_ROLES: readonly LiveStaffRole[] = ['steward', 'coordinator', 'advisor', 'admin', 'vp'];

// Source contract for the 2026-09-04 Home drawer polish: the defects read off
// the Pixel screenshots of the Advisor hat with each drawer open. Every pin
// names the defect it closes so the next wave cannot quietly reintroduce it.
// The geometry itself is asserted numerically in drawerEdgeGeometry.test.ts
// and the copy helpers in deskCopy.test.ts; these pins only tie the
// components to those helpers.

function read(relative: string) {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('Home drawer polish (2026-09-04)', () => {
  const carousel = read('./HomeCarousel.tsx');
  const chrome = read('../lib/chrome.ts');
  const hats = read('./HatSwitcher.tsx');
  const deck = read('./FunctionDeck.tsx');
  const home = read('../../app/(tabs)/home.tsx');
  const handleRowSource = read('./HomeHandleRow.tsx');
  const preview = read('../data/preview.ts');

  it('paints only the revealed drawer beneath the sheet (third-page residue)', () => {
    // The inactive drawer showed through the facing corners as a white block
    // of its own cards, with its row text bleeding past the bottom curve.
    expect(carousel).toContain("opacity: visibleDrawer === 'features' ? 1 : 0,");
    // Home's Work page is retired, so All
    // features is the one drawer under the sheet.
    expect(carousel).not.toContain("visibleDrawer === 'work'");
  });

  // BUG-UG-NATIVE-HOME-DRAWER-FRAME-SEAMS-20261102:
  // the sheet is a rounded panel with a shadow. Its radius and
  // shadow are the level-3 tokens, the shadow grows with the reveal, and no
  // hairline or painted fade runs down its facing edge.
  it('makes the moving Home sheet a rounded level-3 panel with a shadow', () => {
    expect(carousel).not.toContain("from 'react-native-svg'");
    expect(carousel).toContain("import { drawerFrame, interactiveDrawer, type OpenDrawer } from '../lib/drawerEdgeGeometry';");
    // The screen's own corner, on Apple's
    // continuous curve.
    expect(carousel).toContain('const HOME_CARD_RADIUS = radii.screenCornerRadius;');
    expect(carousel).toContain("const edgeRadiusStyle: ViewStyle = {\n    borderCurve: 'continuous',");
    expect(carousel).toContain('const DRAWER_WIDTH_RATIO = 0.83;');
    expect(carousel).not.toContain('DRAWER_EDGE_');
    expect(carousel).toContain("revealedShadow(elevation.level3, frame.reveal, 'left'),");
    // The shadow host does not clip (iOS drops the shadow of a clipped view);
    // the inner view clips the feed to the same corners.
    expect(carousel).toContain("homeCard: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 2 },");
    expect(carousel).toContain('<View style={[styles.homeCardClip, edgeRadiusStyle]}>');
    // The corner radius is derived from the reveal that moves the sheet.
    expect(carousel).toContain('const frame = drawerFrame(renderOffset, drawerWidth, HOME_CARD_RADIUS);');
    expect(carousel).toContain('transform: [{ translateX: frame.x }]');
    // The sheet and its facing edges are never Animated.Views. The only one in
    // the file is the drawer open handle, which rides Home's animated scroll
    // offset on its measured row (#4266).
    expect(carousel.match(/<Animated\.View/g)).toHaveLength(1);
    // A hidden handle takes no tap (#9607).
    // A hidden handle is also hidden from screen readers (#9630).
    // The pill has its own state and fade (#9630 split).
    expect(carousel).toContain('{...handleState(handlesDrawn.features)}\n            style={[styles.drawerOpenHandleColumn, styles.drawerOpenHandleLeft, handleRow(featuresOpacity)]}');
    // No Work pill; Home's right edge opens Compass.
    expect(carousel).not.toContain('drawerOpenHandleRight');
    expect(carousel).toContain("? { pointerEvents: 'box-none' }\n    : { pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' };");
    expect(carousel).not.toContain('DrawerFacingEdge');
    expect(carousel).not.toContain('stroke={theme.border}');
    expect(carousel).not.toContain('ClipPath');
  });

  it('leaves the peeked Home sheet at full contrast', () => {
    // No veil over the strip of Home beside
    // an open drawer.
    expect(carousel).not.toContain('HOME_VEIL_OPACITY');
    expect(carousel).not.toContain('veilOpacity');
    expect(carousel).not.toContain('homeVeil');
    // The sheet still keeps its full size: no scale, no clipping change.
    expect(carousel).not.toMatch(/transform: \[\{ translateX \}, \{ scale:/);
  });

  it('publishes the drawer reveal so root chrome stands down with the sheet', () => {
    expect(chrome).toContain('export const homeDrawerReveal = new Animated.Value(0);');
    expect(chrome).toContain('export function syncHomeDrawerReveal(progress: number): void');
    expect(carousel).toContain('syncHomeDrawerReveal(frame.reveal);');
    // Leaving Home resets the reveal so the pill never stays faded elsewhere.
    expect(carousel).toMatch(/setDockSuppressed\(false\);\s*syncHomeDrawerReveal\(0\);/);
  });

  it('fades the PREVIEW hat pill with the drawer instead of floating it over the open drawer', () => {
    expect(hats).toContain('const homeDrawerOpen = useDockSuppressed();');
    expect(hats).toContain('const drawerOpen = scrollsWithHome && homeDrawerOpen;');
    expect(hats).toContain('const pillDim = Animated.subtract(1, homeDrawerReveal);');
    expect(hats).toContain("pointerEvents={drawerOpen || pillOffScreen ? 'none' : 'box-none'}");
    expect(hats).toContain('accessibilityElementsHidden={drawerOpen || open}');
    // Opening the dropdown keeps its trigger outside the modal accessibility tree.
    expect(hats).toContain('opacity: pillOpacity,');
    expect(hats).toContain('scrollsWithHome ? Animated.multiply(pillDim, homePillVisibility) : 1');
  });

  it('starts both drawers on the shared content line, under their own ramp', () => {
    // REQ-UG-MOBILE-TOP-CHROME-PROGRESSIVE-BLUR-FLOATING-PILL-20261010:
    // the drawers used to paint nothing behind the status bar, so their rows
    // collided with the clock and the SOS / Wi-Fi / battery cluster.
    // The one exception is the store demo's labelled Exit demo, whose 48pt tap
    // band the drawers start below, as Home's feed does (#11061; #11072);
    // it never adds a backing or band of the drawer's own.
    expect(carousel).toContain('const topPad = exitBand ? pinnedRowContentInset(insets.top, spacing.xs, 0) : contentStartInset(insets.top);');
    expect(carousel).toContain('const exitBand = useTabRootExitBand();');
    expect(carousel).not.toContain('floatingChromeTopInset');
    expect(carousel).not.toContain('insets.top + spacing.sm');
    // No drawer draws a band at its top any more: scrolled rows pass behind
    // the clock (#9607).
    expect(carousel).not.toContain('TopRamp');
    expect(carousel).not.toContain('statusBacked');
  });

  it('puts the drawer open handles on their own row below Home\'s stat band', () => {
    // They sat over the band's rounded corners in the October 9 capture
    // (item 5). Home measures the band and publishes its bottom; the handles
    // are a row at that offset, not a full-height centred column.
    // The row is reserved in the feed, so the handles never cover the next
    // section, and its own top is what is published (#4266).
    expect(handleRowSource).toContain('onLayout={(event) => syncHomeHandleRowTop(event.nativeEvent.layout.y)}');
    expect(handleRowSource).toContain('handleRow: { height: minimumTouchTarget },');
    expect(carousel).toContain('const handleRowTop = useHomeHandleRowTop();');
    expect(carousel).toContain('styles.drawerOpenHandleLeft, handleRow(featuresOpacity)]');
    // A Home with no row publishes nothing: a zero row keeps the handles
    // centred rather than under the status bar, and each row clears itself
    // when it unmounts. Both Homes reserve one
    // (BUG-UG-NATIVE-HOME-EDGE-PILLS-COVER-SECTION-HEADING-20261103).
    expect(carousel).toContain(': styles.drawerOpenHandleCentred;');
    // The measured row rides the feed's scroll, like the PREVIEW hat pill (#4266),
    // and never leaves the accessibility tree on Home's
    // 1pt away-from-top flag while it is still on screen.
    // The handles never leave that row: a row below the Home box
    // is clipped by it, not pinned over the desk card (#7814).
    // Its opacity hides a handle that would be cut by the clip (#9607).
    // Record 12805 (motion-ios-002): the pill fade is multiplied by the pull fade.
    expect(carousel).toContain('? { top: handleRowTop, opacity: Animated.multiply(handlePullFade, handleOpacity), transform: [{ translateY: handleTravel }] }');
    expect(carousel).toContain('const handleTravel = useMemo(() => homeScrollOffset.interpolate({');
    // Record 12805 (motion-ios-002): the row follows the feed both ways (a pull
    // past the top included) and fades by the place it would be cut.
    expect(carousel).toContain("    outputRange: [0, -1],\n    extrapolate: 'extend',");
    expect(carousel).toContain('const handlePullFade = useMemo(() => homeScrollOffset.interpolate({');
    expect(carousel).not.toContain('handleScrollLift');
    // Scrolling Home leaves whole handles in the tree while their row is visible.
    expect(carousel).not.toContain('homeAwayFromTop ? null');
    expect(carousel).not.toContain('handleRowHidden');
    expect(carousel).toContain("drawerOpenHandleCentred: { top: '50%', marginTop: -minimumTouchTarget / 2 },");
    expect(handleRowSource).toContain('useEffect(() => claimHomeHandleRow(), []);');
    expect(home).toContain("const handleRowOnTop = Platform.OS === 'android' || halved;");
    expect(home).toContain('{handleRowOnTop ? <HomeHandleRow /> : null}');
    expect(home).toContain('{handleRowOnTop ? null : <HomeHandleRow />}');
    expect(carousel).toMatch(/drawerOpenHandleColumn: \{[\s\S]*?height: minimumTouchTarget,/);
    expect(carousel).not.toMatch(/drawerOpenHandleColumn: \{[\s\S]*?bottom: 0,/);
    expect(chrome).toContain('export function syncHomeHandleRowTop(top: number): void');
    expect(chrome).toContain('export function useHomeHandleRowTop(): number');
  });

  // Platform inset painting and the visible customization control are executed
  // by homeDrawerSurface.test.ts, rather than checked as source strings here.

  it('keeps the Home notification badge inside its chip', () => {
    expect(home).toMatch(/badge: \{[\s\S]*?top: 2,\s*right: 2,/);
  });

  it('gives the features deck an unambiguous close control, readable shortcut labels, and clear corners', () => {
    expect(deck).toContain('<Ionicons name="close" size={20} color={theme.secondaryForeground} />');
    expect(deck).toContain("accessibilityLabel={t(\"Close and return to home\")}");
    // Whole labels at every size; real font measurements choose cell widths
    // (#9312), rather than a line cap hiding a split or truncated word.
    expect(deck).toContain("style={[styles.railLabel, { width: '100%', color: theme.foreground }]}");
    expect(deck).toContain('maxFontSizeMultiplier={labelScaleLimit}');
    expect(deck).toContain('const measuredColumns = shortcutRailColumns(availableWidth, measuredWordWidth);');
    // #14689 area 2: a drawn label that still breaks inside a word narrows the rail.
    expect(deck).toContain('if (railColumns > 1 && breaksInsideWord(destinationLabel(item), event.nativeEvent.lines)) setRailCap({ key: railCapKey, columns: narrowerRail(railColumns) });');
    expect(deck).toMatch(/groupCard: \{[\s\S]*?paddingVertical: spacing\.xs,/);
    expect(deck).toMatch(/rowDivider: \{[\s\S]*?marginRight: spacing\.md,/);
    // Reconcile saved keys and select defaults from the displayed catalogue.
    expect(deck).toContain('reconcileShortcutKeys(stored, [...byKey.keys()], defaultShortcutKeys(drawerGroups, MAX_SHORTCUTS), MAX_SHORTCUTS)');
  });

  it('dates every preview meeting with an offset-aware Eastern instant and one derived grammar', () => {
    expect(preview).toContain('  startsAt: string;');
    expect(preview).toContain("import { EVENT_TIME_ZONE, formatEventWhen } from '../lib/deskCopy';");
    expect(preview).toContain('return { id, title, startsAt, when: formatEventWhen(startsAt, new Date(now)), place, summary };');
    // No event literal keeps a hand-written `when` (appointments carry
    // `withName` before theirs and are a different fixture shape).
    expect(preview).not.toMatch(/title: '[^']+', when: '/);
    for (const hat of PREVIEW_HATS) {
      for (const event of previewDeskFor(hat.key).events) {
        expect(event.startsAt, `${hat.key} / ${event.id}`).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-0[45]:00$/);
        expect(Number.isNaN(new Date(event.startsAt).getTime()), `${hat.key} / ${event.id}`).toBe(false);
        expect(event.when, `${hat.key} / ${event.id}`).toMatch(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}(, \d{4})? · \d{1,2}:\d{2} [AP]M$/);
      }
    }
  });

  it('gives every destination inside a deck group its own glyph', () => {
    for (const hat of PREVIEW_HATS) {
      for (const group of featureGroupsForHat(hat.key)) {
        const icons = group.items.map((item) => item.icon);
        expect(new Set(icons).size, `${hat.key} / ${group.label}: ${icons.join(', ')}`).toBe(icons.length);
      }
    }
  });

  it('exposes a VoiceOver action and a visible control to open All tools', () => {
    expect(carousel).toContain("{ name: 'openFeatures', label: t(\"Open All tools\") }");
    expect(carousel).toContain('onAccessibilityAction={(event) => {');
    expect(carousel).toContain("if (event.nativeEvent.actionName === 'openFeatures') openFeatures();");
    expect(carousel).toContain('accessibilityRole="button"');
    expect(carousel).toContain("accessibilityLabel={t(\"Open All tools\")}");
    // Home's Campaign work page and its controls are gone.
    expect(carousel).not.toContain('openWork');
    expect(carousel).not.toContain('Open Campaign work');
    expect(carousel).toContain("accessibilityLabel={t(\"Close drawer and return to Home\")}");
    // The visible handles act only while whole (#9630).
    expect(carousel).toContain('onPress={openFeaturesHandle}');
    expect(carousel).toContain('const openFeaturesHandle = useCallback(() => { if (homeHandleDrawn(handleOffset.current, handleWholeFromRef.current.features)) openFeatures(); }, [openFeatures]);');
    expect(carousel).toContain('onPress={returnHome}');
    expect(carousel).toContain('snapTo(drawerWidth)');
    expect(carousel).not.toContain('snapTo(-drawerWidth)');
  });

  it('closes an open drawer on Android Back instead of leaving the app, only while Home is focused', () => {
    expect(carousel).toContain('useFocusEffect(useCallback(() => {\n    if (activeDrawer == null) return undefined;');
    expect(carousel).toContain("BackHandler.addEventListener('hardwareBackPress', () => {\n      returnHome();\n      return true;\n    });");
    expect(carousel).toContain('return () => subscription.remove();');
  });

  it('attaches drawer custom actions to a dedicated VoiceOver target without grouping Home', () => {
    const fillOpen = carousel.indexOf('style={[styles.homeBox, { backgroundColor: theme.muted }]}');
    expect(fillOpen).toBeGreaterThan(-1);
    const fillTag = carousel.slice(fillOpen, carousel.indexOf('>', fillOpen) + 1);
    expect(fillTag).not.toContain('accessibilityActions');
    expect(fillTag).not.toContain('accessible');
    expect(carousel).toContain('accessible\n          accessibilityRole="summary"');
    expect(carousel).toContain("accessibilityLabel={t(\"Home navigation\")}");
    expect(carousel).toContain('importantForAccessibility="yes"');
    expect(carousel).toContain('style={styles.homeDrawerActions}');
    expect(carousel).toContain("homeDrawerActions: { position: 'absolute', width: 1, height: 1 }");
    expect(carousel).toContain('pointerEvents="none"\n          style={styles.homeDrawerActions}');
    expect(carousel).toContain('accessibilityElementsHidden={visibleDrawer != null || isMoving}');
    expect(carousel).not.toMatch(/accessible\n          accessibilityRole="summary"[\s\S]{0,400}\{children\}/);
  });


  it('leads every organizing hat\'s Campaign group with dated Campaign work', () => {
    for (const hat of PREVIEW_HATS) {
      if (hat.key === 'member') continue;
      const chapter = featureGroupsForHat(hat.key).find((group) => group.key === 'chapter');
      expect(chapter?.items[0]?.label, hat.key).toBe('Campaign work');
    }
  });
});
