import { describe, expect, it } from 'vitest';

import {
  CHROME_CLEARANCE,
  COMPACT_DEMO_LABEL_TEXT_CAP,
  COMPACT_DEMO_LABEL_WIDTH,
  COMPACT_DEMO_PILL_PADDING,
  channelOpensAtNewest,
  compactDemoPillGrows,
  compactDemoPillWidth,
  DEMO_PILL_LABEL_TEXT_CAP,
  demoPillLabelSize,
  CONTENT_START_OFFSET,
  FLOATING_CONTROL_GUTTER,
  FLOATING_CONTROL_HIT_HEIGHT,
  FLOATING_CONTROL_HIT_WIDTH,
  FLOATING_CONTROL_LIFT,
  FLOATING_CONTROL_LIFT_FALLBACK,
  FLOATING_CONTROL_SIZE,
  FROSTED_BACKING_BLUR,
  FROSTED_BACKING_OPACITY,
  HAT_MENU_GAP,
  HAT_MENU_ROW_HEIGHT,
  HAT_MENU_WIDTH,
  HAT_TAB_ROOT_PATHS,
  PILL_SHEEN_CYCLE_MS,
  SCREEN_BOTTOM_GAP,
  type HatPillPlacement,
  anchoredComposerLift,
  contentStartInset,
  floatingControlDeliverableHitHeight,
  floatingControlHitHeight,
  floatingControlHitInset,
  floatingControlHitOverrun,
  floatingControlTop,
  hasFloatingHatChrome,
  ANDROID_NATIVE_TAB_BAR_HEIGHT,
  IOS_NATIVE_TAB_BAR_HEIGHT,
  hatMenuBottomInset,
  hatMenuMaxHeight,
  hatMenuTop,
  hatPillPlacementForPath,
  homeHandleDrawnSpan,
  homeContentBottomInset,
  keyboardOverlapWithinScene,
  nativeHeaderContentInset,
  PINNED_ROW_CONTENT_GAP,
  PINNED_TITLE_BARE_INSET,
  PINNED_TITLE_LINE_HEIGHT,
  PINNED_TITLE_TEXT_CAP,
  PINNED_TITLE_FONT_SIZE,
  pinnedTitleScale,
  pinnedTitleScaleForWidth,
  pinnedRowBottom,
  pinnedRowContentInset,
  pushedScreenContentInset,
  pinnedTitleLeft,
  pinnedTitleLineEstimate,
  pinnedTitleRight,
  pinnedTitleTop,
  nativeTabGestureBandTop,
  nativeTabContentInset,
  quickActionsGestureBandTop,
  screenBottomInset,
} from './chromeGeometry';
import { pinnedHeaderLayout } from './pinnedHeaderOrder';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { NATIVE_TAB_ROOT_PATHS } from './chromeGeometry';

// Every floating control is the same height now (HatSwitcher.tsx's PILL_HEIGHT
// and PinnedHeader.tsx's back circle both take it from the shared constant).
const PILL_HEIGHT = FLOATING_CONTROL_SIZE;
// The 16e the October 9 captures came from, at Display Zoom "Larger Text".
const IPHONE_16E_SAFE_AREA_TOP = 47;

// Numeric contract for the shared chrome inset math (review finding: the
// source-string suite never executed these functions).
describe('chrome geometry', () => {
  it.each([
    { platform: 'android', inset: 0, want: 92 },
    { platform: 'android', inset: 24, want: 116 },
    { platform: 'android', inset: 48, want: 140 },
    { platform: 'ios', inset: 34, want: 66 },
  ])('clears Home controls at its finite end on $platform with inset $inset', ({ platform, inset, want }) => {
    // Android paints an 80pt tab bar or a 48pt Home control 24pt above the
    // system inset. Content owes the taller occupied band 12pt clearance.
    expect(homeContentBottomInset(inset, platform, 24, 48)).toBe(want);
  });

  it('reserves the full tab bar when it is taller than the minimized control', () => {
    expect(homeContentBottomInset(24, 'android', 0, 48)).toBe(116);
  });

  it('keeps the drawer handles on their reserved row and clips them to the Home box', () => {
    // A row below the box is never lifted onto the card above it.
    const box = 1800;
    for (const offset of [0, 40, 400, 900, 1300]) {
      const span = homeHandleDrawnSpan(offset, 1900, box, 48);
      const rowTop = 1900 - offset;
      if (rowTop >= box) {
        expect(span).toBeNull();
      } else {
        expect(span?.top).toBe(Math.max(0, rowTop));
        expect(span?.bottom).toBe(Math.min(box, rowTop + 48));
      }
    }
    // A row straddling the box edge draws only its part inside the box, which
    // excludes space occupied by navigation controls.
    expect(homeHandleDrawnSpan(1900 - box + 20, 1900, box, 48)).toEqual({ top: box - 20, bottom: box });
    // An unmeasured row or box is left on its row, unclipped.
    expect(homeHandleDrawnSpan(40, 0, 700, 48)).toEqual({ top: -40, bottom: 8 });
    expect(homeHandleDrawnSpan(40, 900, 0, 48)).toEqual({ top: 860, bottom: 908 });
  });

  it('does not reserve a second tab bar inside a native-tab scene', () => {
    expect(nativeTabContentInset()).toBe(SCREEN_BOTTOM_GAP);
  });

  it('reserves exactly the native platform tab band for root edge gestures', () => {
    expect(nativeTabGestureBandTop(844, 34, 'ios')).toBe(761);
    expect(nativeTabGestureBandTop(900, 24, 'android')).toBe(796);
    expect(nativeTabGestureBandTop(40, 34, 'ios')).toBe(0);
  });

  it('reserves only the system safe area outside native-tab scenes', () => {
    expect(quickActionsGestureBandTop(844, 34, 'ios', true)).toBe(761);
    expect(quickActionsGestureBandTop(844, 34, 'ios', false)).toBe(810);
    expect(quickActionsGestureBandTop(900, 24, 'android', false)).toBe(876);
  });

  it('removes scene chrome already below an anchored keyboard composer', () => {
    expect(keyboardOverlapWithinScene(336, 83)).toBe(253);
    expect(keyboardOverlapWithinScene(336, 0)).toBe(336);
    expect(keyboardOverlapWithinScene(20, 83)).toBe(0);
  });

  it('keeps an unhosted drawer composer above the home indicator at rest', () => {
    expect(anchoredComposerLift(0, 0, 34, 12, 8)).toBe(46);
    expect(anchoredComposerLift(336, 0, 34, 12, 8)).toBe(344);
    expect(anchoredComposerLift(336, 83, 0, 12, 8)).toBe(261);
  });

  it('starts content on one line on every device', () => {
    // One formula, not the seven the record inventoried: safe-area top + 28.
    // No ramp is drawn above it any more (#9607).
    for (const safeAreaTop of [0, 20, IPHONE_16E_SAFE_AREA_TOP, 59]) {
      expect(contentStartInset(safeAreaTop)).toBe(safeAreaTop + CONTENT_START_OFFSET);
    }
  });

  it('moves the start line below a retained native header, never above the one line', () => {
    // BUG-UG-NATIVE-INVITE-HEADING-UNDER-BACK-ARROW-20261102.
    const pixel7Top = 136 / (420 / 160);
    expect(nativeHeaderContentInset(contentStartInset(pixel7Top), 56 + pixel7Top)).toBe(56 + pixel7Top + CHROME_CLEARANCE);
    expect(nativeHeaderContentInset(contentStartInset(47), 44 + 47)).toBe(44 + 47 + CHROME_CLEARANCE);
    expect(nativeHeaderContentInset(contentStartInset(47), 0)).toBe(contentStartInset(47));
  });

  it('keeps the frosted capsule on the recorded values', () => {
    expect(FROSTED_BACKING_OPACITY).toBeCloseTo(0.74);
    expect(FROSTED_BACKING_BLUR).toBe(14);
    expect(PILL_SHEEN_CYCLE_MS).toBe(9000);
  });

  it('never lets the non-dock bottom inset collapse onto the page padding', () => {
    // Home-indicator device: safe area plus the resting gap, unchanged.
    expect(screenBottomInset(34)).toBe(34 + SCREEN_BOTTOM_GAP);
    // The pass-4 case: a device reporting no bottom inset used to fall back to
    // the page's own 32px padding, putting the last line on the physical edge.
    expect(screenBottomInset(0)).toBe(CHROME_CLEARANCE + SCREEN_BOTTOM_GAP);
    expect(screenBottomInset(0)).toBeGreaterThan(SCREEN_BOTTOM_GAP);
    for (const bottom of [0, 8, 20, 34, 48]) {
      expect(screenBottomInset(bottom)).toBeGreaterThanOrEqual(bottom + CHROME_CLEARANCE);
    }
  });

  describe('hat switcher placement', () => {
    const placements: Array<[string | null | undefined, HatPillPlacement]> = [
      ['/home', 'floating'],
      ['/messages', 'pinned-trailing'],
      ['/pulse', 'pinned-trailing'],
      ['/campaign', 'pinned-trailing'],
      ['/work', 'floating'],
      ['/work/', 'floating'],
      ['/compass', 'pinned-trailing'],
      ['/campaign', 'pinned-trailing'],
      ['/account', 'pinned-trailing'],
      ['/account/', 'pinned-trailing'],
      ['/notifications', 'pinned-trailing'],
      ['/feature/dues', 'pinned-trailing'],
      ['/conversation/abc', 'pinned-trailing'],
      ['/public/chapters/harborview', 'pinned-trailing'],
      ['/legal/privacy', 'pinned-trailing'],
      // An unresolved router is a tab-root default, never a hidden switcher.
      [null, 'floating'],
      [undefined, 'floating'],
      ['', 'floating'],
    ];

    it.each(placements)('places the switcher for %s as %s', (path, want) => {
      expect(hatPillPlacementForPath(path)).toBe(want);
    });

    it('never hides the switcher: every route resolves to one of two placements', () => {
      for (const path of ['/', '/swipe', '/share-intake', '/channel/1', ...NATIVE_TAB_ROOT_PATHS]) {
        expect(['floating', 'pinned-trailing']).toContain(hatPillPlacementForPath(path));
      }
    });

    it.each([['preview', null], ['authenticated', 'member'], ['authenticated', 'steward']])(
      'keeps centered roots and compact pushed placement in %s with hat %s', (mode, hat) => {
        expect(hasFloatingHatChrome(mode, hat)).toBe(true);
        expect(NATIVE_TAB_ROOT_PATHS).toEqual(['/home', '/work', '/compass', '/campaign', '/account']);
        expect(HAT_TAB_ROOT_PATHS).toEqual(['/home', '/work']);
        for (const path of HAT_TAB_ROOT_PATHS) expect(hatPillPlacementForPath(path)).toBe('floating');
        for (const path of ['/compass', '/campaign', '/account', '/messages']) expect(hatPillPlacementForPath(path)).toBe('pinned-trailing');
      },
    );

    it('reserves the SAMPLE band exactly where a hat can be worn', () => {
      expect(hasFloatingHatChrome('preview', null)).toBe(true);
      expect(hasFloatingHatChrome('authenticated', 'steward')).toBe(true);
      // A live account has no sample hat and never gets the band or a switcher.
      expect(hasFloatingHatChrome('authenticated', null)).toBe(false);
      expect(hasFloatingHatChrome('authenticated', undefined)).toBe(false);
      expect(hasFloatingHatChrome('signedOut', 'steward')).toBe(false);
      expect(hasFloatingHatChrome('mfaRequired', 'steward')).toBe(false);
    });

    it('floats every control the same distance above the safe-area line', () => {
      for (const safeAreaTop of [IPHONE_16E_SAFE_AREA_TOP, 59]) {
        const top = floatingControlTop(safeAreaTop, spacing.xs);
        expect(top).toBe(safeAreaTop - FLOATING_CONTROL_LIFT);
        // It overlaps the status-bar frame by exactly the lift, hit area
        // included, and on the 16e (notch bottom near 34pt) clears the notch.
        expect(safeAreaTop - top).toBe(FLOATING_CONTROL_LIFT);
        // The capsule's bottom edge stays 10pt above the content start line.
        expect(contentStartInset(safeAreaTop) - (top + FLOATING_CONTROL_SIZE)).toBe(10);
        // The tap target starts at the control's own top edge, never above it.
        // The 8pt of it above the safe-area line belongs to the status bar,
        // which takes the tap on both platforms, so that overlap is added to
        // the band: 56pt from the control top, of which the 48pt touch
        // minimum sits below the safe-area line, ending 20pt past the content
        // start line over the title text
        // (BUG-UG-NATIVE-TOUCH-TARGETS-UNDER-48PX-20261019, measured
        // at 36pt / 36.2dp on the iPhone 16e and the Pixel 10a).
        const hit = floatingControlHitHeight(safeAreaTop, top);
        expect(hit).toBe(minimumTouchTarget + FLOATING_CONTROL_LIFT);
        expect(floatingControlDeliverableHitHeight(safeAreaTop, top)).toBe(minimumTouchTarget);
        expect(top + hit).toBe(safeAreaTop + minimumTouchTarget);
        expect(floatingControlHitOverrun(safeAreaTop, top)).toBe(minimumTouchTarget - CONTENT_START_OFFSET);
        expect(floatingControlHitOverrun(safeAreaTop, top)).toBe(20);
      }
      // The 4pt fallback, applied to all three controls together if the device
      // check shows the status bar taking taps on the overlap: the band is
      // 52pt, the deliverable part is still 48pt below the safe-area line, and
      // the bottom edge is the same safe-area + 48.
      const fallback = floatingControlTop(59, spacing.xs, FLOATING_CONTROL_LIFT_FALLBACK);
      expect(fallback).toBe(59 - FLOATING_CONTROL_LIFT_FALLBACK);
      expect(floatingControlHitHeight(59, fallback)).toBe(minimumTouchTarget + FLOATING_CONTROL_LIFT_FALLBACK);
      expect(floatingControlDeliverableHitHeight(59, fallback)).toBe(minimumTouchTarget);
      expect(floatingControlHitOverrun(59, fallback)).toBe(20);
      // A device with no top inset still leaves the control off the physical edge.
      expect(floatingControlTop(0, spacing.xs)).toBe(spacing.xs);
      expect(floatingControlTop(4, spacing.xs)).toBe(spacing.xs);
    });

    it('never lets a floating tap target measure under the 48pt touch minimum', () => {
      // The regression the record asks for: the hat pill (floating and
      // compact) and the pushed-screen Back control share this band, so one
      // sweep over every plausible top inset covers all three on both
      // platforms. The constant is the repository minimum, not a local one.
      expect(FLOATING_CONTROL_HIT_HEIGHT).toBe(minimumTouchTarget);
      expect(FLOATING_CONTROL_HIT_WIDTH).toBe(minimumTouchTarget);
      for (let safeAreaTop = 0; safeAreaTop <= 70; safeAreaTop += 1) {
        for (const lift of [FLOATING_CONTROL_LIFT, FLOATING_CONTROL_LIFT_FALLBACK]) {
          const top = floatingControlTop(safeAreaTop, spacing.xs, lift);
          const hit = floatingControlHitHeight(safeAreaTop, top);
          expect(hit).toBeGreaterThanOrEqual(minimumTouchTarget);
          // The measured answer to the status-bar overlap: whatever the lift,
          // the part of the band below the safe-area line, which is the only
          // part a tap can reach, is the full minimum.
          expect(floatingControlDeliverableHitHeight(safeAreaTop, top)).toBe(minimumTouchTarget);
          expect(top + hit).toBe(Math.max(safeAreaTop, top) + minimumTouchTarget);
          // Layout bounds and effective area are the same thing here: there is
          // no hitSlop, so the band the device tree reports is the tap area.
          expect(top).toBeGreaterThanOrEqual(spacing.xs);
          // The painted control stays inside its band, at the top.
          expect(hit).toBeGreaterThanOrEqual(FLOATING_CONTROL_SIZE);
          // The band never swallows the first actionable row: Home's buttons
          // start 24pt below the content start line and every pushed title is
          // text. The overrun is 20pt on any phone with a status bar, at either
          // lift; only a device with no top inset at all (the control floored
          // at 4pt) reaches 24.
          expect(floatingControlHitOverrun(safeAreaTop, top)).toBe(safeAreaTop >= spacing.xs ? 20 : 24 - safeAreaTop);
          expect(floatingControlHitOverrun(safeAreaTop, top)).toBeLessThan(24 + 1);
        }
      }
    });

    it('keeps every floating tap target 48pt wide and clear of the other gutter', () => {
      // The painted control sits FLOATING_CONTROL_GUTTER in; its 48pt target is
      // centred on it, so the target's own edge is 1pt from the screen edge.
      expect(floatingControlHitInset()).toBe(FLOATING_CONTROL_GUTTER - (FLOATING_CONTROL_HIT_WIDTH - FLOATING_CONTROL_SIZE) / 2);
      expect(floatingControlHitInset()).toBe(1);
      expect(pinnedHeaderLayout.hitInset).toBe(floatingControlHitInset());
      expect(pinnedHeaderLayout.edgeGutter).toBe(FLOATING_CONTROL_GUTTER);
      // Back circle at the left gutter, compact capsule at the right: at the
      // narrowest supported width they still cannot overlap.
      for (const width of [320, 393]) {
        const backRight = floatingControlHitInset() + FLOATING_CONTROL_HIT_WIDTH;
        const compactLeft = width - floatingControlHitInset() - FLOATING_CONTROL_HIT_WIDTH;
        expect(compactLeft).toBeGreaterThan(backRight);
      }
    });

    it('anchors the dropdown below the pill and never off the screen', () => {
      const top = floatingControlTop(59, spacing.xs);
      const menuTop = hatMenuTop(top, PILL_HEIGHT);
      expect(menuTop).toBe(top + PILL_HEIGHT + HAT_MENU_GAP);
      // Rows exceed the repository 48pt touch minimum.
      expect(HAT_MENU_ROW_HEIGHT).toBeGreaterThanOrEqual(minimumTouchTarget);
      // A 375pt phone leaves room for the fixed menu width plus margins.
      expect(HAT_MENU_WIDTH).toBeLessThanOrEqual(375 * 0.92);

      expect(hatMenuMaxHeight(844, menuTop, 34, spacing.xl)).toBe(844 - menuTop - 34 - spacing.xl);
      expect(menuTop + hatMenuMaxHeight(844, menuTop, 34, spacing.xl)).toBeLessThanOrEqual(844 - 34);
      // Reserving three rows would push the menu below this window's safe area.
      expect(hatMenuMaxHeight(280, menuTop, 34, spacing.xl)).toBe(280 - menuTop - 34 - spacing.xl);
      expect(hatMenuMaxHeight(60, menuTop, 34, spacing.xl)).toBe(0);
      // On a tab screen the menu stops above the tab bar, and only there.
      expect(hatMenuBottomInset(34, 'ios', true)).toBe(34 + IOS_NATIVE_TAB_BAR_HEIGHT);
      expect(hatMenuBottomInset(24, 'android', true)).toBe(24 + ANDROID_NATIVE_TAB_BAR_HEIGHT);
      expect(hatMenuBottomInset(34, 'ios', false)).toBe(34);
      expect(menuTop + hatMenuMaxHeight(844, menuTop, hatMenuBottomInset(34, 'ios', true), spacing.xl)).toBeLessThanOrEqual(nativeTabGestureBandTop(844, 34, 'ios'));
    });
  });

  // UX-UG-NATIVE-TITLE-BESIDE-BACK-CONTROL-20261115: the title on one
  // row beside the back control, on both phones.
  describe('pushed-screen title row', () => {
    // iPhone 17 (402pt, safe area 62) and Pixel 10 (412pt, status bar 24ish).
    const phones = [
      { name: 'iPhone 17', width: 402, safeTop: 62 },
      { name: 'iPhone 16e', width: 375, safeTop: IPHONE_16E_SAFE_AREA_TOP },
      { name: 'Pixel 10', width: 412, safeTop: 24 },
      { name: 'no inset', width: 320, safeTop: 0 },
    ];

    it('puts the title just past the back target and clear of the hat capsule column', () => {
      const backTargetRight = floatingControlHitInset() + FLOATING_CONTROL_HIT_WIDTH;
      expect(pinnedTitleLeft(true)).toBeGreaterThan(backTargetRight);
      expect(pinnedTitleLeft(true)).toBe(53);
      expect(pinnedTitleLeft(false)).toBe(16);
      expect(pinnedTitleRight()).toBe(68);
      for (const phone of phones) {
        // The compact capsule's 48pt column at the right gutter (HatSwitcher
        // `anchorTrailing`) is never under the title.
        const capsuleLeft = phone.width - pinnedHeaderLayout.trailingInset - FLOATING_CONTROL_HIT_WIDTH;
        expect(phone.width - pinnedTitleRight(), phone.name).toBeLessThan(capsuleLeft);
        // And there is still a title's worth of room between them.
        expect(phone.width - pinnedTitleRight() - pinnedTitleLeft(true), phone.name).toBeGreaterThanOrEqual(180);
      }
    });

    // Ledger 1704 / 1834: the compact DEMO pill grows on Android above the
    // default text size; while it shows, pushed titles and channel names keep
    // its full width clear, on the narrowest phones too.
    describe('beside the compact DEMO pill as it grows on Android', () => {
      // "DEMO" and a space at 11pt and the 11pt chevron at 1x, measured from the shipped
      // font files (Public Sans Bold, and Plus Jakarta Sans Bold under Fern).
      const measuredLabels = [46.87, 47.12];
      const scales = [0.85, 1, 1.1, 1.15, 1.3, 1.4, 1.5, 1.8, 2, 3.571];
      // trailingControl.ts TRAILING_CONTROL_SHIFT: More's 48pt column and a 4pt gap.
      const TRAILING_CONTROL_SHIFT = 52;
      const androidPhones = [
        { name: 'Pixel 10', width: 412 },
        { name: 'narrow Android', width: 360 },
        { name: 'narrowest', width: 320 },
      ];

      it('holds the 11pt label whole at the default size and below, and on iPhone at every size', () => {
        for (const fontScale of scales) {
          expect(compactDemoPillWidth(fontScale, 'ios')).toBe(58);
          expect(compactDemoPillGrows(fontScale, 'ios')).toBe(false);
        }
        expect(compactDemoPillWidth(0.85, 'android')).toBe(58);
        expect(compactDemoPillWidth(1, 'android')).toBe(58);
        expect(compactDemoPillGrows(1, 'android')).toBe(false);
        expect(compactDemoPillWidth(Number.NaN, 'android')).toBe(58);
      });

      it('grows just enough for the label at its own size, and stops at the 14pt cap', () => {
        expect(COMPACT_DEMO_LABEL_TEXT_CAP).toBe(1.27);
        expect(COMPACT_DEMO_LABEL_WIDTH).toBeGreaterThanOrEqual(Math.max(...measuredLabels));
        expect(COMPACT_DEMO_PILL_PADDING).toBe(spacing.xs);
        expect([1.1, 1.15, 1.3, 1.4, 2, 3.571].map((fontScale) => compactDemoPillWidth(fontScale, 'android'))).toEqual([62, 65, 70, 70, 70, 70]);
        for (const fontScale of scales.filter((scale) => scale > 1)) {
          const width = compactDemoPillWidth(fontScale, 'android');
          const text = Math.min(fontScale, COMPACT_DEMO_LABEL_TEXT_CAP);
          for (const label of measuredLabels) {
            expect(width - COMPACT_DEMO_PILL_PADDING * 2, `${label} at ${fontScale}`).toBeGreaterThanOrEqual(label * text);
          }
          expect(width - COMPACT_DEMO_PILL_PADDING * 2 - Math.max(...measuredLabels) * text).toBeLessThanOrEqual(3.5);
          expect(compactDemoPillGrows(fontScale, 'android')).toBe(true);
        }
      });

      it('keeps every title, Back and More clear of the grown pill on a narrow phone', () => {
        expect(pinnedTitleRight(undefined)).toBe(68);
        expect(pinnedTitleRight(compactDemoPillWidth(1, 'android'))).toBe(78);
        expect(pinnedTitleRight(compactDemoPillWidth(3.571, 'android'))).toBe(90);
        const backTargetRight = floatingControlHitInset() + FLOATING_CONTROL_HIT_WIDTH;
        for (const phone of androidPhones) {
          for (const fontScale of scales) {
            const width = compactDemoPillWidth(fontScale, 'android');
            const label = `${phone.name} at ${fontScale}`;
            const pillLeft = phone.width - pinnedHeaderLayout.trailingInset - width;
            const titleRight = phone.width - pinnedTitleRight(width);
            expect(titleRight, label).toBeLessThan(pillLeft);
            expect(pillLeft, label).toBeGreaterThan(backTargetRight);
            expect(titleRight - pinnedTitleLeft(true), label).toBeGreaterThanOrEqual(phone.width >= 360 ? 215 : 175);
          }
        }
      });

      // Ledger 1834: the 40pt picture stays centred on the control row, >= 4pt
      // clear of Back and of the grown DEMO pill beside More; the name capsule
      // sits 18pt below every painted control and spans the page gutters
      // (PINNED_TITLE_BARE_INSET) so names never squeeze to 64pt on 320dp phones.
      it('keeps a conversation picture clear of the grown pill and the name capsule un-squeezed below the control row', () => {
        const AVATAR = 40;
        const backTargetRight = floatingControlHitInset() + FLOATING_CONTROL_HIT_WIDTH;
        expect(AVATAR + spacing.xs - FLOATING_CONTROL_SIZE).toBe(18);
        for (const phone of androidPhones) {
          for (const fontScale of scales) {
            const width = compactDemoPillWidth(fontScale, 'android');
            for (const more of [true, false]) {
              const label = `${phone.name} at ${fontScale}, More ${more}`;
              const slotWidth = phone.width - PINNED_TITLE_BARE_INSET * 2;
              const textMaxWidth = slotWidth - spacing.sm * 2;
              expect(slotWidth, label).toBe(phone.width - 32);
              expect(textMaxWidth, label).toBeGreaterThanOrEqual(272);
              const pillLeft = phone.width - pinnedHeaderLayout.trailingInset - (more ? TRAILING_CONTROL_SHIFT : 0) - width;
              const avatarLeft = phone.width / 2 - AVATAR / 2;
              const avatarRight = phone.width / 2 + AVATAR / 2;
              expect(avatarLeft, label).toBeGreaterThan(backTargetRight);
              expect(pillLeft - avatarRight, label).toBeGreaterThanOrEqual(4);
            }
          }
        }
      });
    });

    it('centres the first title line on the back circle at the default size and grows downwards', () => {
      for (const phone of phones) {
        const top = floatingControlTop(phone.safeTop, spacing.xs);
        const titleTop = pinnedTitleTop(top);
        expect(titleTop + PINNED_TITLE_LINE_HEIGHT / 2).toBe(top + FLOATING_CONTROL_SIZE / 2);
        // A taller title never moves the top edge: it grows down the row.
        expect(pinnedRowBottom(phone.safeTop, spacing.xs, PINNED_TITLE_LINE_HEIGHT * 2 * PINNED_TITLE_TEXT_CAP))
          .toBe(titleTop + PINNED_TITLE_LINE_HEIGHT * 2 * PINNED_TITLE_TEXT_CAP);
      }
    });

    it('scales the font and the line together, up to the cap', () => {
      // The cap and the page scale as written numbers, not read back.
      expect(PINNED_TITLE_TEXT_CAP).toBe(1.6);
      expect(PINNED_TITLE_FONT_SIZE).toBe(22);
      expect(PINNED_TITLE_LINE_HEIGHT).toBe(28);
      expect(PINNED_TITLE_FONT_SIZE * pinnedTitleScale(2)).toBeCloseTo(35.2, 5);
      expect(PINNED_TITLE_LINE_HEIGHT * pinnedTitleScale(2)).toBeCloseTo(44.8, 5);
      expect(pinnedTitleLineEstimate(2)).toBeCloseTo(44.8, 5);
      expect(pinnedTitleScale(1)).toBe(1);
      expect(pinnedTitleScale(1.35)).toBe(1.35);
      // Android's largest (2.0) and beyond stop at the cap, line height included.
      expect(pinnedTitleScale(2)).toBe(PINNED_TITLE_TEXT_CAP);
      expect(pinnedTitleScale(3.2)).toBe(PINNED_TITLE_TEXT_CAP);
      expect(pinnedTitleScale(Number.NaN)).toBe(1);
    });

    it('lowers the title scale only when the longest word would overflow the title row (#15973)', () => {
      // Short words stay at the 1.6 cap on a 390pt iPhone (269pt row) and Android with DEMO pill (245pt row).
      expect(pinnedTitleScaleForWidth(3.571, 'Saved guides and notes', 269)).toBe(PINNED_TITLE_TEXT_CAP);
      expect(pinnedTitleScaleForWidth(3.571, 'Guías y notas guardadas', 245)).toBe(PINNED_TITLE_TEXT_CAP);
      // Spanish "representantes" (14 letters) overflows 269pt at 1.6x, so it fits below 1.6x without dropping under 1x.
      const fitted = pinnedTitleScaleForWidth(3.571, 'Tus representantes electos', 269);
      expect(fitted).toBeLessThan(PINNED_TITLE_TEXT_CAP);
      expect(fitted).toBeGreaterThan(1);
      expect(14 * PINNED_TITLE_FONT_SIZE * fitted * 0.7).toBeLessThanOrEqual(269.01);
      // On a narrow 320pt row (199pt), the floor stays 1x.
      expect(pinnedTitleScaleForWidth(3.571, 'Tus representantes electos', 199)).toBe(1);
    });

    it('sizes one line by the text size, up to the cap', () => {
      expect(pinnedTitleLineEstimate(1)).toBe(28);
      expect(pinnedTitleLineEstimate(1.3)).toBeCloseTo(36.4);
      expect(pinnedTitleLineEstimate(3.1)).toBeCloseTo(28 * PINNED_TITLE_TEXT_CAP);
      expect(pinnedTitleLineEstimate(Number.NaN)).toBe(28);
      expect(pinnedTitleLineEstimate(0)).toBe(28);
    });

    it('starts the content below the whole row: the back band and the title', () => {
      for (const phone of phones) {
        const top = floatingControlTop(phone.safeTop, spacing.xs);
        const bandBottom = top + floatingControlHitHeight(phone.safeTop, top);
        // On a phone with a status bar, one or two lines at the default size
        // sit inside the back band; with no top inset at all a second line
        // runs below it and takes the row with it.
        if (phone.safeTop > 0) expect(pinnedTitleTop(top) + PINNED_TITLE_LINE_HEIGHT * 2).toBeLessThanOrEqual(bandBottom);
        for (const lines of [0, 1, 2]) {
          const titleHeight = PINNED_TITLE_LINE_HEIGHT * lines;
          const rowBottom = Math.max(bandBottom, lines ? pinnedTitleTop(top) + titleHeight : 0);
          expect(pinnedRowBottom(phone.safeTop, spacing.xs, titleHeight), phone.name).toBe(rowBottom);
          const inset = pinnedRowContentInset(phone.safeTop, spacing.xs, titleHeight);
          expect(inset, phone.name).toBe(rowBottom + PINNED_ROW_CONTENT_GAP);
          // The back target's tap band never reaches the first line of content.
          expect(inset).toBeGreaterThan(bandBottom);
          expect(inset).toBeGreaterThanOrEqual(contentStartInset(phone.safeTop));
        }
        // Two lines at the largest size push the content down with them.
        const tall = PINNED_TITLE_LINE_HEIGHT * 2 * PINNED_TITLE_TEXT_CAP;
        const titleBottom = pinnedTitleTop(top) + tall;
        expect(titleBottom).toBeGreaterThan(bandBottom);
        expect(pinnedRowContentInset(phone.safeTop, spacing.xs, tall)).toBe(titleBottom + PINNED_ROW_CONTENT_GAP);
      }
      // The page's numbers on the iPhone 17: a 56pt row under the status bar,
      // then 8pt, so content starts 64pt below the safe-area line.
      expect(pinnedRowContentInset(62, spacing.xs, PINNED_TITLE_LINE_HEIGHT)).toBe(62 + 64);
    });

    // Record #13103: under a pushed screen's one-line title the 16pt gap sat
    // below the back control's tap band, which paints nothing, so the first
    // line started 45pt under the title on every phone with a status bar.
    it('starts a pushed screen 16pt under its painted title, never under the back band', () => {
      for (const phone of phones) {
        const top = floatingControlTop(phone.safeTop, spacing.xs);
        const bandBottom = top + floatingControlHitHeight(phone.safeTop, top);
        for (const lines of [0, 1, 2]) {
          const titleHeight = PINNED_TITLE_LINE_HEIGHT * lines;
          const titleBottom = pinnedTitleTop(top) + titleHeight;
          const inset = pushedScreenContentInset(phone.safeTop, spacing.xs, titleHeight);
          expect(inset, phone.name).toBe(Math.max(contentStartInset(phone.safeTop), bandBottom, lines ? titleBottom + PINNED_ROW_CONTENT_GAP : 0));
          // The back target's tap band never reaches the first line of content.
          expect(inset, phone.name).toBeGreaterThanOrEqual(bandBottom);
          expect(inset, phone.name).toBeGreaterThanOrEqual(contentStartInset(phone.safeTop));
          if (lines) expect(inset - titleBottom, phone.name).toBeGreaterThanOrEqual(PINNED_ROW_CONTENT_GAP);
          // Never lower than the labelled-control line it replaced.
          expect(inset, phone.name).toBeLessThanOrEqual(pinnedRowContentInset(phone.safeTop, spacing.xs, titleHeight));
        }
        // Two lines at the largest size push the content down with them.
        const tall = PINNED_TITLE_LINE_HEIGHT * 2 * PINNED_TITLE_TEXT_CAP;
        expect(pushedScreenContentInset(phone.safeTop, spacing.xs, tall)).toBe(pinnedTitleTop(top) + tall + PINNED_ROW_CONTENT_GAP);
        // With a status bar, a one-line title now sits 29pt above the first line (was 45pt).
        if (phone.safeTop > 0) {
          const oneLine = pinnedTitleTop(top) + PINNED_TITLE_LINE_HEIGHT;
          expect(pushedScreenContentInset(phone.safeTop, spacing.xs, PINNED_TITLE_LINE_HEIGHT) - oneLine, phone.name).toBe(29);
          expect(pinnedRowContentInset(phone.safeTop, spacing.xs, PINNED_TITLE_LINE_HEIGHT) - oneLine, phone.name).toBe(45);
        }
      }
      // The iPhone 17: the back band ends 48pt below the safe-area line and the
      // content starts there, with or without a painted title (a channel).
      expect(pushedScreenContentInset(62, spacing.xs, PINNED_TITLE_LINE_HEIGHT)).toBe(62 + 48);
      expect(pushedScreenContentInset(62, spacing.xs, 0)).toBe(62 + 48);
    });
  });
});

// #12802 (owner window ruling of Dec 7, 2026, 7:27 PM ET): a short channel opens
// at its top; a thread whose newest message sits below the first screen opens at
// the newest message. No band comes back behind the top chrome (#9607).
describe('channel open position', () => {
  const viewportHeight = 844, contentTop = contentStartInset(47), bottomInset = 34;
  const firstScreenEnd = viewportHeight - bottomInset - contentTop;
  it('opens a short channel at its top', () => {
    expect(channelOpensAtNewest({ contentTop, threadBottom: 300, viewportHeight, bottomInset })).toBe(false);
    expect(channelOpensAtNewest({ contentTop, threadBottom: firstScreenEnd, viewportHeight, bottomInset })).toBe(false);
  });
  it('opens a longer thread at its newest message', () => {
    expect(channelOpensAtNewest({ contentTop, threadBottom: firstScreenEnd + 1, viewportHeight, bottomInset })).toBe(true);
    expect(channelOpensAtNewest({ contentTop, threadBottom: 4000, viewportHeight, bottomInset })).toBe(true);
  });
  // #12957: a newest message under the bottom system bar is not shown.
  it('does not count the strip under the bottom system bar as the first screen', () => {
    expect(channelOpensAtNewest({ contentTop, threadBottom: viewportHeight - contentTop - 10, viewportHeight, bottomInset })).toBe(true);
    expect(channelOpensAtNewest({ contentTop, threadBottom: viewportHeight - contentTop - 10, viewportHeight, bottomInset: 0 })).toBe(false);
  });
});

// BUG-UNIONGROUND-ANDROID-DEMO-PILL-LABEL-CLIPPED-AT-LARGEST-TEXT-20261219 (#14949).
describe('labelled DEMO pill text sizes on Android', () => {
  it('scales font and line height together and stops at the cap, inside the capsule', () => {
    expect(demoPillLabelSize(1)).toEqual({ fontSize: 12, lineHeight: 16 });
    expect(demoPillLabelSize(0.85)).toEqual({ fontSize: 12 * 0.85, lineHeight: 16 * 0.85 });
    for (const fontScale of [1.4, 2, 3.2]) {
      const size = demoPillLabelSize(fontScale);
      expect(size).toEqual({ fontSize: 12 * DEMO_PILL_LABEL_TEXT_CAP, lineHeight: 16 * DEMO_PILL_LABEL_TEXT_CAP });
      expect(size.lineHeight).toBeLessThan(FLOATING_CONTROL_SIZE);
    }
    expect(demoPillLabelSize(Number.NaN)).toEqual({ fontSize: 12, lineHeight: 16 });
  });
});
