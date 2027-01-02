import type { PropsWithChildren } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

/**
 * Safe areas of a page sheet itself, for content that pads by useSafeAreaInsets.
 * On an iPhone in portrait the sheet starts under the clock, so the window's top
 * inset left an empty band above Close; on the closed iPhone Duo the sheet's own
 * edge meets the clock and needs it (#14614).
 */
export function SheetSafeArea({ children }: PropsWithChildren) {
  return <SafeAreaProvider>{children}</SafeAreaProvider>;
}
