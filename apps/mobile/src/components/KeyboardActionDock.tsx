import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PropsWithChildren, type ReactNode } from 'react';
import { Keyboard, ScrollView, StyleSheet, useWindowDimensions, View, type KeyboardEvent, type StyleProp, type ViewStyle } from 'react-native';

import { TextScaleContext } from '../lib/textScale';
import { elevation } from '../theme/elevation';
import { DockContext, useKeyboardDock, type DockContent, type DockEvent, type KeyboardDock } from './keyboardDockContext';
import type { RevealBlock } from './keyboardRevealBlocks';
import { useTheme } from '../theme/ThemeProvider';
import { minimumTouchTarget, spacing } from '../theme/tokens';
import { REVEAL_FIELD_KEPT } from './keyboardRevealBlocks';
import { KEYBOARD_REVEAL_MARGIN } from './ScreenKeyboardReveal';
import { useSheetTop } from './sheetTop';

// UX-UNIONGROUND-NATIVE-LARGEST-TEXT-SHORT-IPHONE-ACTION-STAYS-UNDER-KEYBOARD-20261130:
// lifting the page (keyboardRevealBlocks) clears a field's buttons from the
// keyboard at every size but the extreme one: at the largest text size on a
// short iPhone (or Android's largest scale on a small phone), a near-limit
// counter and two-line buttons are taller than the room above the keyboard,
// and Member support's notes carry three stacked actions. Then the block's
// actions show once more in a slim row docked on the keyboard's top edge,
// drawn by Screen above the page, while the page keeps the field's last rows
// in view above the dock. Actions that do not fit side by side stand one
// under the other: until December 31, 2026 the row scrolled sideways with no
// sign of it, and at the largest text Member support's "Alert a Steward now"
// was wholly off the screen on an iPhone 15 Plus. While docked, the block hides
// its own copies of those actions from VoiceOver and TalkBack, so each is
// announced once.

// The most a docked notice may take: the room between the page's top line and
// the keyboard, less the focused field's kept rows, the page's clearance and
// the dock's padding and action row. At least one touch row, so the start of
// the notice always shows and the rest scrolls.
export function noticeRoom(keyboardTop: number, minTop: number, rowHeight: number): number {
  const room = keyboardTop - minTop - REVEAL_FIELD_KEPT - KEYBOARD_REVEAL_MARGIN - spacing.sm * 3 - rowHeight;
  return Math.max(minimumTouchTarget, room);
}

// The most the docked actions may take, beside the same kept rows and, when a
// notice stands above them, `kept` of that notice.
export function actionsRoom(keyboardTop: number, minTop: number, kept: number): number {
  const notice = kept > 0 ? kept + spacing.sm : 0;
  return Math.max(minimumTouchTarget, keyboardTop - minTop - REVEAL_FIELD_KEPT - KEYBOARD_REVEAL_MARGIN - spacing.sm * 2 - notice);
}

// How far the docked labels grow with the phone's text size. The first that
// lets every action stand in the room is used; the page keeps its full size.
export const DOCK_TEXT_LIMITS: readonly number[] = [2, 1.5, 1.25, 1];

export function smallerDockText(limit: number, fontScale: number): number | null {
  return DOCK_TEXT_LIMITS.find((next) => next < Math.min(limit, fontScale)) ?? null;
}

// At the ordinary text size there is nothing smaller to draw, so a last button
// may take the clearance under the typed field and a sliver of its padding:
// never its words.
const dockSpare = () => KEYBOARD_REVEAL_MARGIN + spacing.xs;

// The docked actions, in the page's own order. Their text only ever gets
// smaller while they are docked, so a button never moves back under a finger.
function DockedRow({ keyboardTop, minTop, hasNotice, children }: PropsWithChildren<{ keyboardTop: number; minTop: number; hasNotice: boolean }>) {
  const { fontScale } = useWindowDimensions();
  const [limit, setLimit] = useState(DOCK_TEXT_LIMITS[0]!);
  // The height the actions took, and the text limit they were drawn at then.
  const [drawn, setDrawn] = useState({ height: 0, limit: 0 });
  // The labels give way before the notice has less than two touch rows.
  const wanted = actionsRoom(keyboardTop, minTop, hasNotice ? minimumTouchTarget * 2 : 0);
  useEffect(() => {
    const next = drawn.limit === limit && drawn.height > wanted ? smallerDockText(limit, fontScale) : null;
    if (next !== null) setLimit(next);
  }, [drawn, fontScale, limit, wanted]);
  return (
    <ScrollView
      testID="keyboard-action-dock-actions"
      keyboardShouldPersistTaps="always"
      persistentScrollbar
      style={{ maxHeight: actionsRoom(keyboardTop, minTop, hasNotice ? minimumTouchTarget : 0) + dockSpare() }}
      contentContainerStyle={styles.row}
      onContentSizeChange={(_width, height) => setDrawn({ height, limit })}
    >
      {/* Drawn at its own sizes, as useWordFit does: React Native's text
          measure leaves maxFontSizeMultiplier out of its cache. */}
      <TextScaleContext.Provider value={limit < fontScale ? limit : null}>{children}</TextScaleContext.Provider>
    </ScrollView>
  );
}

// The keyboard's top edge where the page's own frames are measured (from the
// sheet's top inside a page sheet), or null while it is down.
function useKeyboardTop(): number | null {
  const [top, setTop] = useState<number | null>(null);
  const sheetTop = useSheetTop();
  useEffect(() => {
    const record = (event: KeyboardEvent) => setTop(event.endCoordinates.screenY);
    const subscriptions = [
      Keyboard.addListener('keyboardDidShow', record),
      Keyboard.addListener('keyboardDidChangeFrame', record),
      Keyboard.addListener('keyboardDidHide', () => setTop(null)),
    ];
    return () => { for (const subscription of subscriptions) subscription.remove(); };
  }, []);
  return top === null ? null : top - sheetTop;
}

// Screen wraps its scene in this: it provides the dock to the page and draws
// the docked row on the keyboard's top edge.
// `minTop` is the page's content start line in the window (Screen's top
// padding): the dock's notice never grows past the room between that line,
// the focused field's kept rows and the action row.
export function KeyboardDockHost({ minTop = 0, children }: PropsWithChildren<{ minTop?: number }>) {
  const theme = useTheme();
  const [rowHeight, setRowHeight] = useState(minimumTouchTarget);
  const [docked, setDocked] = useState<{ owner: object; turn: number; content: DockContent } | null>(null);
  const heightRef = useRef(0);
  const listeners = useRef(new Set<(event: DockEvent) => void>());
  const frame = useRef<View>(null);
  const [frameBottom, setFrameBottom] = useState<number | null>(null);
  const keyboardTop = useKeyboardTop();
  const show = useCallback((owner: object, content: DockContent | null) => {
    setDocked((current) => {
      if (content === null) return current?.owner === owner ? null : current;
      return { owner, turn: !current ? 0 : current.owner === owner ? current.turn : current.turn + 1, content };
    });
  }, []);
  const subscribe = useCallback((listener: (event: DockEvent) => void) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);
  const dock = useMemo<KeyboardDock>(() => ({ show, heightRef, subscribe }), [show, subscribe]);
  const measureFrame = () => frame.current?.measureInWindow((_x, y, _width, height) => setFrameBottom(y + height));
  const visible = docked !== null && keyboardTop !== null;
  useEffect(() => {
    if (visible) return;
    heightRef.current = 0;
  }, [visible]);
  // The keyboard went down: a docked block gives its actions back to the
  // page, though its field may keep focus (Android Back).
  const keyboardWasUp = useRef(false);
  useEffect(() => {
    if (keyboardTop !== null) {
      keyboardWasUp.current = true;
      return;
    }
    if (!keyboardWasUp.current) return;
    keyboardWasUp.current = false;
    for (const listener of listeners.current) listener('hidden');
  }, [keyboardTop]);
  return (
    <DockContext.Provider value={dock}>
      {children}
      <View ref={frame} collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill} onLayout={measureFrame}>
        {visible ? (
          <View
            testID="keyboard-action-dock"
            onLayout={(event) => {
              heightRef.current = event.nativeEvent.layout.height;
              for (const listener of listeners.current) listener('height');
            }}
            style={[
              styles.dock,
              elevation.level2,
              { bottom: Math.max(0, (frameBottom ?? keyboardTop) - keyboardTop), backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            {/* A long notice (a refusal or a warning in Spanish at the largest
                text) scrolls within the room left above the keyboard, so it
                never covers the focused field, and the actions stay pinned
                under it (pull request 11098). */}
            {docked.content.notice ? (
              <ScrollView testID="keyboard-action-dock-notice" keyboardShouldPersistTaps="always" style={{ maxHeight: noticeRoom(keyboardTop, minTop, rowHeight) }} contentContainerStyle={styles.notice}>
                {docked.content.notice}
              </ScrollView>
            ) : null}
            <View onLayout={(event) => setRowHeight(event.nativeEvent.layout.height)}>
              {/* Another block's actions start again at the largest text that fits. */}
              <DockedRow key={docked.turn} keyboardTop={keyboardTop} minTop={minTop} hasNotice={Boolean(docked.content.notice)}>
                {docked.content.actions}
              </DockedRow>
            </View>
          </View>
        ) : null}
      </View>
    </DockContext.Provider>
  );
}

// A block whose buttons cannot clear the keyboard renders its actions here.
// They show on the keyboard's top edge while `docked` is true.
// `notice` goes above the actions in the dock; the block hides its page copy
// while docked, as it does its actions.
export function DockedActions({ docked, notice, children }: PropsWithChildren<{ docked: boolean; notice?: ReactNode }>) {
  const dock = useKeyboardDock();
  const owner = useRef({}).current;
  useLayoutEffect(() => {
    dock.show(owner, docked ? { actions: children, notice } : null);
  });
  useEffect(() => () => dock.show(owner, null), [dock, owner]);
  return null;
}

// A block's actions as the page shows them, and docked on the keyboard while
// the block is docked; the page's copy is hidden from screen readers then.
export function ActionsWithDock({ reveal, style, notice, children }: PropsWithChildren<{
  reveal: Pick<RevealBlock, 'docked' | 'hiddenWhileDocked'>;
  style?: StyleProp<ViewStyle>;
  notice?: ReactNode;
}>) {
  return <>
    <View {...reveal.hiddenWhileDocked} style={style}>{children}</View>
    <DockedActions docked={reveal.docked} notice={notice}>{children}</DockedActions>
  </>;
}

const styles = StyleSheet.create({
  dock: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: spacing.sm,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg },
  notice: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
});
