// #15531: the phone looks a fixed sentence up in its Spanish catalogue, and
// nativeCatalogLabel shows the English one when there is no entry. A sentence
// inside t('...') is checked by its type. One that reaches the screen through
// an Error, a constant, a function or a state setter is a plain string that
// nothing checked. This reads the source for those sentences and fails, naming
// the sentence and its file, until each has Spanish.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { nativeCatalogLabel } from './nativeUiCopy';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

// Every file that forwards a caught error's own words, and where those words
// come from. An entry with `from` prints them, so every sentence thrown there
// needs Spanish; `from: []` only compares them with words it knows and prints
// its own. A file missing here fails below: list it, with the files (and the
// functions, for a file that serves many screens) whose errors it can print.
type Source = { file: string; functions?: readonly string[]; errors?: readonly string[] };
const WRITER: Source = { file: '../../src/lib/sessionBoundWriter.js' };
const SIGN_IN: readonly Source[] = [{ file: 'src/services/passwordSignIn.ts' }, { file: 'src/lib/nativeAuthGate.ts' }, { file: 'src/services/sampleSession.ts' }, { file: 'src/lib/storeDemo.ts' }].filter((entry) => existsSync(`${REPO}apps/mobile/${entry.file}`));
const ATTACHMENTS: Source = { file: 'src/services/attachments.ts', errors: ['AttachmentError'] };
const FORWARDS: Record<string, { from: readonly Source[] }> = {
  'app/mfa-challenge.tsx': { from: SIGN_IN },
  'app/share-intake.tsx': { from: [{ file: 'src/services/secureShareIntake.ts' }, { file: 'app/share-intake.tsx' }, ATTACHMENTS] },
  'app/sign-in.tsx': { from: SIGN_IN },
  'src/components/AttachmentPanel.tsx': { from: [ATTACHMENTS, { file: 'src/components/AttachmentPanel.tsx' }] },
  'src/features/FeatureScreen.tsx': { from: [WRITER, { file: 'src/services/supabase.ts', functions: ['submitMobileBallotVote', 'requestMobileConnectionSetup'] }] },
  'src/features/LiveFeatureScreens.tsx': { from: [WRITER, { file: 'src/services/beHeard.ts' }] },
  'src/features/PasswordChangeCard.tsx': { from: [WRITER, { file: 'src/services/supabase.ts', functions: ['updateSignedInPassword', 'accountSession', 'accountAuthClient'] }] },
  'src/features/StewardDeskSectionsScreen.tsx': { from: [WRITER, { file: 'src/services/stewardDeskSections.ts' }] },
  'src/services/attachments.ts': { from: [ATTACHMENTS] },
  'src/services/secureShareIntake.ts': { from: [ATTACHMENTS] },
  'src/services/workFilterPresets.ts': { from: [{ file: 'src/services/workFilterPresets.ts' }] },
  'app/conversation/[id].tsx': { from: [] },
  'src/features/NativeAccountDeletion.tsx': { from: [] },
  'src/features/NoticeComposer.tsx': { from: [] },
  'src/features/OfflineAvailabilityScreen.tsx': { from: [] },
  'src/features/PreviewFeatureScreen.tsx': { from: [] },
  'src/features/SavedPulseCharts.tsx': { from: [] },
  'src/features/forms/LiveFormAttachments.tsx': { from: [] },
  'src/features/memberSupportNotice.ts': { from: [] },
  'src/features/staffCaseIntakeCopy.ts': { from: [] },
  'src/lib/chapterAdministration.ts': { from: [] },
  'src/lib/chapterHealth.ts': { from: [] },
  'src/lib/governanceShared.ts': { from: [] },
  'src/lib/invitationDeskLoadFailure.ts': { from: [] },
  'src/lib/sessionRestriction.ts': { from: [] },
  'src/lib/taskConversationReply.ts': { from: [] },
  'src/services/emailAuth.ts': { from: [] },
  'src/services/formFiles.ts': { from: [] },
};

// Sentences found in a checked place that no Spanish reader sees, and why.
const NOT_SHOWN: Record<string, string> = {
  'No signed-in person to read reports for.': 'the look after a lost answer says in its own words that the reports could not be read (#16114)',
  'The reports could not be read.': 'the look after a lost answer says in its own words that the reports could not be read (#16114)',
  'The held upload session is no longer current.': 'only the share-recovery test hook runs it',
  'The held upload no longer belongs to the current account.': 'only the share-recovery test hook runs it',
  'The exact held upload recovery is unavailable.': 'only the share-recovery test hook runs it',
  'The local session was not cleared.': 'only the share-recovery test hook runs it',
  'The auth meeting did not quarantine the exact held upload.': 'only the share-recovery test hook runs it',
  'Campaign scope is unavailable.': 'the filter card builds its key from a confirmed scope',
  'Your report was not sent. Check your connection and try again.': 'Be heard shows its own unconfirmed notice instead',
  'The composing account is no longer signed in.': 'civic screens print their own line by result code',
  'Sensitive content is unavailable. Contact an Admin.': 'issue screens print their own line by error code',
  'Your Pulse layout could not be checked.': 'the Pulse layout sheet prints its own line',
  'Your Pulse layout could not be saved.': 'the Pulse layout sheet prints its own line by reason',
  'Your Pulse layout sharing could not be checked.': 'the layout sharing card prints its own lines',
  'Auth server answer is unavailable.': 'read by the sign-in code, never printed',
  'Auth transport returned no response.': 'read by the sign-in code, never printed',
  'Account security request was interrupted.': 'read by the sign-in code, never printed',
  'Open Issue work to read the note.': 'compared with a stored notice, which Activity then rewrites',
  'Open One-on-ones to review your current schedule.': 'compared with a stored notice, which Activity then rewrites',
  'Setup requested. An operator must verify the chapter-owned provider before activation.': 'compared with a stored message, which the card then rewrites',
  'You’re not in a campaign yet. Your campaign Admin can add you to one.': 'chapterIdentityPresentation returns its Spanish beside it',
  'SAMPLE is unavailable. Try again.': 'the sign-in screen is in English',
  'Trouble signing in or with an invitation? Ask the person who invited you.': 'supportSignInText returns its Spanish beside it',
  'For your own situation, talk with your organizer, who can connect you with a qualified labor lawyer.': 'the fictional preview is in English',
  'The committee voted to plan a delegation on overnight staffing. Would you be one of the speakers?': 'the fictional preview is in English',
  'Bring the last two posted schedules on Thursday so we can see when each change went up.': 'the fictional preview is in English',
  'The health snapshot was not confirmed. Check the date, measures, and your leadership access.': 'the fictional preview is in English',
  'Campaign health could not be refreshed through your leadership scope.': 'the fictional preview is in English',
  // Shown, and translated under the words the placeholder becomes.
  '{} search could not be completed.': 'has an entry for worker and one for committee member',
};

// Legal texts keep their Spanish in their own tables, not in the catalogue.
const OWN_TABLES = /^src\/lib\/(?:legal(?!Reader)\w*|formHealthNotice)\.ts$/;

// What a failure asks of the change that added the sentence.
const HELP = 'Does a screen print this sentence? Then add its Spanish to nativeUiSpanish.json (kept sorted). If none does, add it to NOT_SHOWN in this file with the reason.';

type Found = { text: string; at: string };

function parse(file: string, root = ROOT): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(`${root}${file}`, 'utf8'), ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}
const at = (node: ts.Node, source: ts.SourceFile) => `${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}
function isFunction(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node);
}
const LANGUAGE_CHECK = /'es'|\bes\b|spanish/i;

/** The literal sentences an expression can be, apart from the ones a language check already pairs. */
function sentences(node: ts.Expression, source: ts.SourceFile): { node: ts.Node; text: string }[] {
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return sentences(node.expression, source);
  if (ts.isConditionalExpression(node)) return LANGUAGE_CHECK.test(node.condition.getText(source)) ? [] : [...sentences(node.whenTrue, source), ...sentences(node.whenFalse, source)];
  if (ts.isBinaryExpression(node)) return [...sentences(node.left, source), ...sentences(node.right, source)];
  if (ts.isStringLiteralLike(node)) return [{ node, text: node.text }];
  if (ts.isTemplateExpression(node)) return [{ node, text: node.head.text + node.templateSpans.map((span) => `{}${span.literal.text}`).join('') }];
  return [];
}
const isSentence = (text: string) => /^[A-ZÁÉÍÓÚ¿¡{].* .*[.?!…]$/s.test(text);

/** Every sentence made into an error in `source`: thrown, rejected or passed to super. */
function errorSentences(source: ts.SourceFile, { functions, errors }: Source = { file: '' }): Found[] {
  const found: Found[] = [];
  const read = (scope: ts.Node) => walk(scope, (node) => {
    let kind = '';
    if (ts.isNewExpression(node)) kind = node.expression.getText(source);
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.SuperKeyword) kind = 'super Error';
    if (!/Error$/.test(kind) || (errors && !errors.includes(kind))) return;
    const args = (node as ts.NewExpression | ts.CallExpression).arguments ?? [];
    // The attachment panel replaces a refused removal with its own line.
    if (kind === 'AttachmentError' && args[0]?.getText(source) === "'remove'") return;
    for (const arg of args) for (const { node: literal, text } of sentences(arg, source)) if (isSentence(text)) found.push({ text, at: at(literal, source) });
  });
  if (!functions) read(source);
  else for (const name of functions) {
    const declared = source.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name);
    if (!declared) throw new Error(`${source.fileName} no longer declares ${name}`);
    read(declared);
  }
  return found;
}

const SPEAKS = /^(?:set[A-Z]\w*|report\w*|say|queue\w*|announce\w*|failureNotice|successNotice)$/;
/** Every sentence handed to a setter, kept in a constant, returned, or named as an error or a message. */
function statusSentences(source: ts.SourceFile): Found[] {
  const found: Found[] = [];
  walk(source, (node) => {
    let values: ts.Expression[] = [];
    // A placeholder in a constant or a return is filled before it is looked
    // up, so its finished words are checked where they are built.
    let templates = false;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && SPEAKS.test(node.expression.text)) {
      values = [...node.arguments];
      templates = true;
    } else if (ts.isVariableDeclaration(node) && node.initializer) values = [node.initializer];
    else if (ts.isReturnStatement(node) && node.expression) values = [node.expression];
    else if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) values = [node.body];
    else if (ts.isPropertyAssignment(node) && /^(?:error|message|notice)$/.test(node.name.getText(source))) values = [node.initializer];
    for (const value of values) for (const { node: literal, text } of sentences(value, source)) {
      if (!isSentence(text) || (!templates && ts.isTemplateExpression(literal)) || spanishBeside(literal, source)) continue;
      found.push({ text, at: at(literal, source) });
    }
  });
  return found;
}
/** In a table that has an English and a Spanish side, or in a function that checks the language itself. */
function spanishBeside(node: ts.Node, source: ts.SourceFile): boolean {
  for (let up: ts.Node | undefined = node.parent; up; up = up.parent) {
    if (ts.isPropertyAssignment(up) && /^['"]?(?:en|es)['"]?$/.test(up.name.getText(source))) return true;
    if (ts.isVariableDeclaration(up) && /^(?:en|es)$|english|spanish|_(?:EN|ES)$/i.test(up.name.getText(source))) return true;
    if (ts.isConditionalExpression(up) && LANGUAGE_CHECK.test(up.condition.getText(source))) return true;
    if (isFunction(up) && up.body && ts.isBlock(up.body) && up.body.statements.some((line) => ts.isIfStatement(line) && LANGUAGE_CHECK.test(line.expression.getText(source)))) return true;
  }
  return false;
}

/** The files that forward the words of an error they caught, not only compare them. */
function forwardsCaughtWords(source: ts.SourceFile): boolean {
  let forwards = false;
  walk(source, (node) => {
    if (forwards || !ts.isPropertyAccessExpression(node) || node.name.text !== 'message') return;
    let owner: ts.Expression = node.expression;
    while (ts.isAsExpression(owner) || ts.isParenthesizedExpression(owner)) owner = owner.expression;
    if (!ts.isIdentifier(owner)) return;
    const name = owner.text;
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) || ts.isTypeOfExpression(parent) || ts.isSwitchStatement(parent)) return;
    if (ts.isBinaryExpression(parent) && /^[=!]==?$/.test(parent.operatorToken.getText(source))) return;
    if (ts.isCallExpression(parent) && /readsAs|\.(?:test|has)$/.test(parent.expression.getText(source))) return;
    // A screen also keeps the whole error in its state and prints it later.
    forwards = source.fileName.endsWith('.tsx') && /error|failure|cause/i.test(name);
    for (let up: ts.Node | undefined = parent; up && !forwards; up = up.parent) {
      if (ts.isCatchClause(up)) forwards = up.variableDeclaration?.name.getText(source) === name;
      else if (isFunction(up)) {
        const parameter = up.parameters.find((item) => item.name.getText(source) === name);
        const caught = ts.isCallExpression(up.parent) && /\.catch$/.test(up.parent.expression.getText(source));
        forwards = Boolean(parameter) && (caught || /\bunknown\b|Error\b/.test(parameter?.type?.getText(source) ?? ''));
      }
    }
  });
  return forwards;
}

const FILES = ['src', 'app'].flatMap((folder) => readdirSync(`${ROOT}${folder}`, { recursive: true, encoding: 'utf8' }).map((name) => `${folder}/${name.replaceAll('\\', '/')}`))
  .filter((name) => /\.tsx?$/.test(name) && !/\.test\.|\.d\.ts$|\/testing\//.test(name) && !name.endsWith('/nativeUiCopy.ts'))
  .sort();
const SOURCES = new Map(FILES.map((file) => [file, parse(file)]));
const sourceOf = (file: string) => SOURCES.get(file) ?? parse(file);

const inEnglish = (found: readonly Found[], translate = (text: string) => nativeCatalogLabel('es', text)) => [...new Set(found
  .filter(({ text }) => translate(text) === text && !Object.hasOwn(NOT_SHOWN, text))
  .map(({ text, at: place }) => `${place} "${text}"`))].sort();

const printed = [...new Set(Object.values(FORWARDS).flatMap(({ from }) => from))].flatMap((source) => errorSentences(sourceOf(source.file), source));
const status = FILES.filter((file) => !OWN_TABLES.test(file)).flatMap((file) => statusSentences(sourceOf(file)));

describe('sentences that reach the screen without t()', () => {
  it('lists every file that forwards the words of an error it caught', () => {
    expect([...SOURCES].filter(([, source]) => forwardsCaughtWords(source)).map(([file]) => file)).toEqual(Object.keys(FORWARDS).sort());
  });

  it('has Spanish for every error sentence a screen prints', () => {
    expect(printed.length).toBeGreaterThan(120);
    expect(inEnglish(printed), HELP).toEqual([]);
  });

  it('has Spanish for every status sentence set, kept, returned or answered', () => {
    expect(status.length).toBeGreaterThan(300);
    expect(inEnglish(status), HELP).toEqual([]);
  });

  it('keeps the not-shown list to sentences that are still there and still English', () => {
    const texts = new Set([...printed, ...status].map(({ text }) => text));
    expect(Object.keys(NOT_SHOWN).filter((text) => !texts.has(text) || nativeCatalogLabel('es', text) !== text)).toEqual([]);
  });

  it('fails on a new sentence and names it with its file', () => {
    const seeded = ts.createSourceFile('src/services/seeded.ts', [
      "const SAVED = 'The seed was saved.';",
      "function a() { throw new Error(busy ? 'The seed was lost.' : 'The demo is unavailable. Try again.'); }",
      "function b() { setNotice('The seed is late.'); setError(language === 'es' ? 'Se perdió.' : 'It was lost.'); }",
      "const copy = { en: { message: 'The seed grew.' }, es: { message: 'La semilla creció.' } };",
      'function c(name: string) { setError(`The seed ${name} is gone.`); }',
      "function d(cause: unknown) { return cause instanceof Error ? cause.message : ''; }",
    ].join('\n'), ts.ScriptTarget.Latest, true);
    expect(inEnglish([...errorSentences(seeded), ...statusSentences(seeded)])).toEqual([
      'src/services/seeded.ts:1 "The seed was saved."',
      'src/services/seeded.ts:2 "The seed was lost."',
      'src/services/seeded.ts:3 "The seed is late."',
      'src/services/seeded.ts:5 "The seed {} is gone."',
    ]);
    expect(forwardsCaughtWords(seeded)).toBe(true);
  });
});
