import { createContext } from 'react';
import type { ViewStyle } from 'react-native';

import { defaultThemeKey, resolveTheme } from './tokens';

// Focus ring specification (record #14602; docs/contracts/standards-index.md section 2.4):
//   - Single solid ring, 3dp wide with a 2dp outside offset, on light
//     surfaces and dark bands alike, with no halo.
//   - Dark-band gold is #F2C879 (--sg-light-accent-on-dark).
//   - On light surfaces, follows the active theme's ring colour
//     (theme.ring), Union green #0E4034 by default.
export const FOCUS_RING_WIDTH = 3;
export const FOCUS_RING_OFFSET = 2;
export const FOCUS_RING_STYLE: 'solid' = 'solid';
export const FOCUS_RING_DARK_COLOR = resolveTheme(defaultThemeKey).accent;
export const DEFAULT_FOCUS_RING_COLOR = resolveTheme(defaultThemeKey).ring;

export type FocusRingSurface = 'light' | 'dark';

/** Active theme ring colour on light surfaces; ThemeProvider supplies tokens.ring. */
export const FocusRingColorContext = createContext<string>(DEFAULT_FOCUS_RING_COLOR);

/** Whether controls inside sit on a light surface or a dark/pine band. */
export const FocusRingSurfaceContext = createContext<FocusRingSurface>('light');

/** Focus lifecycle of a PressableScale so resting controls stay untouched. */
export type FocusRingState = 'idle' | 'focused' | 'blurred';

// React Native 0.86's BaseViewManagerDelegate turns an omitted outlineWidth
// into Float.NaN rather than 0, which OutlineDrawable.draw (`outlineWidth == 0f`)
// does not skip. Once a control has been focused, clear it explicitly with zero
// width and a transparent colour instead of removing the prop.
const CLEARED_FOCUS_RING: ViewStyle = { outlineWidth: 0, outlineColor: 'transparent' };

export function focusRingColor(surface: FocusRingSurface, themeRing: string): string {
  return surface === 'dark' ? FOCUS_RING_DARK_COLOR : themeRing;
}

/**
 * Returns the Android keyboard focus ring style for a control, or null when
 * untouched or on iOS (which draws its own Full Keyboard Access ring).
 */
export function focusRingStyle(
  platformOS: string,
  state: FocusRingState,
  disabled: boolean,
  surface: FocusRingSurface,
  themeRing: string,
): ViewStyle | null {
  if (platformOS !== 'android' || state === 'idle') return null;
  if (state === 'focused' && !disabled) {
    return {
      outlineWidth: FOCUS_RING_WIDTH,
      outlineOffset: FOCUS_RING_OFFSET,
      outlineStyle: FOCUS_RING_STYLE,
      outlineColor: focusRingColor(surface, themeRing),
    };
  }
  return CLEARED_FOCUS_RING;
}
