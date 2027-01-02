import { createContext, createElement as h, Fragment, type PropsWithChildren } from 'react';
import { View } from 'react-native';

// react-native-safe-area-context ships untranspiled Flow source the test graph
// cannot parse. Screen tests that render a screen without mocking it per file
// (for example the events desk, which now reaches the #14589 check-in station)
// get zero insets from this stand-in (vitest.config.mts alias); a per-file
// vi.mock still replaces it.
const zero = { top: 0, right: 0, bottom: 0, left: 0 };
export const initialWindowMetrics = { insets: zero, frame: { x: 0, y: 0, width: 390, height: 844 } };
export const SafeAreaInsetsContext = createContext(zero);
export function useSafeAreaInsets() { return zero; }
export function SafeAreaProvider({ children }: PropsWithChildren) { return h(Fragment, null, children); }
export function SafeAreaView({ children, ...props }: PropsWithChildren<Record<string, unknown>>) { return h(View, props, children); }
