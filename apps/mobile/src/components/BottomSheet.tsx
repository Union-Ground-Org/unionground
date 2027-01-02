// REQ-UNIONGROUND-PHONE-SHARED-BOTTOM-SHEET-AND-DISPLAY-SHEET-20261209 (#13570):
// the phone apps' one sheet from the bottom. On a phone every choice opens in a
// sheet, never on the page (standards 1.2, W7 and W9; record #13178), and the
// pickers in Messages, Tasks and Work move onto this part as their records
// build. Keep its contract small:
//
//   <BottomSheet open title onClose returnFocusRef? footer? testID?>…</BottomSheet>
//
// - The parent owns `open`. Every way out (dragging the grab handle or the
//   title row down, tapping outside, Android's back gesture, VoiceOver's
//   escape scrub, the labelled Close) calls `onClose`; the parent sets `open`
//   to false and the sheet slides away, then gives focus back to
//   `returnFocusRef`, the control that opened it.
// - On open, focus moves to the title, so a screen reader reads it first.
// - Depth level 3 (theme/elevation.ts). Under Reduce Motion it appears and
//   goes without sliding.
// - The body scrolls inside the sheet at the largest text size; `footer`
//   (a Create or Save) stays under it, and the whole sheet rides above the
//   keyboard. From a text size of 1.3 a fixed footer would leave the form no
//   room, so there it ends the scrolling body (#15926). The rule stands here
//   only; no sheet carries its own copy.
// - The field that is typed in stays in view above the keyboard: Android does
//   that itself, and on the iPhone SheetFieldReveal does it.
// - The dimmed page behind it is the overlay itself, not a band at a screen
//   edge (standards 3.5): the sheet's own top corners are rounded and nothing
//   is drawn along the top or bottom edge of the screen.
import { useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { sheetStageEdges, useReadingRegions, WindowEdges } from '../lib/readingRegions';
import { WIDE_READABLE_MAX_WIDTH } from '../lib/readingSpace';
import {
  AccessibilityInfo,
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type Text as NativeText,
  type View as NativeView,
} from 'react-native';
import { Modal } from './AdaptiveModal';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';

import { useNativeUi } from '../lib/useNativeUi';
import { STACKED_HEAD_TEXT_SCALE, useTextScale } from '../lib/textScale';
import { platformTextWrap } from '../lib/lineBreaks';
import { useWordFit } from './useWordFit';
import { useReduceMotion } from '../lib/reduceMotion';
import { useToolKeyboardTop } from '../lib/toolKeyboard';
import { useWindowBottomInset } from '../lib/windowInsets';
import { level3, overlayDim } from '../theme/elevation';
import { useTheme } from '../theme/ThemeProvider';
import { pairedFieldsMaxFontScale, radii, spacing } from '../theme/tokens';
import { typeface } from '../theme/typeface';
import { restingHand, SheetAnswerReveal, SheetFieldReveal } from './SheetFieldReveal';
import { Text } from './Text';
import { Button } from './ui';

export const SHEET_OPEN_MS = 260;
export const SHEET_CLOSE_MS = 200;
/** A drag past this many points, or a quick flick down, closes the sheet. */
export const SHEET_DISMISS_DISTANCE = 96;
export const SHEET_DISMISS_VELOCITY = 0.9;

/** Android's Back hides the keyboard first; a Back this soon after it went is the same press. */
export const KEYBOARD_BACK_MS = 400;

/** A button at the end of the body that grows this soon after a touch grew by its answer. */
const FOOTER_ANSWER_MS = 1_000;

/**
 * Whether Android's Back belongs to the keyboard and not to the sheet. The
 * modal hears the same press the keyboard hides on, before or just after it.
 * `askedAt` is when Back last sent this keyboard away: a phone that never says
 * it went must not keep the sheet from closing, so the next press closes it.
 */
export function backHidesKeyboard(visible: boolean, hiddenAt: number, now: number, askedAt = Infinity): boolean {
  if (now - askedAt >= KEYBOARD_BACK_MS) return false;
  return visible || now - hiddenAt < KEYBOARD_BACK_MS;
}

export type BottomSheetProps = {
  open: boolean;
  /** Shown at the top of the sheet and read first by a screen reader. */
  title: string;
  onClose: () => void;
  /** The control that opened the sheet; focus returns to it on close. */
  returnFocusRef?: RefObject<NativeView | null>;
  /**
   * Runs once the sheet has finished closing and its modal is gone, so a
   * screen can move focus to something behind it (#13754). The screen reader
   * cannot reach the page while the closing modal still holds it.
   */
  onClosed?: () => void;
  /** Runs once the sheet is up; one that never is was refused by the phone (#16015). */
  onShown?: () => void;
  /** Stays under the scrolling body, above the keyboard (a Create or Save). */
  footer?: ReactNode;
  /** Names the step a sheet with several steps is on; each one starts at its top. */
  page?: string | number;
  children: ReactNode;
  testID?: string;
};

/** Whether a finished drag of `dy` points at `vy` points per millisecond closes the sheet. */
export function dragCloses(dy: number, vy: number): boolean {
  return dy > SHEET_DISMISS_DISTANCE || (dy > 0 && vy > SHEET_DISMISS_VELOCITY);
}

type Focusable = Parameters<typeof AccessibilityInfo.sendAccessibilityEvent>[0];

function focus(node: Focusable | null | undefined): void {
  if (!node) return;
  requestAnimationFrame(() => AccessibilityInfo.sendAccessibilityEvent(node, 'focus'));
}

export function BottomSheet(props: BottomSheetProps) {
  // A closed sheet draws nothing and holds no gesture; it stays mounted only
  // until its slide out ends, then gives focus back to its opener.
  const [mounted, setMounted] = useState(props.open);
  const wasMounted = useRef(mounted);
  const { open } = props;
  const gone = useCallback(() => setMounted(false), []);
  const handOver = useEffectEvent(() => {
    const opener = props.returnFocusRef?.current;
    if (opener) AccessibilityInfo.sendAccessibilityEvent(opener, 'focus');
    props.onClosed?.();
  });
  // #16315: a frame can run before React commits the removal. Only hand
  // over focus or open another window after OpenSheet has actually left.
  useEffect(() => {
    const removed = wasMounted.current && !mounted;
    wasMounted.current = mounted;
    if (open && !mounted) setMounted(true);
    if (!removed || open) return undefined;
    const frame = requestAnimationFrame(() => handOver());
    return () => cancelAnimationFrame(frame);
  }, [mounted, open]);
  return mounted ? <OpenSheet {...props} onGone={gone} /> : null;
}

function OpenSheet({ open, title, onClose, onShown, footer, page, children, testID, onGone }: BottomSheetProps & { onGone: () => void }) {
  const theme = useTheme();
  const { t } = useNativeUi();
  const reduceMotion = useReduceMotion();
  const bottomInset = useWindowBottomInset();
  const window = useWindowDimensions();
  const { height } = window;
  const footerInBody = window.fontScale >= pairedFieldsMaxFontScale;
  const body = useRef<ScrollView>(null);
  const bodyOffset = useRef(0);
  const hand = useRef(restingHand());
  // A button that cannot be pressed says why under itself once it is tried.
  // At the end of the body that line comes in below the fold: show it. Only
  // after a touch there, because a button also grows when its words are fitted.
  const footerHeight = useRef(0);
  const footerTouchedAt = useRef(-Infinity);
  const showGrownFooter = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    const grew = height > footerHeight.current;
    footerHeight.current = height;
    if (grew && Date.now() - footerTouchedAt.current < FOOTER_ANSWER_MS) requestAnimationFrame(() => body.current?.scrollToEnd({ animated: false }));
  }, [body]);
  // A new step starts at its top, in a body of its own, whatever button led to it.
  useEffect(() => {
    bodyOffset.current = 0;
    hand.current = restingHand();
    footerTouchedAt.current = -Infinity;
  }, [page]);
  // The keyboard covers the iPhone's home bar, so a sheet above it keeps no
  // room for the bar. A closed iPhone Duo on its side needs that room.
  const typing = useToolKeyboardTop(Platform.OS === 'ios') < height;
  const edges = useContext(WindowEdges);
  const regions = useReadingRegions(window.width, height);
  const safe = sheetStageEdges(window, edges, regions);
  const wide = window.width - safe.left - safe.right > WIDE_READABLE_MAX_WIDTH;
  const offset = useRef(new Animated.Value(reduceMotion ? 0 : height)).current;
  const titleRef = useRef<NativeText>(null);
  // Tooling ledger 1528: at the largest text sizes a one-word title ("Assignee")
  // broke mid-word. The title wraps at word boundaries the way a Heading does:
  // it grows with the text size only while its longest word fits the line.
  const largerText = useTextScale() >= STACKED_HEAD_TEXT_SCALE;
  const titleFit = useWordFit(true, title, styles.title, 'heading');
  const heading = <Text ref={titleRef} accessibilityRole="header" {...platformTextWrap(Platform.OS)} onLayout={titleFit.onLayout} allowFontScaling={titleFit.allowFontScaling} style={[styles.title, { color: theme.foreground }, titleFit.style]}>{title}</Text>;
  // At those sizes a long title above the form left it one line beside the
  // keyboard (#16180). It keeps its size and scrolls away with the form, and
  // only Close stays. Not only while the keyboard is open: the form would jump.
  // Its place stays when it is not there: a change of the text size must not
  // mount the form anew, which would drop what is typed in it.
  children = <>{largerText ? heading : null}{children}</>;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;

  const settle = useCallback((toValue: number, duration: number, done?: () => void) => {
    if (reduceMotion) {
      offset.setValue(toValue);
      done?.();
      return;
    }
    // An interrupted slide (the sheet reopened while closing) reports
    // finished: false and must not unmount the sheet that is open again.
    Animated.timing(offset, { toValue, duration, useNativeDriver: true }).start(({ finished }) => {
      if (finished) done?.();
    });
  }, [offset, reduceMotion]);

  const opened = useRef(false);
  const [dismissing, setDismissing] = useState(false);
  useEffect(() => {
    if (dismissing) return;
    if (open) {
      if (opened.current) settle(0, SHEET_OPEN_MS);
      return;
    }
    // iOS reports dismissal only if the Modal stays mounted while hidden.
    // Android and a window that never appeared have no dismissal to await.
    settle(height, SHEET_CLOSE_MS, () => {
      if (Platform.OS === 'ios' && opened.current) setDismissing(true);
      else onGone();
    });
    // Only a change of `open` starts a slide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const arrive = useCallback(() => {
    opened.current = true;
    // A late onShow must not interrupt a slide out already in progress.
    if (!open) return;
    settle(0, SHEET_OPEN_MS);
    focus(titleRef.current);
    onShownRef.current?.();
  }, [open, settle]);

  // The grab handle and the title row follow a finger down; the body keeps its
  // own scrolling, so a drag there scrolls instead of closing. The drag is a
  // native pan (react-native-gesture-handler, as PressableScale uses): inside
  // this modal the JS responder never received the finger's moves on iOS 27,
  // so a PanResponder drag was tried on the simulator and never moved.
  const drag = useMemo(() => Gesture.Pan()
    .runOnJS(true)
    .activeOffsetY(8)
    .failOffsetX([-16, 16])
    .onUpdate((event) => offset.setValue(Math.max(0, event.translationY)))
    .onEnd((event) => {
      // The pan reports points per second; the rule reads points per millisecond.
      if (dragCloses(event.translationY, event.velocityY / 1000)) onCloseRef.current();
      else Animated.spring(offset, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
    }), [offset]);

  const dim = offset.interpolate({ inputRange: [0, height], outputRange: [1, 0], extrapolate: 'clamp' });
  const close = () => onCloseRef.current();
  const keyboardHiddenAt = useRef(-Infinity);
  const keyboardAskedAt = useRef(Infinity);
  // A field can reopen the keyboard without Android reporting either transition.
  const resetKeyboardBack = useCallback(() => { keyboardAskedAt.current = Infinity; }, []);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', resetKeyboardBack);
    const hidden = Keyboard.addListener('keyboardDidHide', () => { keyboardHiddenAt.current = Date.now(); });
    return () => { shown.remove(); hidden.remove(); };
  }, [resetKeyboardBack]);
  // Android's Back. With the keyboard open it only puts the keyboard away, as
  // on every page, so words just typed do not go with the sheet.
  const back = () => {
    const now = Date.now();
    if (!backHidesKeyboard(Keyboard.isVisible(), keyboardHiddenAt.current, now, keyboardAskedAt.current)) { close(); return; }
    keyboardAskedAt.current = Math.min(keyboardAskedAt.current, now);
    Keyboard.dismiss();
  };

  return (
    <Modal visible={!dismissing} transparent animationType="none" statusBarTranslucent onShow={arrive} onRequestClose={back}
      onDismiss={() => {
        opened.current = false;
        if (dismissing) onGone();
      }}>
      {/* The app draws edge to edge on Android too, so the window no longer
          shrinks for the keyboard there: both platforms pad the sheet up. */}
      {/* A modal is outside the app's root gesture view; it needs its own for the pan. */}
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.dim, { opacity: dim }]}>
          {/* A tap outside closes the sheet. Screen readers skip it: they have
              Close and the escape scrub. */}
          <Pressable accessible={false} importantForAccessibility="no" style={styles.fill} onPress={close} testID={testID ? `${testID}-outside` : undefined} />
        </Animated.View>
        <KeyboardAvoidingView behavior="padding" pointerEvents="box-none" style={[styles.stage, {
          marginLeft: safe.left, marginRight: safe.right, marginTop: safe.top,
          marginBottom: Math.max(0, safe.bottom - bottomInset),
        }]}>
        <Animated.View
          accessibilityViewIsModal
          onFocus={resetKeyboardBack}
          onAccessibilityEscape={close}
          testID={testID}
          style={[
            styles.sheet,
            wide ? styles.readable : null,
            level3,
            { backgroundColor: theme.card, paddingBottom: (typing ? 0 : bottomInset) + spacing.lg, transform: [{ translateY: offset }] },
          ]}
        >
          {/* collapsable={false}: a view that draws nothing is otherwise
              flattened away, and the pan needs a native view to attach to. */}
          <GestureDetector gesture={drag}>
          <View collapsable={false}>
            <View style={styles.handleRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <View style={[styles.handle, { backgroundColor: theme.border }]} />
            </View>
            <View style={[styles.head, largerText ? styles.headOfClose : null]}>
              {largerText ? null : heading}
              <Button label={t('Close')} variant="quiet" onPress={close} fitWords testID={testID ? `${testID}-close` : undefined} />
            </View>
          </View>
          </GestureDetector>
          <ScrollView ref={body} key={page} style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled"
            scrollEventThrottle={16} onScroll={(event) => { bodyOffset.current = event.nativeEvent.contentOffset.y; }}
            onTouchStart={() => { hand.current.down = true; }}
            onTouchEnd={(event) => {
              if (event.nativeEvent.touches.length > 0) return;
              const { lifted } = hand.current;
              Object.assign(hand.current, { down: false, lifted: null });
              lifted?.();
            }}
            onTouchCancel={() => { Object.assign(hand.current, { down: false, lifted: null }); }}
            onScrollBeginDrag={() => { hand.current.away = true; }}>
            {Platform.OS === 'ios' ? <SheetFieldReveal bodyRef={body} offsetRef={bodyOffset} handRef={hand} wholeTextScale={footerInBody ? window.fontScale : undefined}>{children}</SheetFieldReveal>
              : <SheetAnswerReveal bodyRef={body} offsetRef={bodyOffset}>{children}</SheetAnswerReveal>}
            {footer && footerInBody ? <View onLayout={showGrownFooter} onTouchEnd={() => { footerTouchedAt.current = Date.now(); }}>{footer}</View> : null}
          </ScrollView>
          {footer && !footerInBody ? <View style={styles.footer}>{footer}</View> : null}
        </Animated.View>
      </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  stage: { flex: 1, justifyContent: 'flex-end' },
  readable: { width: '100%', maxWidth: WIDE_READABLE_MAX_WIDTH, alignSelf: 'center' },
  dim: { backgroundColor: overlayDim },
  sheet: {
    maxHeight: '90%',
    borderTopLeftRadius: radii.sheetRadius,
    borderTopRightRadius: radii.sheetRadius,
    paddingHorizontal: spacing.xl,
  },
  // The handle's row is a full 24pt strip so a finger finds it easily.
  handleRow: { alignItems: 'center', paddingTop: spacing.sm, paddingBottom: spacing.sm },
  handle: { width: 36, height: 5, borderRadius: radii.pill },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, paddingBottom: spacing.sm },
  headOfClose: { justifyContent: 'flex-end' },
  // flexGrow keeps the measured width the title's lane, not the fitted word's
  // own width, so the word fit holds its size across layouts (#13756 r1).
  title: { ...typeface.heading, flexGrow: 1, flexShrink: 1, fontSize: 19, lineHeight: 25, letterSpacing: -0.15 },
  body: { flexGrow: 0, flexShrink: 1 },
  bodyContent: { paddingBottom: spacing.lg, gap: spacing.lg },
  footer: { paddingTop: spacing.md },
});
