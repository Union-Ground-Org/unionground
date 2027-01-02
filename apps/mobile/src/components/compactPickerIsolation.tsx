// #14235 (iOS, opted-in callers only): the field keeps an inert slot where today's inline picker
// sits (so the page and its actions keep today's layout) and measures that slot's window rect; this
// shows the live picker in a transparent Modal at that rect over a full-window backdrop, so the tap
// that dismisses the system popover lands on this Modal, never on the screen beneath.
// The safe-area insets come from the caller, so this module stays free of native safe-area imports.
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Modal } from './AdaptiveModal';
import { overlayEdges, useReadingRegions } from '../lib/readingRegions';

export type WindowRect = { x: number; y: number; width: number; height: number };
export const validRect = (r: WindowRect | null | undefined): r is WindowRect =>
  !!r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0;

// Exactly over the inert inline copy; only when that copy is outside the visible window (a field at
// the very bottom) is it moved the least distance needed to stay inside the window and safe area.
export function anchorWithin(r: WindowRect, windowHeight: number, insets: PickerInsets, windowWidth = Infinity) {
  const max = windowHeight - insets.bottom - r.height;
  const top = Math.max(insets.top, Math.min(r.y, max));
  const start = insets.left ?? 0;
  const end = windowWidth - (insets.right ?? 0);
  const width = Math.min(r.width, Math.max(0, end - start));
  const left = Math.max(start, Math.min(r.x, end - width));
  return { top, left, width, moved: top !== r.y || left !== r.x };
}

export type PickerInsets = { top: number; bottom: number; left?: number; right?: number };

export function CompactPickerIsolation({ rect, insets, onBackdrop, onClosed, children }: {
  rect: WindowRect | null; insets: PickerInsets; onBackdrop: () => void; onClosed?: () => void; children: ReactNode;
}) {
  const window = useWindowDimensions();
  const regions = useReadingRegions(window.width, window.height);
  const visible = validRect(rect);
  const anchor = visible ? anchorWithin(rect, window.height, overlayEdges(window, insets, regions, rect), window.width) : null;
  // Mounted with visible={…} so iOS reports the end of its dismissal (onDismiss): focus goes back to
  // the field only after the Modal is gone (the #13754 lesson), with no timer.
  return (
    <Modal transparent visible={visible} animationType="none" onRequestClose={onBackdrop} onDismiss={onClosed}>
      <Pressable testID="compact-picker-backdrop" accessible={false} accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill} onPress={onBackdrop} />
      {anchor ? <View testID="compact-picker-anchor" accessibilityViewIsModal
        style={{ position: 'absolute', top: anchor.top, left: anchor.left, width: anchor.width }}>{children}</View> : null}
    </Modal>
  );
}
