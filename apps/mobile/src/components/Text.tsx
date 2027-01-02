import { Children, createContext, isValidElement, useCallback, useContext, useEffect, useRef, type ComponentPropsWithRef, type ReactNode } from 'react';
import { StyleSheet, Text as NativeText, TextInput as NativeTextInput } from 'react-native';

import { fieldScaleLimit, flattenTextStyle, resolvedTextFamily, textFace, TextDensityContext, type TextFace } from '../lib/textFace';
import { keepDayHalves, keepGenderEndings } from '../lib/lineBreaks';
import * as ReactNative from 'react-native';
import { useWordFit } from './useWordFit';
import { scaledText, TextScaleContext } from '../lib/textScale';
import { usesSingleFaceFamilies as singleFaceFamilies } from '../theme/typeface';
import { useRevealAboveKeyboard, type RevealTarget } from './keyboardRevealContext';

// The app's Text and TextInput (UX-UNIONGROUND-NATIVE-ARCHIVO-AND-PUBLIC-SANS-
// TYPEFACES-20261115). Every screen imports these instead of React Native's, so
// all text draws in the theme's Public Sans unless its style takes a role that
// names another face (Archivo for headings and the name; Georgia where a
// design already set it). A weight in a style picks the embedded face; see
// src/lib/textFace.ts. Font scaling and every other prop pass through. While
// Fern is painted the same roles draw in Plus Jakarta Sans (#12755).

// The family the nearest enclosing Text resolved, so nested Text inherits it.
const TextFamilyContext = createContext<string | null>(null);

// True inside a Text drawn at the Component Kit's largest size (../lib/textScale),
// where a nested Text with no size of its own already has its parent's.
const GrownTextContext = createContext(false);

// True inside a Text drawn above the phone's ordinary text size. The outermost
// Text wraps the line, so only it fits its words.
const InsideLargerTextContext = createContext(false);

// The phone's own text size, read as a text draws. A change of size draws the
// screens again (FontScaleRelayout), so no text needs a subscription of its own.
function phoneTextScale(): number {
  return 'PixelRatio' in ReactNative ? ReactNative.PixelRatio.getFontScale() : 1;
}

// A nested Text resolves like an outermost one, which is right under Public
// Sans and Plus Jakarta Sans, so only another family (Archivo, Georgia, a single-face family) is
// handed down, and only to children that can hold a Text.
function holdsElement(children: ReactNode): boolean {
  return Children.toArray(children).some((child) => isValidElement(child));
}

// Audit g6-027 (record #12767): far down a long screen, iOS can lay a
// paragraph's frame out a hair short of its lines (16 lines of 23 pt framed at
// 367.9999 pt on Terms of use), because the frame's edges are computed in
// 32-bit floats at large offsets. A line height that is a whole number of
// pixels leaves no rounding slack, so TextKit dropped the last line and clipped
// the one before it mid-word ("send permission r"). A sliver of bottom padding
// makes Yoga round the text's height up to the next pixel, which absorbs that
// error; nothing moves visibly (at most one pixel). Android takes the same
// sliver: harmless there, and one rule keeps the two apps' text alike.
export const TEXT_LAYOUT_SLACK = 0.01;

// A caller's own bottom padding already gives the slack and wins as it is.
function setsBottomPadding(style: unknown): boolean {
  if (Array.isArray(style)) return style.some(setsBottomPadding);
  if (!style || typeof style !== 'object') return false;
  const record = style as Record<string, unknown>;
  return record.padding !== undefined || record.paddingVertical !== undefined || record.paddingBottom !== undefined;
}

export function withLayoutSlack<T>(style: T): T | [{ paddingBottom: number }, T] {
  if (setsBottomPadding(style)) return style;
  return [{ paddingBottom: TEXT_LAYOUT_SLACK }, style];
}

// In Spanish a role is written for both genders ("Delegado/a"), and both phones
// may end a line after the slash, so the next one began with a lone "a"
// (record #15926, the follow-up list). Every text keeps the ending with its
// word. A text that can be copied stays as written: an address in it must not
// carry an unseen character along.
function keepRoleNames(props: ComponentPropsWithRef<typeof NativeText>): ComponentPropsWithRef<typeof NativeText> {
  const { children } = props;
  if (props.selectable) return props;
  if (typeof children === 'string') {
    const kept = keepGenderEndings(children);
    return kept === children ? props : { ...props, children: kept };
  }
  let changed = false;
  const parts = Children.map(children, (child) => {
    if (typeof child !== 'string') return child;
    const kept = keepGenderEndings(child);
    changed ||= kept !== child;
    return kept;
  });
  return changed ? { ...props, children: parts } : props;
}

export function Text(props: ComponentPropsWithRef<typeof NativeText>) {
  props = keepRoleNames(props);
  const inheritedFamily = useContext(TextFamilyContext);
  const density = useContext(TextDensityContext);
  const own = flattenTextStyle(props.style);
  const face = textFace(own, inheritedFamily, singleFaceFamilies);
  const family = resolvedTextFamily(own, face, inheritedFamily);
  const scale = useContext(TextScaleContext);
  const nested = useContext(GrownTextContext);
  const insideLarger = useContext(InsideLargerTextContext);
  if (scale !== null) return <GrownText {...props} scale={scale} nested={nested} density={density} face={face} family={family} />;
  if (!insideLarger && phoneTextScale() > 1) {
    return <LargerText {...props} density={density} face={face} family={family} />;
  }
  const style = withLayoutSlack(face ? [props.style, face] : props.style);
  if (family === null || family === 'Public Sans' || family === 'Plus Jakarta Sans' || family === inheritedFamily || !holdsElement(props.children)) {
    return <NativeText key={density} {...props} minimumFontScale={density ?? props.minimumFontScale} style={style} />;
  }
  return (
    <NativeText key={density} {...props} minimumFontScale={density ?? props.minimumFontScale} style={style}>
      <TextFamilyContext.Provider value={family}>{props.children}</TextFamilyContext.Provider>
    </NativeText>
  );
}

/**
 * iPhone walk, December 24, 2026: at the largest text sizes a word wider than
 * its line broke between letters on every screen that had not asked for the
 * word fit ("Visualizació / n", "Fabiol / a", "seguimien / to"). Above the
 * ordinary size every text that wraps now grows only as far as its longest
 * word fits its line, and never small again (leastFlowSize in useWordFit). A
 * text that measures, caps, shrinks or counts its lines itself keeps its rule.
 */
function LargerText({ density, face, family, ...props }: ComponentPropsWithRef<typeof NativeText> & {
  density: number | undefined; face: TextFace | null; family: string | null;
}) {
  const own = StyleSheet.flatten(props.style) ?? {};
  const words = holdsElement(props.children) ? '' : Children.toArray(props.children).join('');
  // "5:14 p. / m." in Spanish: the halves of the day stay together and beside their figure.
  const keptWords = keepDayHalves(words);
  const fits = props.onLayout === undefined && props.numberOfLines === undefined && props.maxFontSizeMultiplier === undefined
    && props.allowFontScaling !== false && !props.adjustsFontSizeToFit;
  const caps = own.textTransform === 'uppercase' || (words === words.toUpperCase() && words !== words.toLowerCase());
  // Both phones may end a line after a dash, and after a hyphen or a slash before a letter, so the
  // parts are measured. A case number holds together ("GR-2026-7 / 4029").
  // A no-break space holds its two words in one part ("4:00 PM EST").
  // A role name holds its ending, and the unseen character that holds it takes no room.
  const parts = keptWords.replace(/\u00a0/gu, '_').replace(/[-/](?=\p{L})|[–—](?=\S)/gu, '$& ').replaceAll('\u2060', '');
  const { style, onTextLayout, onLayout, allowFontScaling } = useWordFit(fits && words !== '', parts, { fontSize: own.fontSize ?? 14, lineHeight: own.lineHeight },
    caps ? 'caps' : family === 'Archivo' ? 'heading' : 'body', 'flow');
  const readsLines = props.onTextLayout;
  return (
    <NativeText key={density} {...props} minimumFontScale={density ?? props.minimumFontScale}
      {...(onLayout ? { onLayout } : {})}
      {...(onTextLayout ? { onTextLayout: (event) => { onTextLayout(event); readsLines?.(event); } } : {})}
      {...(allowFontScaling === undefined ? {} : { allowFontScaling })}
      style={withLayoutSlack([props.style, face, style])}>
      <InsideLargerTextContext.Provider value>
        <TextFamilyContext.Provider value={family}>{keptWords === words ? props.children : keptWords}</TextFamilyContext.Provider>
      </InsideLargerTextContext.Provider>
    </NativeText>
  );
}

// Only the Component Kit's largest-text frame draws through here (record
// #13242): the same face and slack, at sizes grown as the phone grows them.
function GrownText({ scale, nested, density, face, family, ...props }: ComponentPropsWithRef<typeof NativeText> & {
  scale: number; nested: boolean; density: number | undefined; face: TextFace | null; family: string | null;
}) {
  const grown = scaledText(scale, props, StyleSheet.flatten(props.style) ?? {}, nested);
  return (
    <NativeText {...props} minimumFontScale={density ?? props.minimumFontScale} allowFontScaling={grown?.allowFontScaling ?? props.allowFontScaling}
      style={withLayoutSlack([props.style, face, grown?.style])}>
      <GrownTextContext.Provider value>
        <TextFamilyContext.Provider value={family}>{props.children}</TextFamilyContext.Provider>
      </GrownTextContext.Provider>
    </NativeText>
  );
}

// iPhone walk, December 24, 2026: a line height makes the iPhone wrap a long
// value in a one-line field, and its second line stood on the label below.
// Without one the field keeps one line and scrolls along it.
function keptOnOneLine(props: ComponentPropsWithRef<typeof NativeTextInput>): ComponentPropsWithRef<typeof NativeTextInput> {
  const wraps = !props.multiline && 'Platform' in ReactNative && ReactNative.Platform.OS === 'ios';
  return wraps ? { ...props, style: [props.style, noLineHeight] } : props;
}
const noLineHeight = { lineHeight: undefined };

// The native instance types, so `useRef<TextInput>(null)` keeps working.
export type Text = NativeText;
export type TextInput = NativeTextInput;

// Android never scrolls a focused field above the keyboard by itself (the
// edge-to-edge window does not resize), so a form without a reveal block of
// its own was typed blind: the case page's Contact log hid both its fields.
// iOS scrolls the field itself. Every field therefore asks its Screen to lift
// it, unless its own focus handler already named a block (keyboardRevealBlocks,
// which lifts the buttons with it), and again when it grows a line. Off
// Android, and outside a Screen, the page offers no focusField.
//
// A text taller than the room over the keyboard shows its last line while the
// person writes at its end. With the cursor further up the page keeps the
// text's start in view, so a tap in the middle never throws the page down.
function useFieldAboveKeyboard({ ref, multiline, value, defaultValue, onFocus, onBlur, onLayout, onChange, onSelectionChange }: ComponentPropsWithRef<typeof NativeTextInput>) {
  const page = useRevealAboveKeyboard();
  const field = useRef<NativeTextInput | null>(null);
  const length = useRef((value ?? defaultValue ?? '').length);
  if (value !== undefined) length.current = value.length;
  // Unknown until the first selection: a text already there may be tapped anywhere.
  const cursor = useRef<number | null>(null);
  const target = useRef<RevealTarget>({
    whenCovered: true,
    measureInWindow: (callback) => field.current?.measureInWindow(callback),
    atEnd: () => cursor.current !== null && cursor.current >= length.current,
  }).current;
  const alone = useRef(false);
  const latest = useRef(page);
  latest.current = page;
  useEffect(() => () => { if (alone.current) latest.current.release(target); }, [target]);
  const hold = useCallback((node: NativeTextInput | null) => {
    field.current = node;
    if (typeof ref === 'function') return ref(node);
    if (ref) ref.current = node;
    return undefined;
  }, [ref]);
  const focusField = page.focusField;
  if (!focusField) return null;
  // Lifts the field once more when the cursor arrives at the end of the text.
  const follow = (change: () => void) => {
    const before = target.atEnd?.();
    change();
    if (alone.current && !before && target.atEnd?.()) page.reveal(target);
  };
  return {
    ...(multiline ? {
      onChange: (event: Parameters<NonNullable<typeof onChange>>[0]) => {
        follow(() => { length.current = event.nativeEvent.text.length; });
        onChange?.(event);
      },
      onSelectionChange: (event: Parameters<NonNullable<typeof onSelectionChange>>[0]) => {
        follow(() => { cursor.current = event.nativeEvent.selection.end; });
        onSelectionChange?.(event);
      },
    } : {}),
    ref: hold,
    onFocus: (event: Parameters<NonNullable<typeof onFocus>>[0]) => { alone.current = focusField(target, () => { onFocus?.(event); }); },
    onBlur: (event: Parameters<NonNullable<typeof onBlur>>[0]) => {
      if (alone.current) page.release(target);
      alone.current = false;
      // The next tap may land anywhere, and says so with its own selection.
      cursor.current = null;
      onBlur?.(event);
    },
    onLayout: (event: Parameters<NonNullable<typeof onLayout>>[0]) => {
      if (alone.current) page.reveal(target);
      onLayout?.(event);
    },
  };
}

// On the iPhone a long text can be given one line less height than it is drawn
// with. The field then scrolls inside itself, and once it fills a sheet no
// drag reaches the form: at large text its buttons are out of reach (#15926).
// There a field of several lines keeps a spare line and never scrolls inside
// itself. One of a set height still does, or its end could not be read.
function useWholeText({ multiline, style, maxFontSizeMultiplier }: ComponentPropsWithRef<typeof NativeTextInput>) {
  const { wholeTextScale } = useRevealAboveKeyboard();
  if (!wholeTextScale || !multiline) return null;
  const { height, maxHeight, fontSize = 14, lineHeight = fontSize * 1.5, padding, paddingVertical = padding, paddingBottom = paddingVertical } = StyleSheet.flatten(style) ?? {};
  if (height !== undefined || maxHeight !== undefined) return null;
  const spareLine = lineHeight * Math.min(wholeTextScale, maxFontSizeMultiplier || Infinity);
  return { spareLine, style: { paddingBottom: (typeof paddingBottom === 'number' ? paddingBottom : 0) + spareLine } };
}

// In the shared sheet the iPhone offers focusField too, and does not say on
// which line the caret stands: the sheet hears where the field is touched. A
// drag over the field ends without onPress.
function useTouchInSheet({ onPressIn, onPress, onChange }: ComponentPropsWithRef<typeof NativeTextInput>, spareLine: number) {
  const { fieldTouched, fieldTyped } = useRevealAboveKeyboard();
  if (!fieldTouched) return null;
  return {
    onPressIn: (event: Parameters<NonNullable<typeof onPressIn>>[0]) => { fieldTouched(event.nativeEvent.locationY, spareLine, false); onPressIn?.(event); },
    onPress: (event: Parameters<NonNullable<typeof onPress>>[0]) => { fieldTouched(event.nativeEvent.locationY, spareLine, true); onPress?.(event); },
    onChange: (event: Parameters<NonNullable<typeof onChange>>[0]) => { fieldTyped?.(); onChange?.(event); },
  };
}

export function TextInput(props: ComponentPropsWithRef<typeof NativeTextInput>) {
  props = keptOnOneLine(props);
  const density = useContext(TextDensityContext);
  const face = textFace(flattenTextStyle(props.style), null, singleFaceFamilies);
  const wholeText = useWholeText(props);
  const aboveKeyboard = useFieldAboveKeyboard(props);
  const touchInSheet = useTouchInSheet({ ...props, ...aboveKeyboard }, wholeText?.spareLine ?? 0);
  const style = face ? [props.style, face] : props.style;
  return <NativeTextInput {...props} {...aboveKeyboard} {...touchInSheet} {...(wholeText ? { scrollEnabled: false } : {})} maxFontSizeMultiplier={fieldScaleLimit(density, props.maxFontSizeMultiplier)}
    style={wholeText ? [style, wholeText.style] : style} />;
}
