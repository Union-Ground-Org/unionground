import { Ionicons } from '@expo/vector-icons';
import { usePathname } from 'expo-router';
import { useLayoutEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FLOATING_CONTROL_GUTTER, FLOATING_CONTROL_HIT_WIDTH, FLOATING_CONTROL_SIZE, floatingControlHitHeight, floatingControlTop, useDockSuppressed } from '../lib/chrome';
import { COMPACT_DEMO_LABEL_TEXT_CAP, compactDemoPillGrows, compactDemoPillWidth, hatMenuBottomInset, hatPillPlacementForPath } from '../lib/chromeGeometry';
import { pinnedHeaderLayout } from '../lib/pinnedHeaderOrder';
import { overlayEdges, useReadingRegions, useSideTabs } from '../lib/readingRegions';
import { ANDROID_RAIL_WIDTH } from '../lib/sideTabTools';
import { openedPath } from '../lib/openedEdge';
import { nativeTabPath } from '../lib/quickActions';
import { storeDemoText } from '../lib/storeDemoCopy';
import { useApp } from '../state/AppProvider';
import { elevation } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { Body, useOutcomeAnnouncement } from './ui';

import { typeface } from '../theme/typeface';
// Exit demo where the DEMO pill is not drawn (#8680): session recovery, an unavailable or
// locked session, the session check cover. It needs no role, no session and
// no SAMPLE server: Exit demo bounds the sign-out, removes the demo session
// from this phone and restarts on the Production sign-in
// (lib/storeDemo endStoreDemo). `floating` sits over the screen where the
// pill would; `inline` sits in a cover's own column of actions.
//
// UX-UNIONGROUND-NATIVE-STORE-DEMO-EXIT-PILL-COVERS-THE-SAVED-GUIDES-TITLE-20261130:
// floating, it takes the role pill's own slot. A pushed screen (Saved guides
// and notes, the legal pages, any screen beside Back) keeps the right gutter's
// column clear for the compact role capsule, and its title runs to the
// left of it, so there Exit demo is that compact capsule: DEMO and an exit
// glyph, named Exit demo to a screen reader. The labelled pill, centred over
// the title row, covered the middle of the title ("Saved g…tes").
export function StoreDemoExit({ placement }: { placement: 'floating' | 'inline' }) {
  const { storeDemo } = useApp();
  const pathname = usePathname();
  const homeDrawerOpen = useDockSuppressed();
  // The drawer has its own exit. Retire the old retry line with the
  // control, including when the floating slot moves to another route.
  if (!storeDemo || (placement === 'floating' && homeDrawerOpen && pathname === '/home')) return null;
  return <VisibleExit key={placement === 'floating' ? pathname : placement} placement={placement} pathname={pathname} />;
}

function VisibleExit({ placement, pathname }: { placement: 'floating' | 'inline'; pathname: string }) {
  const { exitStoreDemo, storeDemoExitBusy, memberLanguage } = useApp();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const regions = useReadingRegions(width, height);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [failed, setFailed] = useState(false);
  const compact = placement === 'floating' && hatPillPlacementForPath(pathname) === 'pinned-trailing';
  // Ledger 1835 & 1840: on Android above the default text size, widen the
  // compact Exit demo capsule so "DEMO" + exit glyph stay legible without
  // Android's uncontrolled shrink-to-fit. Pushed screen titles reserve this
  // width in the same render via CompactDemoPillProvider in _layout.
  const compactGrows = compact && compactDemoPillGrows(fontScale, Platform.OS);
  const compactWidth = compactDemoPillWidth(fontScale, Platform.OS);
  // Across an open phone's fold the floating control sits in one pane, the
  // one the role pill uses (HatSwitcher), never on the fold.
  // Without a fold it keeps the window's full width.
  const sideTabs = useSideTabs() && (nativeTabPath(pathname) || openedPath(pathname));
  const rail = sideTabs && Platform.OS === 'android' ? ANDROID_RAIL_WIDTH : 0;
  const paneEdges = placement === 'floating' && (regions?.divisions.length || rail)
    ? overlayEdges({ width, height }, insets, regions, compact ? { x: width - insets.right, y: insets.top, width: 0, height: 0 } : null)
    : null;
  const sideEdges = paneEdges ? { left: paneEdges.left, right: paneEdges.right + rail } : null;
  const paneWidth = width - (sideEdges?.left ?? 0) - (sideEdges?.right ?? 0);
  const t = storeDemoText(memberLanguage);
  const failure = failed ? t('The demo could not close. Try again.') : null;
  useOutcomeAnnouncement(failure);
  // Floating busy text uses the compact verb ("DEMO · Closing…" / "DEMO · Cerrando…")
  // so Spanish fits inside 270pt at 320pt / 2.0x; accessibilityHint preserves
  // the full busy meaning ("Closing the demo…" / "Cerrando la demostración…").
  const floatingLabel = t(storeDemoExitBusy ? 'Closing…' : 'Exit demo');
  const inlineLabel = t(storeDemoExitBusy ? 'Closing the demo…' : 'Exit demo');
  const control = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('Exit demo')}
      accessibilityHint={t(storeDemoExitBusy ? 'Closing the demo…' : 'Returns to the Union Ground sign-in.')}
      accessibilityState={{ disabled: storeDemoExitBusy, busy: storeDemoExitBusy }}
      disabled={storeDemoExitBusy}
      testID="store-demo-exit"
      onPress={() => {
        setFailed(false);
        void exitStoreDemo(() => mounted.current).catch(() => setFailed(true));
      }}
      style={({ pressed }) => placement === 'inline'
        ? [styles.pill, { backgroundColor: theme.card, borderColor: theme.border, opacity: pressed ? 0.82 : 1 }]
        : [compact ? [styles.compactTarget, { width: compactWidth }] : styles.labelledTarget, { opacity: pressed ? 0.82 : 1 }]}
    >
      {compact ? (
        <View style={[styles.capsule, styles.compactCapsule, { width: compactWidth, backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text key={compactGrows ? `demo-exit-${fontScale}` : 'demo-exit'} adjustsFontSizeToFit={!compactGrows} maxFontSizeMultiplier={COMPACT_DEMO_LABEL_TEXT_CAP} minimumFontScale={0.8} numberOfLines={1} style={[styles.compactLabel, { color: theme.foreground }]}>
            DEMO <Ionicons name={storeDemoExitBusy ? 'hourglass-outline' : 'exit-outline'} size={11} color={theme.destructive} />
          </Text>
        </View>
      ) : placement === 'floating' ? (
        <View style={[styles.capsule, styles.labelledCapsule, { backgroundColor: theme.card, borderColor: theme.border, maxWidth: paneWidth - 2 * FLOATING_CONTROL_GUTTER }]}>
          <Text maxFontSizeMultiplier={1.4} numberOfLines={1} style={[styles.labelledText, { color: theme.foreground }]}>
            DEMO · <Text style={{ color: theme.destructive }}>{floatingLabel}</Text>
          </Text>
        </View>
      ) : (
        <Text maxFontSizeMultiplier={1.4} style={[styles.label, { color: theme.foreground }]}>
          DEMO · <Text style={{ color: theme.destructive }}>{inlineLabel}</Text>
        </Text>
      )}
    </Pressable>
  );
  const notice = failure ? (
    <Body accessibilityRole="alert" style={{ color: theme.destructive, textAlign: 'center' }}>{failure}</Body>
  ) : null;
  // Inline in a cover, it closes the cover's column above the home indicator.
  if (placement === 'inline') return <View style={[styles.inline, { marginBottom: insets.bottom + spacing.md }]}>{control}{notice}</View>;
  // Only the 26pt capsule paints. The 48pt tap area also covers the
  // transparent strip below it. At rest, tab roots start content below the
  // target and pushed screens place the title to the left of the compact capsule.
  const controlTop = floatingControlTop(insets.top, spacing.xs);
  const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'other';
  return (
    <>
      <View pointerEvents="box-none" style={[styles.anchor, sideEdges, compact ? styles.anchorTrailing : null, { top: controlTop, height: floatingControlHitHeight(insets.top, controlTop) }]}>
        {control}
      </View>
      {/* The failure line sits at the foot of the screen, above the tab bar
          on a tab root, so it never lands on the title row the way it did
          hanging under the old centred pill. */}
      {notice ? (
        <View
          pointerEvents="box-none"
          style={[styles.noticeHost, { bottom: hatMenuBottomInset(insets.bottom, platform, nativeTabPath(pathname) && !sideTabs) + spacing.md }]}
        >
          <View style={[styles.noticeCard, { backgroundColor: theme.card, borderColor: theme.border }]}>{notice}</View>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  noticeHost: { position: 'absolute', left: spacing.lg, right: spacing.lg, alignItems: 'center', zIndex: 20 },
  noticeCard: { borderWidth: 1, borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, ...elevation.level2 },
  anchor: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 20 },
  anchorTrailing: { alignItems: 'flex-end', paddingRight: pinnedHeaderLayout.trailingInset },
  labelledTarget: { flex: 1, alignItems: 'center', justifyContent: 'flex-start' },
  compactTarget: { flex: 1, width: FLOATING_CONTROL_HIT_WIDTH, alignItems: 'center', justifyContent: 'flex-start' },
  capsule: {
    height: FLOATING_CONTROL_SIZE,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.level2,
  },
  compactCapsule: { width: FLOATING_CONTROL_HIT_WIDTH, paddingHorizontal: spacing.xs },
  labelledCapsule: { minWidth: 140, paddingHorizontal: spacing.md },
  compactLabel: { fontSize: 11, lineHeight: 15, ...typeface.controlStrong },
  // The labelled role pill's type (HatSwitcher pillLabel).
  labelledText: { flexShrink: 1, fontSize: 12, lineHeight: 16, ...typeface.controlStrong, letterSpacing: 0.25 },
  inline: { alignItems: 'center', gap: spacing.xs, marginTop: spacing.md },
  pill: {
    minHeight: minimumTouchTarget,
    maxWidth: '100%',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { flexShrink: 1, textAlign: 'center', fontSize: 15, lineHeight: 20, ...typeface.control },
});
