import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { chapterVerificationCopy } from './chapterAdministrationCopy';
import spanish from './nativeUiSpanish.json';

// A single-line field cannot wrap its hint, so a long one is cut mid-word on
// the narrowest pane the app draws in: the iPhone Duo's cover beside its side
// controls, where a field in a card has about 290 points for 16 point text.
// "What the chapter and its members will r" was cut at the 38th letter there.
// A longer hint belongs in the field's label, the text above it or a
// multiline field.
const LONGEST_HINT = 36;

const root = fileURLToPath(new URL('../..', import.meta.url));
const catalog = spanish as Record<string, string>;

// Drawn only where the phone has no native date picker, which no iPhone lacks.
const FALLBACK_ONLY = new Set(['YYYY-MM-DD; required with grade and step']);

function screens(directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.tsx') && !entry.name.includes('.test.'))
    .map((entry) => join(entry.parentPath, entry.name));
}

/** Every `placeholder={t('…')}` on a TextInput that has no `multiline`. */
function singleLineHints(path: string): string[] {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hints: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === 'TextInput') {
      const props = new Map(node.attributes.properties.filter(ts.isJsxAttribute).map((prop) => [prop.name.getText(source), prop.initializer]));
      const value = props.get('placeholder');
      const call = value && ts.isJsxExpression(value) ? value.expression : undefined;
      const key = call && ts.isCallExpression(call) && call.arguments.length === 1 ? call.arguments[0] : undefined;
      if (!props.has('multiline') && key && ts.isStringLiteral(key)) hints.push(key.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hints;
}

describe('single-line hints on the iPhone Duo cover', () => {
  it('fit their field in both languages', () => {
    const hints = ['src', 'app'].flatMap(screens).flatMap(singleLineHints).filter((hint) => !FALLBACK_ONLY.has(hint));
    expect(hints).toContain('Union hall or meeting link');
    const tooLong = [...new Set(hints)].flatMap((hint) => [hint, catalog[hint] ?? hint]).filter((text) => text.length > LONGEST_HINT);
    expect(tooLong).toEqual([]);
  });

  it('fit the campaign connection note in both languages', () => {
    for (const copy of Object.values(chapterVerificationCopy)) expect(copy.notePlaceholder.length).toBeLessThanOrEqual(LONGEST_HINT);
  });
});
