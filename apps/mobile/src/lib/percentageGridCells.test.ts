// BUG-UNIONGROUND-NATIVE-PERCENT-BASIS-CHIP-GRIDS-20261222 (#15416): on
// iPhone a percentage flexBasis in a wrapping row drew fewer columns than it
// asked for (Campaigns' four filters one to a line, Search's six two to a
// line) on the Duo's cover and unfolded displays. Grid cells take a
// percentage width instead, as Home's quick actions already did. A whole line
// ('100%') misdraws too: Messages' wrapped header ran its subtitle past the
// cover display's edge at the accessibility text sizes.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/u.test(name) && !/\.test\.tsx?$/u.test(name) ? [path] : [];
  });
}

describe('percentage grid cells (#15416)', () => {
  it('sizes cells and whole lines with a percentage width, never a percentage flexBasis', () => {
    const offenders = [...sources(join(root, 'src')), ...sources(join(root, 'app'))].flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return [...text.matchAll(/flexBasis:[^,}\n]*'(\d+(?:\.\d+)?)%'/gu)]
        .map((match) => `${relative(root, file)}: ${match[0]}`);
    });
    expect(offenders).toEqual([]);
  });

  // Home's Most used row hid its 47% behind a constant (closed duplicate #15431).
  it('never sizes a flexBasis from a percentage constant', () => {
    const offenders = [...sources(join(root, 'src')), ...sources(join(root, 'app'))].flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      const percents = new Set([...text.matchAll(/\bconst (\w+) = '\d+(?:\.\d+)?%'/gu)].map((match) => match[1]));
      return [...text.matchAll(/flexBasis: *(\w+)\b/gu)]
        .filter((match) => percents.has(match[1]))
        .map((match) => `${relative(root, file)}: ${match[0]}`);
    });
    expect(offenders).toEqual([]);
    const home = readFileSync(join(root, 'src/features/home/NavUsage.tsx'), 'utf8');
    expect(home).toContain('width: CHIP_WIDTH,\n    flexGrow: 1,');
    expect(home).toContain("stackedChip: { width: '100%' },");
  });

  // Yoga resolves an auto basis under a positive flex to 0, so `flex: 1`
  // beside a percentage width drops the width (MessagesTileRow put four tiles
  // in one row; #15423).
  it('never pairs a percentage width with a positive flex shorthand in one style', () => {
    const offenders = [...sources(join(root, 'src')), ...sources(join(root, 'app'))].flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return [...text.matchAll(/\{[^{}]*\}/gu)]
        // A whole-line width beside flex: 1 is a column filling its height.
        .filter(([object]) => /\bwidth:[^,}\n]*'(?!100%)\d+(?:\.\d+)?%'/u.test(object) && /(?<![\w.])flex: *[1-9]/u.test(object))
        .map(([object]) => `${relative(root, file)}: ${object.replace(/\s+/gu, ' ').slice(0, 120)}`);
    });
    expect(offenders).toEqual([]);
    const tiles = readFileSync(join(root, 'src/components/MessagesTileRow.tsx'), 'utf8');
    expect(tiles).toContain("cell: { flexGrow: 1, width: '0%', minWidth: 0 }");
    expect(tiles).toContain("half: { width: '48%' }");
    const messages = readFileSync(join(root, 'app/messages.tsx'), 'utf8');
    expect(messages).toContain("headerCopyWrapped: { width: '100%' },");
  });
});
