import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Two pull requests each added
// "Cases": "Casos" to the native Spanish catalogue at different places, git
// merged both cleanly, and JSON.parse keeps the last copy silently, so the
// file declared the key twice with nothing failing. This reads the raw text
// and refuses any key declared more than once, as tests/i18n.test.js does for
// the web catalogue.

/** The keys of a JSON object's top level, in order, duplicates kept. */
function topLevelKeys(text: string): string[] {
  const keys: string[] = [];
  let depth = 0;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      let end = index + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      const literal = text.slice(index, end + 1);
      let next = end + 1;
      while (next < text.length && /\s/.test(text[next] ?? '')) next += 1;
      if (depth === 1 && text[next] === ':') keys.push(JSON.parse(literal) as string);
      index = end + 1;
      continue;
    }
    if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') depth -= 1;
    index += 1;
  }
  return keys;
}

/** The catalogue sorted by key, written the way JSON.stringify writes it. */
function canonicalCatalogue(text: string): string {
  const entries = Object.entries(JSON.parse(text) as Record<string, string>);
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`;
}

const duplicates = (keys: string[]) => [...new Set(keys.filter((key, position) => keys.indexOf(key) !== position))];

const SORT_COMMAND = 'node -e "const f=\'apps/mobile/src/lib/nativeUiSpanish.json\',fs=require(\'fs\'),d=JSON.parse(fs.readFileSync(f,\'utf8\'));'
  + 'fs.writeFileSync(f,JSON.stringify(Object.fromEntries(Object.entries(d).sort(([a],[b])=>a<b?-1:a>b?1:0)),null,2)+\'\\n\')"';

/**
 * What is wrong with the raw catalogue, or null. A key declared twice is
 * reported on its own and first: the sort command parses the file, which keeps
 * only the last value and would silently drop the other translation.
 */
function catalogueProblem(text: string): string | null {
  const twice = duplicates(topLevelKeys(text));
  if (twice.length > 0) {
    return `nativeUiSpanish.json declares ${twice.map((key) => JSON.stringify(key)).join(', ')} more than once. `
      + 'Keep one entry per key with the right Spanish value before sorting; sorting keeps only the last value.';
  }
  if (text !== canonicalCatalogue(text)) {
    return `nativeUiSpanish.json is not sorted by key. From the repository root run: ${SORT_COMMAND}`;
  }
  return null;
}

describe('the native Spanish catalogue file', () => {
  it('declares every key once', () => {
    const raw = readFileSync(new URL('./nativeUiSpanish.json', import.meta.url), 'utf8');
    const keys = topLevelKeys(raw);
    // The scan sees every key the parser keeps, so it is reading the real top level.
    expect(new Set(keys).size).toBe(Object.keys(JSON.parse(raw) as Record<string, string>).length);
    expect(duplicates(keys), 'keys declared more than once in nativeUiSpanish.json: keep one entry per key with the right Spanish value, then sort').toEqual([]);
  });

  // Tooling ledger 901 (Nov 25, 2026): every new string used to land at the
  // same spot, so any two open phone pull requests that added one conflicted
  // as soon as either merged. Kept sorted by key in JSON.stringify's own
  // format, additions land apart and the fix-up is one command.
  it('keeps its keys sorted, in the canonical format', () => {
    const raw = readFileSync(new URL('./nativeUiSpanish.json', import.meta.url), 'utf8');
    expect(catalogueProblem(raw)).toBeNull();
  });

  it('reports a key declared twice before it offers the sort command', () => {
    // Two translations of one key: the sort command would keep "Casos" and drop "Expedientes".
    const twice = '{\n  "Cases": "Expedientes",\n  "Votes": "Votaciones",\n  "Cases": "Asuntos"\n}\n';
    expect(catalogueProblem(twice)).toMatch(/"Cases" more than once/);
    expect(catalogueProblem(twice)).not.toMatch(/node -e/);
    expect(catalogueProblem('{\n  "Votes": "Votaciones",\n  "Cases": "Asuntos"\n}\n')).toMatch(/not sorted by key[\s\S]*node -e/);
    expect(catalogueProblem('{\n  "Cases": "Asuntos",\n  "Votes": "Votaciones"\n}\n')).toBeNull();
  });

  it('refuses an unsorted or reformatted catalogue', () => {
    expect(canonicalCatalogue('{\n  "Votes": "Votaciones",\n  "Cases": "Asuntos"\n}\n'))
      .toBe('{\n  "Cases": "Asuntos",\n  "Votes": "Votaciones"\n}\n');
    const sorted = '{\n  "Cases": "Asuntos",\n  "Votes": "Votaciones"\n}\n';
    expect(canonicalCatalogue(sorted)).toBe(sorted);
    expect(canonicalCatalogue('{\n  "Cases": "Asuntos",\n\n  "Votes": "Votaciones"\n}\n')).toBe(sorted);
  });

  it('finds a key declared twice, and ignores colons and quotes inside values', () => {
    const seeded = '{\n  "Issues": "Asuntos",\n  "A \\"quoted\\" key": "x: y",\n  "Votes": "Votaciones",\n  "Issues": "Asuntos"\n}';
    expect(topLevelKeys(seeded)).toEqual(['Issues', 'A "quoted" key', 'Votes', 'Issues']);
    expect(duplicates(topLevelKeys(seeded))).toEqual(['Issues']);
    expect(duplicates(topLevelKeys('{ "a": { "b": 1, "b": 2 }, "c": [ { "a": 1 } ] }'))).toEqual([]);
  });
});
