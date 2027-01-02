import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { compareCodeUnits, compareLabels, compareStamps } from './compareText';

describe('compareCodeUnits', () => {
  it('orders ids, keys and fixed-width dates as they are written', () => {
    expect(['2026-12-09', '2026-01-02', '2025-12-31'].sort(compareCodeUnits)).toEqual(['2025-12-31', '2026-01-02', '2026-12-09']);
    expect(['2026-12', '2025-12', '2026-01'].sort((a, b) => compareCodeUnits(b, a))).toEqual(['2026-12', '2026-01', '2025-12']);
    expect(compareCodeUnits('a1', 'a1')).toBe(0);
    expect(compareCodeUnits('a1', 'a2')).toBe(-1);
    expect(compareCodeUnits('b', 'a')).toBe(1);
  });
});

describe('compareStamps', () => {
  // Ledger 1422: a whole-second stamp and a fractional one in the same second.
  // By code unit "12:05:00.500Z" would come first, because "." sorts before "Z".
  it('orders stamps by the time they name, whatever their shape', () => {
    expect(['2026-08-20T12:05:00.500Z', '2026-08-20T12:05:00Z'].sort(compareStamps)).toEqual(['2026-08-20T12:05:00Z', '2026-08-20T12:05:00.500Z']);
    expect(['2026-08-20T12:05:00.5+00:00', '2026-08-20T12:05:00+00:00'].sort(compareStamps)).toEqual(['2026-08-20T12:05:00+00:00', '2026-08-20T12:05:00.5+00:00']);
    expect(['2026-08-20T12:05:01Z', '2026-08-20T12:05:00.999Z', '2026-08-20T08:05:00-04:00'].sort(compareStamps))
      .toEqual(['2026-08-20T08:05:00-04:00', '2026-08-20T12:05:00.999Z', '2026-08-20T12:05:01Z']);
    expect(compareStamps('2026-08-20T12:05:00.999Z', '2026-08-20T12:05:01Z')).toBe(-1);
  });

  it('falls back to code units for the same instant and for a missing stamp', () => {
    expect(compareStamps('2026-08-20T12:05:00Z', '2026-08-20T12:05:00.000Z')).toBe(compareCodeUnits('2026-08-20T12:05:00Z', '2026-08-20T12:05:00.000Z'));
    expect(['2026-08-20T12:05:00Z', ''].sort(compareStamps)).toEqual(['', '2026-08-20T12:05:00Z']);
  });
});

describe('compareLabels', () => {
  it('gives the order localeCompare gives, in English and Spanish', () => {
    const names = ['Zoe', 'ángel', 'Álvaro', 'bea', 'Ñandú', 'nube'];
    for (const locale of [undefined, 'en', 'es']) {
      expect([...names].sort((a, b) => compareLabels(a, b, locale))).toEqual([...names].sort((a, b) => a.localeCompare(b, locale)));
    }
  });

  // Record 13510 (b): one collator per locale, not one per comparison.
  it('makes one collator per locale and reuses it for every comparison', () => {
    const RealCollator = Intl.Collator;
    let made = 0;
    class CountingCollator extends RealCollator {
      constructor(locales?: string | string[], options?: Intl.CollatorOptions) {
        super(locales, options);
        made += 1;
      }
    }
    Object.assign(Intl, { Collator: CountingCollator });
    try {
      const rows = Array.from({ length: 300 }, (_, index) => `Channel ${(index * 7919) % 300}`);
      rows.sort((a, b) => compareLabels(a, b, 'fr'));
      rows.sort((a, b) => compareLabels(a, b, 'fr'));
    } finally {
      Object.assign(Intl, { Collator: RealCollator });
    }
    expect(made).toBe(1);
  });
});

// Record 13510 (b): `localeCompare` in a sort held the Android JavaScript
// thread for seconds, because Hermes builds a collator for every call. Only
// compareText.ts may name `localeCompare` or build an `Intl.Collator`; the
// check reads the syntax tree, so comments do not count and aliases do:
// `.localeCompare(`, `.localeCompare.call(`, `['localeCompare']` and
// `new Intl.Collator(` inside a comparator are all found (ledger 1422).
function collatorUses(fileName: string, source: string): string[] {
  const tree = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const at = (node: ts.Node, what: string) => found.push(`${fileName}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} ${what}`);
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === 'localeCompare') at(node, 'localeCompare');
    else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text === 'localeCompare') at(node, "'localeCompare'");
    else if (ts.isPropertyAccessExpression(node) && node.name.text === 'Collator' && ts.isIdentifier(node.expression) && node.expression.text === 'Intl') at(node, 'Intl.Collator');
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'testing' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('phone app source', () => {
  it('catches every way of reaching a per-call collator, and not a comment', () => {
    const sample = [
      '// localeCompare in a comment is fine',
      "rows.sort((a, b) => a.name.localeCompare(b.name));",
      "rows.sort((a, b) => String.prototype.localeCompare.call(a, b));",
      "rows.sort((a, b) => a['localeCompare'](b));",
      "rows.sort((a, b) => new Intl.Collator('en').compare(a, b));",
    ].join('\n');
    expect(collatorUses('sample.ts', sample).map((entry) => entry.split(' ')[0])).toEqual(['sample.ts:2', 'sample.ts:3', 'sample.ts:4', 'sample.ts:5']);
  });

  it('sorts without localeCompare or a collator outside compareText.ts', () => {
    const root = resolve(__dirname, '../..');
    const offenders = [...sourceFiles(join(root, 'src')), ...sourceFiles(join(root, 'app'))]
      .map((path) => relative(root, path).replace(/\\/g, '/'))
      .filter((path) => path !== 'src/lib/compareText.ts')
      .flatMap((path) => collatorUses(path, readFileSync(join(root, path), 'utf8')));
    expect(offenders).toEqual([]);
    // Parses every source file, so it slows with the runner's other worker.
  }, 60_000);
});
