import { usePathname } from 'expo-router';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Animated, StyleSheet } from 'react-native';

import {
  HAT_SWITCH_COVER_FADE_MS,
  HAT_SWITCH_COVER_LIMIT_MS,
  endHatSwitchCover,
  hatSwitchArrived,
  type useHatSwitchCover,
} from '../lib/hatSwitchCover';
import { useReduceMotion } from '../lib/reduceMotion';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme/ThemeProvider';
import { ReadingPanes } from './ReadingPanes';
import { RoleSwitchStatus } from './RoleSwitchStatus';

// Record 12805 (motion-ios-021, motion-ios-022, motion-ios-027): while a demo
// role switch runs, this cover says which role is opening and hides the
// signed-out screen, the demo wait, the empty frame and the placeholder Home
// the switch passes through. Once the new role's Home has its data it lifts
// with one short fade (at once under Reduce Motion). It is a loading
// indicator, not decoration: it shows only during the wait and takes the
// wait's touches.
export function RoleSwitchCover({ active, shown, dismiss }: ReturnType<typeof useHatSwitchCover>) {
  const { sampleHat, session, dashboard, privacyCovered } = useApp();
  const pathname = usePathname();
  const reduceMotion = useReduceMotion();
  const theme = useTheme();
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!active) return undefined;
    const limit = setTimeout(() => endHatSwitchCover(active), HAT_SWITCH_COVER_LIMIT_MS);
    return () => clearTimeout(limit);
  }, [active]);

  const arrived = active !== null && hatSwitchArrived(active.target, {
    sampleHat, pathname,
    dashboardReady: session !== null && dashboard?.member.id === session.user.id,
    sessionCheckShowing: privacyCovered,
  });
  useEffect(() => {
    if (!arrived) return undefined;
    // Two frames after Home has drawn with its data, so the cover never lifts
    // onto a half-drawn page.
    let frame = 0;
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => endHatSwitchCover(active)); });
    return () => cancelAnimationFrame(frame);
  }, [arrived, active]);

  useLayoutEffect(() => {
    if (active) {
      opacity.setValue(1);
      return undefined;
    }
    if (!shown) return undefined;
    if (reduceMotion) {
      dismiss(shown);
      return undefined;
    }
    // stop() can deliver its completion synchronously or much later, even
    // after another switch to the same role has started.
    let cancelled = false;
    const fade = Animated.timing(opacity, { toValue: 0, duration: HAT_SWITCH_COVER_FADE_MS, useNativeDriver: true });
    fade.start(() => { if (!cancelled) dismiss(shown); });
    return () => { cancelled = true; fade.stop(); };
  }, [active, shown, reduceMotion, opacity, dismiss]);

  if (!shown) return null;
  return (
    <Animated.View
      testID="role-switch-cover"
      accessibilityViewIsModal
      pointerEvents={active ? 'auto' : 'none'}
      style={[StyleSheet.absoluteFill, styles.cover, { backgroundColor: theme.background, opacity }]}
    >
      {/* In one pane, so an iPhone Duo's fold never splits the line. */}
      <ReadingPanes list={null}><RoleSwitchStatus label={shown.label} /></ReadingPanes>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cover: { zIndex: 50, elevation: 50 },
});
