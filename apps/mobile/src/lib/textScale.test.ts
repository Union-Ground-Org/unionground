// REQ-UNIONGROUND-COMPONENT-KIT-APPS-20261208 (#13242): the Kit's largest-text
// frame grows text as React Native grows it at that setting.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ OS: 'ios', Version: '27.0' as string | number }));
vi.mock('react-native', () => ({ Platform: phone, useWindowDimensions: () => ({ fontScale: 1 }) }));
const { LARGEST_TEXT_SCALE, scaledText } = await import('./textScale');

afterEach(() => { Object.assign(phone, { OS: 'ios', Version: '27.0' }); });

describe('the largest text size', () => {
  it('is React Native’s own multiplier for iPhone’s largest accessibility size', () => {
    const source = readFileSync(fileURLToPath(new URL('../../node_modules/react-native/React/CoreModules/RCTAccessibilityManager.mm', import.meta.url)), 'utf8');
    expect(source).toContain(`UIContentSizeCategoryAccessibilityExtraExtraExtraLarge : @${LARGEST_TEXT_SCALE.ios}`);
    expect(LARGEST_TEXT_SCALE.android).toBe(2);
  });

  it('adds nothing outside a frame, or to a text that keeps its size', () => {
    expect(scaledText(null, {}, { fontSize: 16 }, false)).toBeNull();
    expect(scaledText(2, { allowFontScaling: false }, { fontSize: 16 }, false)).toBeNull();
  });

  it('grows the size and the line, and stops at a cap', () => {
    expect(scaledText(2, {}, { fontSize: 16, lineHeight: 23 }, false)).toEqual({ allowFontScaling: false, style: { fontSize: 32, lineHeight: 46 } });
    expect(scaledText(2, { maxFontSizeMultiplier: 1.5 }, { fontSize: 10 }, false)?.style).toEqual({ fontSize: 15 });
  });

  it('grows a large text less than a small one on Android 14 and later, as measured on a Pixel', () => {
    Object.assign(phone, { OS: 'android', Version: 36 });
    const size = (fontSize: number, lineHeight: number) => scaledText(2, {}, { fontSize, lineHeight }, false)?.style;
    // The Pixel measurements beside the rings in MemberVitalsCard.test.tsx.
    expect(size(28, 34)?.fontSize).toBeCloseTo(37.3, 1);
    expect(size(28, 34)?.lineHeight).toBeCloseTo(41.5, 1);
    expect(size(13, 18)).toEqual({ fontSize: 25, lineHeight: 30 });
    expect(size(6, 120)).toEqual({ fontSize: 12, lineHeight: 120 });
    // A cap holds the size; React Native lets an Android line grow past it.
    expect(scaledText(2, { maxFontSizeMultiplier: 1.2 }, { fontSize: 10, lineHeight: 14 }, false)?.style).toEqual({ fontSize: 12, lineHeight: 26 });
    Object.assign(phone, { Version: 33 });
    expect(size(28, 34)).toEqual({ fontSize: 56, lineHeight: 68 });
  });

  it('grows an unstyled text from its default size, and leaves a nested one to its parent', () => {
    expect(scaledText(2, {}, {}, false)?.style).toEqual({ fontSize: 28 });
    expect(scaledText(2, {}, {}, true)?.style).toEqual({});
  });
});
