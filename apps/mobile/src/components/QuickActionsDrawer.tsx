import { Ionicons } from '@expo/vector-icons';
import { usePathname } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Animated, BackHandler, Easing, Keyboard, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { contentStartInset, quickActionsGestureBandTop, readHomeDrawerReveal, setCompassDrawerEngaged, useHomeDrawerShown } from '../lib/chrome';
import { pinnedRowContentInset } from '../lib/chromeGeometry';
import { compassPageForPath } from '../lib/compassPages';
import { forgetCompassVisits } from '../lib/compassVisit';
import { DRAWER_DRAG_IDLE_MS, DRAWER_SNAP_DEADLINE_MS, DRAWER_SNAP_MS, sideDrawerTarget, useDrawerRecoveryTimer } from '../lib/drawerRecovery';
import { nativeTabPath, quickActionsPathEligible, quickCaptureScope } from '../lib/quickActions';
import { overlayEdges, useReadingRegions, useSideTabs } from '../lib/readingRegions';
import { useReduceMotion } from '../lib/reduceMotion';
import { useTabRootExitBand } from '../lib/tabRootExitBand';
import { useHeldScreenScope } from '../lib/heldScreenScope';
import { haptics } from '../services/haptics';
import { useApp } from '../state/AppProvider';
import { useNativeUi } from '../lib/useNativeUi';
import { elevation, overlayDim } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, radii, spacing } from '../theme/tokens';
import { CompassPanel } from './CompassPanel';

const DRAWER_WIDTH_RATIO = 0.86;
const DRAWER_CARD_RADIUS = 28;
// This panel was the last shared surface still declaring a shadow
// by hand — `0 -8px 24px 18%` beside `shadowColor: theme.foreground` — which is
// the level-3 pass at three wrong numbers and a hue the ladder does not use.
// It takes the token instead, with the same rotation the Home carousel applies
// because this drawer also reveals from the side rather than rising upward.
const L3_EDGE_OFFSET = elevation.level3.shadowOffset?.height ?? 0;
// Android gesture navigation consumes horizontal drags that begin inside its
// ~28px system back band, so an arm zone of exactly that band left the drawer
// unreachable on the Pixel 10a. Android widens the zone past the system strip.
// The band is measured from the content's edge, not the window's: an iPhone
// Duo and an open Android foldable keep their tabs on that edge, and a band
// under them was almost out of reach.
const EDGE_PAN_WIDTH = Platform.select({ android: 64, default: 40 });
// The drag is a native pan (react-native-gesture-handler, as BottomSheet's).
// As a JavaScript responder it lost the finger to any list or tab bar that
// began to scroll: the panel never came, or came part of the way and went
// back. It claims sooner than a sideways scroller (about 10 pt) and gives up
// at once when the finger goes up or down, so lists scroll as before.
const SNAP_EASING = Easing.bezier(0.32, 0.72, 0, 1);
const EDGE_CLAIM = 8;
// The library takes a width with an edge and another edge together; its type
// names only one of the two.
type EdgeBand = { right: number; width: number };
const VERTICAL_GIVE_UP = 14;

export function QuickActionsDrawer({ children }: PropsWithChildren) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const { width, height } = useWindowDimensions();
  const { mode, previewHat, locked, privacyCovered, session, chapterMemberships, organizationID } = useApp();
  const { t } = useNativeUi();
  const active = (mode === 'preview' || mode === 'authenticated')
    && !locked
    && !privacyCovered
    && quickActionsPathEligible(pathname);
  const regions = useReadingRegions(width, height);
  const sideTabs = useSideTabs();
  // Compass opens from the right. Keep it on that surface of a book fold,
  // or above a horizontal fold, without moving the full-window scrim.
  const safe = overlayEdges({ width, height }, insets, regions,
    { x: width - insets.right, y: 0, width: 0, height: 0 });
  const drawerBottom = safe.bottom - insets.bottom;
  const drawerWidth = Math.min(width * DRAWER_WIDTH_RATIO, 400, width - safe.left - safe.right + insets.right);
  // The one content start line, like every other surface: the drawer no longer
  // reserves a band for the hat pill, which floats free of it now.
  // Under the store demo's labelled Exit demo the panel starts below that
  // control's 48pt tap band, as Screen and Home's drawers do, so Close Compass
  // never sits where a tap ends the demo (#11061; #11072).
  const exitBand = useTabRootExitBand();
  const topPad = exitBand ? pinnedRowContentInset(insets.top, spacing.xs, 0) : contentStartInset(insets.top);
  const captureScope = quickCaptureScope(
      mode,
      previewHat,
      session?.user.id ?? null,
      chapterMemberships.find((entry) => entry.selected)?.chapterID ?? null,
    );
  const scope = useHeldScreenScope(mode === 'booting', [session?.user.id], [mode, organizationID, captureScope]);

  // 0 = closed, 1 = fully open; the panel and scrim interpolate from this.
  const openAmount = useRef(new Animated.Value(0)).current;
  // How far the panel is out, kept by this file: the last drag position or the
  // side it rests on. The animated value runs on the native driver, and once it
  // has, a listener on it is not told of a drag's positions: on an iPhone Duo it
  // read 0 after a full drag, so every slow drag was sent back on release and
  // only a flick opened Compass.
  const known = useRef(0);
  const gestureStart = useRef(0);
  // The snap under way, to know where a finger catches the panel.
  const snapRun = useRef({ from: 0, to: 0, at: 0 });
  const dragging = useRef(false);
  const { clearRecovery, recoverAfter } = useDrawerRecoveryTimer();
  const [engaged, setEngaged] = useState(false);
  const [open, setOpen] = useState(false);
  const returnAfterCheck = useRef(false);
  const activeRef = useRef(active);
  const openRef = useRef(open);
  const drawerWidthRef = useRef(drawerWidth);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  // The Android back handler and the pan responder both capture a `snapTo`
  // from the render that registered them, so the setting has to be read
  // through a ref for a mid-session change to reach those paths without a
  // remount. The hook republishes on `reduceMotionChanged`, and the ref is
  // assigned on every render beside the other live values below.
  const reduceMotion = useReduceMotion();
  const reduceMotionRef = useRef(reduceMotion);
  activeRef.current = active;
  openRef.current = open;
  drawerWidthRef.current = drawerWidth;
  reduceMotionRef.current = reduceMotion;
  const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'other';
  // Bottom band reserved for the real platform tab bar, so an edge swipe never
  // steals native tab presses or keeps the removed capsule's dead zone alive.
  const tabBand = Math.max(0, height - quickActionsGestureBandTop(height, insets.bottom, platform, nativeTabPath(pathname) && !sideTabs));
  const edgeWidth = EDGE_PAN_WIDTH + safe.right;
  // Home's All features drawer owns the edge while it shows (#14101).
  const homeDrawerShown = useHomeDrawerShown();
  const page = useMemo(() => compassPageForPath(pathname), [pathname]);

  const stopSnap = useCallback(() => {
    clearRecovery();
    const previous = animation.current;
    // Invalidate the old snap before stop() can deliver its completion.
    animation.current = null;
    previous?.stop();
  }, [clearRecovery]);

  useEffect(() => {
    return () => {
      dragging.current = false;
      stopSnap();
    };
  }, [stopSnap]);

  useEffect(() => {
    if (active) {
      if (returnAfterCheck.current) {
        returnAfterCheck.current = false;
        openAmount.setValue(1); known.current = 1; setEngaged(true); setOpen(true);
      }
      return;
    }
    if (!engaged && !returnAfterCheck.current) return;
    // Dismiss and disarm immediately, including its hardware-back handler.
    // Only a temporary session/privacy check keeps the concealed draft owner
    // mounted; lock, sign-out and leaving eligible routes retire it.
    returnAfterCheck.current = !locked && (mode === 'booting' || (mode === 'authenticated' && privacyCovered)) && quickActionsPathEligible(pathname);
    // The route or session left drawer territory (lock cover, sign-out,
    // navigation to Home): dismiss immediately rather than animating.
    dragging.current = false;
    stopSnap();
    openAmount.setValue(0);
    known.current = 0;
    setEngaged(false);
    setOpen(false);
  }, [active, engaged, locked, mode, openAmount, pathname, privacyCovered, stopSnap]);

  // What a demo visitor asked is held in memory only and ends with the visit.
  const signedOut = mode === 'signedOut';
  useEffect(() => { if (signedOut) forgetCompassVisits(); }, [signedOut]);

  // The DEMO pill's tip hides while the panel is up (lib/chrome.ts).
  useEffect(() => {
    setCompassDrawerEngaged(active && engaged);
    return () => { setCompassDrawerEngaged(false); };
  }, [active, engaged]);

  // The resting state every snap path lands on, animated or not.
  const settle = useCallback((target: 0 | 1) => {
    known.current = target;
    if (target === 0) {
      setEngaged(false);
      setOpen(false);
    } else {
      setOpen(true);
    }
  }, []);

  // Stops a snap under way where it is. The native driver does not tell where
  // that is, so the snap's own curve says.
  const holdStill = useCallback(() => {
    if (animation.current) {
      const { from, to, at } = snapRun.current;
      known.current = from + (to - from) * SNAP_EASING(Math.min(1, (Date.now() - at) / DRAWER_SNAP_MS));
    }
    stopSnap();
  }, [stopSnap]);

  const snapTo = useCallback((target: 0 | 1) => {
    dragging.current = false;
    holdStill();
    // An opening snap mounts the panel it moves.
    if (target === 1) setEngaged(true);
    if (reduceMotionRef.current) {
      // Reduce Motion: the panel and scrim go straight to the resting value
      // instead of travelling for 360ms, and the same completion work runs so
      // gesture release, hardware back and programmatic open or close settle
      // exactly where the animated path leaves them.
      openAmount.setValue(target);
      settle(target);
      return;
    }
    snapRun.current = { from: known.current, to: target, at: Date.now() };
    const snap = Animated.timing(openAmount, {
      toValue: target,
      duration: DRAWER_SNAP_MS,
      easing: SNAP_EASING,
      useNativeDriver: true,
    });
    animation.current = snap;
    function finishSnap(finished: boolean) {
      if (animation.current !== snap) return;
      animation.current = null;
      clearRecovery();
      // Even an almost transparent scrim intercepts touches until it unmounts.
      if (!finished) openAmount.setValue(target);
      settle(target);
    }
    recoverAfter(DRAWER_SNAP_DEADLINE_MS, () => finishSnap(false));
    snap.start(({ finished }) => finishSnap(finished));
  }, [clearRecovery, holdStill, openAmount, recoverAfter, settle]);

  useEffect(() => {
    if (!engaged) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      snapTo(0);
      return true;
    });
    return () => subscription.remove();
  }, [engaged, snapTo]);

  const cancelDrag = useCallback(() => {
    if (!dragging.current) return;
    snapTo(known.current > 0.5 ? 1 : 0);
  }, [snapTo]);

  function close() {
    void haptics.select();
    snapTo(0);
  }

  const beginDrag = useCallback(() => {
    if (!activeRef.current) return;
    // A finger that catches a moving panel takes it from where it is.
    holdStill();
    dragging.current = true;
    gestureStart.current = known.current;
    setEngaged(true);
    Keyboard.dismiss();
    recoverAfter(DRAWER_DRAG_IDLE_MS, cancelDrag);
  }, [cancelDrag, holdStill, recoverAfter]);

  const drag = useCallback((translationX: number) => {
    if (!dragging.current) return;
    recoverAfter(DRAWER_DRAG_IDLE_MS, cancelDrag);
    known.current = Math.max(0, Math.min(1, gestureStart.current - translationX / drawerWidthRef.current));
    openAmount.setValue(known.current);
  }, [cancelDrag, openAmount, recoverAfter]);

  const endDrag = useCallback((velocityX: number) => {
    if (!dragging.current) return;
    const target = sideDrawerTarget(known.current, -velocityX, openRef.current);
    if (target === 1 && !openRef.current) void haptics.select();
    snapTo(target);
  }, [snapTo]);

  // Two pans on one set of callbacks: from the edge band while the panel is
  // closed, and from anywhere on the panel or the dimmed page while it is up.
  // Neither changes as a drag mounts the panel, which would end that drag.
  // A pan that never started, or lost to the other one, ends nothing.
  const sidePan = useMemo(() => () => {
    let started = false;
    return Gesture.Pan()
      .runOnJS(true)
      .failOffsetY([-VERTICAL_GIVE_UP, VERTICAL_GIVE_UP])
      .onStart(() => { started = true; beginDrag(); })
      .onUpdate((event) => { drag(event.translationX); })
      // A drag the system takes away also ends here, without success: Android's
      // back swipe starts in this strip, and its speed must not open Compass.
      .onEnd((event, success) => { if (success) endDrag(event.velocityX); else cancelDrag(); })
      .onFinalize((_event, success) => { if (started && !success) cancelDrag(); started = false; });
  }, [beginDrag, cancelDrag, drag, endDrag]);
  const edgePan = useMemo(() => sidePan()
    .activeOffsetX(-EDGE_CLAIM)
    .hitSlop({ right: 0, width: edgeWidth, bottom: -tabBand } as EdgeBand)
    .enabled(active && !open && !homeDrawerShown), [active, edgeWidth, homeDrawerShown, open, sidePan, tabBand]);
  // Both ways, so a finger can also catch the panel while it closes.
  const panelPan = useMemo(() => sidePan().activeOffsetX([-EDGE_CLAIM, EDGE_CLAIM]), [sidePan]);

  const translateX = openAmount.interpolate({ inputRange: [0, 1], outputRange: [drawerWidth, 0] });
  const scrimOpacity = openAmount.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });

  return (
    <GestureDetector gesture={edgePan}>
    <View collapsable={false} style={styles.fill}>
      <View
        style={styles.fill}
        accessibilityElementsHidden={engaged}
        importantForAccessibility={engaged ? 'no-hide-descendants' : 'auto'}
        accessibilityActions={active ? [{ name: 'magicTap', label: 'Open the Guide' }] : undefined}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName !== 'magicTap' || !activeRef.current) return;
          // As the edge gesture: never over Home's open All features (#14101).
          if (readHomeDrawerReveal() > 0) return;
          setEngaged(true);
          snapTo(1);
        }}
      >
        {children}
      </View>
      {engaged || returnAfterCheck.current ? (
        <GestureDetector gesture={panelPan}>
        <View collapsable={false} style={[StyleSheet.absoluteFill, !active || !engaged ? { display: 'none' } : null]} pointerEvents="box-none" accessibilityElementsHidden={!active || !engaged} importantForAccessibility={!active || !engaged ? 'no-hide-descendants' : 'auto'}>
          <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, { opacity: scrimOpacity }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Close the Guide')}
              onPress={close}
              style={styles.fill}
            />
          </Animated.View>
          <Animated.View
            accessibilityViewIsModal
            style={[
              styles.panel,
              {
                width: drawerWidth,
                right: safe.right - insets.right,
                top: safe.top - insets.top,
                bottom: drawerBottom,
                paddingRight: insets.right,
                backgroundColor: theme.background,
                borderColor: theme.border,
                transform: [{ translateX }],
              },
            ]}
          >
            <View style={styles.fill}>
              <PanelClose label={t('Close the Guide')} topPad={topPad} onPress={close} />
              <CompassPanel key={scope} inDrawer drawerBottom={Platform.OS === 'ios' || regions?.divisions.length ? drawerBottom : undefined}
                bottomSafeArea={insets.bottom} onRouteOut={close} origin={page?.origin ?? null} />
            </View>
          </Animated.View>
        </View>
        </GestureDetector>
      ) : null}
    </View>
    </GestureDetector>
  );
}

function PanelClose({ label, topPad, onPress }: { label: string; topPad: number; onPress: () => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.closeRow, { paddingTop: topPad }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={({ pressed }) => [styles.closeButton, { backgroundColor: theme.secondary, opacity: pressed ? 0.82 : 1 }]}
      >
        <Ionicons name="chevron-forward" size={20} color={theme.secondaryForeground} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrim: { backgroundColor: overlayDim },
  panel: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: DRAWER_CARD_RADIUS,
    borderBottomLeftRadius: DRAWER_CARD_RADIUS,
    borderLeftWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    ...elevation.level3,
    shadowOffset: { width: -L3_EDGE_OFFSET, height: 0 },
  },
  closeRow: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xs, alignItems: 'flex-start' },
  closeButton: {
    width: minimumTouchTarget,
    height: minimumTouchTarget,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
