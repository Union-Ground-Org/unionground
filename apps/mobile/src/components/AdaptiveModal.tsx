import { Fragment, useContext, useLayoutEffect, useRef, useState } from 'react';
import { Modal as NativeModal, Platform, StyleSheet, View, useWindowDimensions, type ModalProps } from 'react-native';

import { AppCoverContext } from '../lib/appCover';
import { fontScaleLayoutKey } from '../lib/fontScaleRelayout';
import { useOnceWindowsClosed, useOpenWindow } from '../lib/openWindows';
import { useTheme } from '../theme/ThemeProvider';
import { NoKeyboardReveal } from './keyboardRevealContext';
import { pageSheetTop, SheetTopContext } from './sheetTop';

// A missing orientation mask defaults to portrait on iPhone, even when
// the screen presenting the modal can rotate. Android ignores this prop.
const orientations: ModalProps['supportedOrientations'] = ['portrait', 'portrait-upside-down', 'landscape'];

/**
 * Drawn over the page and inside every open window while the app is covered
 * (#16084), so that neither can be read or pressed even if the lock above them
 * failed to come.
 */
export function PlainCover() {
  const theme = useTheme();
  return <View testID="plain-cover" accessibilityViewIsModal style={[StyleSheet.absoluteFill, styles.plain, { backgroundColor: theme.background }]} />;
}

// A field in the modal is not the page's behind it, so its focus never moves
// that page (ScreenKeyboardReveal); a Screen inside the modal has its own.
export function Modal({ children, ...props }: ModalProps) {
  const cover = useContext(AppCoverContext);
  // Under the app lock an open window stays, with what was typed in it, and a
  // new one waits: an iPhone would bring it up over the lock.
  const up = useRef(false);
  const visible = props.visible !== false && (cover === 'none' || (cover === 'covered' && up.current));
  useLayoutEffect(() => { up.current = visible; }, [visible]);
  // Texts keep the frames they were measured with, so after a change of the text
  // size an iPhone cuts them off. What stands in an open window is mounted again
  // inside it; the window stays, and the state its owner holds with it.
  const { fontScale, width, height } = useWindowDimensions();
  const layoutKey = useOnceWindowsClosed(fontScaleLayoutKey(fontScale), useOpenWindow(visible));
  const covered = cover !== 'none';
  // The whole sheet is measured, not its content, which may share it.
  const pageSheet = Platform.OS === 'ios' && props.presentationStyle === 'pageSheet';
  const [sheet, setSheet] = useState<{ width: number; height: number } | null>(null);
  return <NativeModal supportedOrientations={orientations} {...props} visible={visible}>
    {pageSheet ? <View testID="page-sheet-frame" pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={(event) => setSheet(event.nativeEvent.layout)} /> : null}
    <View collapsable={false} style={styles.content} accessibilityElementsHidden={covered} importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}>
      <SheetTopContext.Provider value={pageSheet ? pageSheetTop({ width, height }, sheet) : 0}>
        <NoKeyboardReveal><Fragment key={Platform.OS === 'ios' ? layoutKey : 'content'}>{children}</Fragment></NoKeyboardReveal>
      </SheetTopContext.Provider>
    </View>
    {covered ? <PlainCover /> : null}
  </NativeModal>;
}

const styles = StyleSheet.create({ content: { flex: 1 }, plain: { zIndex: 100, elevation: 100 } });
