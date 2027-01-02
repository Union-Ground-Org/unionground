import { useEffect, useLayoutEffect, useState, type PropsWithChildren } from 'react';
import { AppState, Keyboard, Platform } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';

import { Modal } from './AdaptiveModal';

/**
 * The place of the app lock and the privacy cover (#16084). An iPhone refuses a
 * second window while one is open and is not asked again, so there the cover is
 * no window: it lies over the whole screen, open windows, date pickers and the
 * system's own sheets included, and nothing under it has to close. Android puts
 * a new window over every other one.
 */
export function AppCoverLayer({ shown, children }: PropsWithChildren<{ shown: boolean }>) {
  // The keyboard stands above every layer of the app.
  useLayoutEffect(() => { if (shown) Keyboard.dismiss(); }, [shown]);
  // Behind a full-screen window the page has no window of its own, and a layer
  // that first comes while the app is in the background finds none to lie on.
  // It is laid anew each time the app is in front again.
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') setTurn((last) => last + 1); });
    return () => subscription.remove();
  }, []);
  if (Platform.OS === 'ios') return shown ? <FullWindowOverlay key={turn} unstable_accessibilityContainerViewIsModal>{children}</FullWindowOverlay> : null;
  return <Modal visible={shown} animationType="none" presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent>{children}</Modal>;
}
