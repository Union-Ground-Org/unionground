import { createContext, useContext } from 'react';
import { Platform, useWindowDimensions } from 'react-native';

// The text size a part is drawn at. It is the phone's own setting everywhere
// in the product. The Component Kit (record #13242; standards list 2.16) also
// draws each part at the largest size either phone offers, in a frame beside
// the others, without the person changing that setting: inside such a frame
// this context holds the size, the shared Text (components/Text.tsx) draws at
// it, and a part that reads the size asks useTextScale.
export const TextScaleContext = createContext<number | null>(null);

/** React Native's own multiplier for each phone's largest text setting: iPhone's AX5, Android's largest font size. */
export const LARGEST_TEXT_SCALE: Readonly<Record<'ios' | 'android', number>> = Object.freeze({ ios: 3.571, android: 2 });

/**
 * From here a title and the button beside it no longer share one line
 * (iPhone's accessibility sizes, Android's two largest), and the reminder and
 * Actions windows keep nothing in place above or below their scrolling part: a
 * heading or buttons there leave it no room (#16033).
 */
export const STACKED_HEAD_TEXT_SCALE = 1.5;

export function useTextScale(): number {
  const { fontScale } = useWindowDimensions();
  return useContext(TextScaleContext) ?? fontScale;
}

type ScalableProps = { allowFontScaling?: boolean; maxFontSizeMultiplier?: number | null };
type TextSizes = { fontSize?: number; lineHeight?: number };
export type ScaledText = { allowFontScaling: false; style: TextSizes };

// React Native's size for a text that names none.
const UNSTYLED_FONT_SIZE = 14;

// Android 14 and later grow a large text less than a small one. These are
// Android's own sizes at its largest setting (FontScaleConverterFactory, font
// scale 2.0), straight lines between them; the Pixel sizes measured in
// features/home/MemberVitalsCard.test.tsx fall on them.
const ANDROID_CURVE_API = 34;
const ANDROID_LARGEST_SIZES: readonly { size: number; drawn: number }[] = [
  { size: 8, drawn: 16 }, { size: 10, drawn: 20 }, { size: 12, drawn: 24 }, { size: 14, drawn: 26 }, { size: 18, drawn: 30 },
  { size: 20, drawn: 34 }, { size: 24, drawn: 36 }, { size: 30, drawn: 38 }, { size: 100, drawn: 100 },
];

function androidLargest(size: number): number {
  let from = { size: 0, drawn: 0 };
  for (const to of ANDROID_LARGEST_SIZES) {
    if (size <= to.size) return from.drawn + ((size - from.size) * (to.drawn - from.drawn)) / (to.size - from.size);
    from = to;
  }
  return size;
}

/** One size as the phone draws it at `scale`. */
export function grownSize(size: number, scale: number): number {
  const curved = Platform.OS === 'android' && Number(Platform.Version) >= ANDROID_CURVE_API;
  // Straight between the ordinary size and the largest one, so no scale above 1 draws a text smaller than ordinary.
  return curved ? size + (androidLargest(size) - size) * ((scale - 1) / (LARGEST_TEXT_SCALE.android - 1)) : size * scale;
}

/**
 * What a Text adds over its own props inside a frame, or null to add nothing:
 * its sizes, already grown, as React Native itself grows them. A text that
 * keeps its size, or draws at sizes its word fit has already grown, is left
 * alone, and a cap still caps (on Android the size but not the line, as React
 * Native has it). A nested text without a size of its own takes its parent's,
 * which has grown.
 */
export function scaledText(scale: number | null, props: ScalableProps, own: TextSizes, nested: boolean): ScaledText | null {
  if (scale === null || props.allowFontScaling === false) return null;
  const cap = props.maxFontSizeMultiplier;
  const most = (size: number) => (cap !== null && cap !== undefined && cap >= 1 ? size * cap : Infinity);
  const fontSize = own.fontSize ?? (nested ? undefined : UNSTYLED_FONT_SIZE);
  return {
    allowFontScaling: false,
    style: {
      ...(fontSize === undefined ? {} : { fontSize: Math.min(grownSize(fontSize, scale), most(fontSize)) }),
      ...(own.lineHeight === undefined ? {} : { lineHeight: Math.min(grownSize(own.lineHeight, scale), Platform.OS === 'android' ? Infinity : most(own.lineHeight)) }),
    },
  };
}
