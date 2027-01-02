import { describe, expect, it } from 'vitest';

import { contrastRatio } from './contrast';
import { themePalette } from './tokens';

type PaletteColor = keyof (typeof themePalette)['union-ground-dark'];
type ColorPair = [PaletteColor, PaletteColor];
const textPairs: readonly ColorPair[] = [
  ['background', 'foreground'],
  ['card', 'cardForeground'],
  ['popover', 'popoverForeground'],
  ['primary', 'primaryForeground'],
  ['secondary', 'secondaryForeground'],
  ['muted', 'mutedForeground'],
  ['accent', 'accentForeground'],
  ['destructive', 'destructiveForeground'],
  ['input', 'foreground'],
  ['compass', 'compassForeground'],
  // Quiet ink (theme ink-3) is for placeholders and quiet captions on fields,
  // cards, the page and the tinted search pill; never on `muted`.
  ['input', 'quietForeground'],
  ['card', 'quietForeground'],
  ['background', 'quietForeground'],
  ['secondary', 'quietForeground'],
];

const nonTextPairs: readonly ColorPair[] = [
  ['border', 'background'],
  ['ring', 'background'],
];

for (const [mode, tokens] of Object.entries(themePalette)) {
  describe(`${mode} semantic theme`, () => {
    for (const [background, foreground] of textPairs) {
      it(`${background}/${foreground} meets WCAG AA`, () => {
        expect(contrastRatio(tokens[background], tokens[foreground])).toBeGreaterThanOrEqual(4.5);
      });
    }

    for (const [foreground, background] of nonTextPairs) {
      it(`${foreground}/${background} remains distinguishable`, () => {
        expect(contrastRatio(tokens[foreground], tokens[background])).toBeGreaterThanOrEqual(3);
      });
    }
  });
}
