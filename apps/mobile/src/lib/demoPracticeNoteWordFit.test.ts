// Ledgers 1183, 1186 and 1187: in Spanish every demo practice note opens with
// "Práctica de demostración:", and at the largest accessibility text a
// full-width line split "demostración:" from its colon. Each note's Body now
// takes the app's word fit (#6929), which grows the text only while its
// longest word fits the line. This reads each screen's syntax tree, not its
// exact text, so a reformat does not break it; a note that loses fitWords, or
// a new note added without it, does. The Messages header's own sizes are
// measured in src/features/messagesOrganizeSheet.screen.test.tsx.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SCREENS: readonly string[] = [
  'app/messages.tsx',
  'app/reminders.tsx',
  'src/features/LiveLivedInScreens.tsx',
  'src/features/LiveFeatureScreens.tsx',
  'src/features/FeatureScreen.tsx',
  'src/features/ProfilePhoneCard.tsx',
];

type Note = { file: string; line: number; fitWords: boolean };

// A Body whose children name a demo practice note, directly or through the
// Events description that holds one (calendarDescription).
function demoNotes(file: string): Note[] {
  const path = fileURLToPath(new URL(`../../${file}`, import.meta.url));
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const notes: Note[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === 'Body') {
      const children = node.children.map((child) => child.getText(source)).join('');
      if (/Demo practice:/.test(children) || /\bcalendarDescription\b/.test(children)) {
        const fitWords = node.openingElement.attributes.properties
          .some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(source) === 'fitWords');
        notes.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, fitWords });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return notes;
}

describe('demo practice notes keep their longest word whole at large text sizes', () => {
  const notes = SCREENS.flatMap(demoNotes);

  it('finds every note this fix covers', () => {
    const perFile = Object.fromEntries(SCREENS.map((file) => [file, notes.filter((note) => note.file === file).length]));
    expect(perFile).toEqual({
      'app/messages.tsx': 1,
      'app/reminders.tsx': 1,
      'src/features/LiveLivedInScreens.tsx': 4,
      'src/features/LiveFeatureScreens.tsx': 1,
      'src/features/FeatureScreen.tsx': 1,
      'src/features/ProfilePhoneCard.tsx': 1,
    });
  });

  it.each(SCREENS)('gives each note in %s the word fit', (file) => {
    const missing = notes.filter((note) => note.file === file && !note.fitWords).map((note) => `${note.file}:${note.line}`);
    expect(missing).toEqual([]);
  });
});
