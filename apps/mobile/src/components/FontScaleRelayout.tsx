import { Fragment, type PropsWithChildren } from 'react';
import { Platform, useWindowDimensions } from 'react-native';

import { fontScaleLayoutKey } from '../lib/fontScaleRelayout';
import { useOnceWindowsClosed } from '../lib/openWindows';

/**
 * On iPhone, mounts its children again when the system text size changes, so every text
 * under it is measured at the size it is drawn at
 * (BUG-UG-NATIVE-HOME-ACCESSIBILITY-TEXT-CLIPPED-20261103, the reason
 * is in src/lib/fontScaleRelayout.ts). A keyed Fragment adds no view, so the
 * parent's gap and padding still apply to the children directly. State held
 * by the screen that renders this survives; state inside the children resets
 * once, at the moment the text size changes or once an open window closes.
 * Android invalidates individual text measurements in ReadingRegionsProvider
 * instead: replacing this subtree would also discard fields and windows.
 */
export function FontScaleRelayout({ children }: PropsWithChildren) {
  const { fontScale } = useWindowDimensions();
  const layoutKey = useOnceWindowsClosed(fontScaleLayoutKey(fontScale));
  if (Platform.OS === 'android') return <>{children}</>;
  return <Fragment key={layoutKey}>{children}</Fragment>;
}
