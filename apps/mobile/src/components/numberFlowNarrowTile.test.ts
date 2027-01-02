import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { flowParts, shouldFlow } from '../lib/numberFlow';

// BUG-UG-MOBILE-NUMBERFLOW-UNIT-WRAPS-MID-WORD-IN-NARROW-TILES-20261010.
// In a rewards tile at 320 pt the value "1840 points" rendered as "point" on
// one right-aligned line and "1840s" on the next: the unit run is its own Text
// inside a bottom-aligned row, and with no line limit it wrapped inside itself.
// The wrapped run then measured as fitting the box, so the row's shrink-to-fit
// never engaged either. Two repairs, both pinned here: the run is one line
// always (so any rolling value with a unit shrinks instead of breaking), and
// a separated total such as "1,840" keeps rolling as one number.

function read(relative: string) {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('rolling value with a unit in a narrow tile', () => {
  const component = read('./NumberFlow.tsx');

  it('keeps every fixed run of the value on one line so it cannot break inside a word', () => {
    const glyphs = component.slice(component.indexOf('function Glyphs('));
    const open = glyphs.indexOf('<Text ');
    const tag = glyphs.slice(open, glyphs.indexOf('>', open) + 1);
    expect(tag).toContain('numberOfLines={1}');
  });

  it('still measures the run that reports the width the row wants, so the row scales instead', () => {
    // A run kept on one line overflows its box, and the last piece's right edge
    // is what onEnd reports; fitScale then takes the whole row down.
    expect(component).toContain('<Glyphs text={parts.suffix} style={textStyle} onEnd={onEnd} />');
    expect(component).toContain('const scale = fitScale(available, content);');
    expect(component).toContain("transform: [{ scale }], transformOrigin: 'left center'");
  });
});

describe('rewards tiles', () => {
  it('keeps the rolling-digit path for the separated total', () => {
    // "1,840" is still one number with no trailing word, so the component rolls
    // it at the standard text size; the comma stays a column of its own.
    expect(shouldFlow('1,840')).toBe(true);
    expect(flowParts('1,840')).toEqual({ prefix: '', core: '1,840', suffix: '' });
  });
});
