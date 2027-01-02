import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// UX-UNIONGROUND-PHONE-SAVE-RESULTS-NOT-SAID-ALOUD-20261230: a sentence handed to
// VoiceOver cannot be taken back when the phone locks or changes hands. So a
// notice whose sentence has a slot for somebody's name, words or number is said
// with other words (`spoken`), or not at all. This reads the sentences written
// where they are drawn; one that comes through a variable needs its screen's test.
const root = fileURLToPath(new URL('../../', import.meta.url));
const files = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const path = join(directory, entry.name);
  if (entry.isDirectory()) return entry.name === 'testing' || entry.name === 'node_modules' ? [] : files(path);
  return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [path] : [];
});
const SLOT = /\{(name|person|member|title|note|text|reference|number|group|chapter|email|now)\}/u;
// The slot is filled with the app's own word for a page or a desk, not with somebody's.
const OWN_WORDS = ['{title} is not on the phone yet', '{title} could not load', '{title} is loading', '{title} is not open to your role'];

function unsafe(source: string): string[] {
  const notices = [...source.matchAll(/<Notice\b[\s\S]*?<\/Notice>|<StateMessage\b[\s\S]*?\/>/gu)].map(([words]) => words)
    // `announce={typeof x === 'string'}`: a plain sentence is said, the one with a slot (an object) is only drawn.
    .filter((words) => !/\b(announce=\{(false|typeof \w+ === 'string')\}|spoken=)/u.test(words));
  const direct = [...source.matchAll(/\b(?:useAlertAnnouncement|useOutcomeAnnouncement)\((?!message)[^\n]*/gu)].map(([words]) => words)
    .filter((words) => !words.includes("'this person'") && !words.includes('somebody'));
  return [...notices, ...direct].flatMap((words) => [...words.matchAll(/'((?:[^'\\]|\\.)*)'/gu)].map(([, sentence]) => sentence ?? ''))
    .filter((sentence) => SLOT.test(sentence) && !OWN_WORDS.some((own) => sentence.startsWith(own)));
}

// The second way: on Android a live region says what is drawn in it, whatever the queue says.
const PRIVATE_FIELD = /\b\w+\??\.(title|name|fullName|displayName|memberLabel|memberName|reference|number|email)\b|\b(sentLine|listLine|scanResultCopy)\b/u;
// Status words of the app's own.
const OWN_REGIONS = ['NativeDeepLinkProofGate.tsx', 'RoleSwitchStatus.tsx', 'SigningOutStatus.tsx'];
// Found and written down, not repaired here.
const KNOWN_REGIONS = ['LiveCosignRequests.tsx'];

function regions(source: string): string[] {
  return [...source.matchAll(/<(View|Text|Body|Pressable)\b[^>]*accessibilityLiveRegion=[^>]*>/gu)].flatMap((opened) => {
    const rest = source.slice(opened.index + opened[0].length, opened.index + opened[0].length + 500);
    const end = rest.indexOf(`</${opened[1]}>`);
    const drawn = end < 0 ? rest : rest.slice(0, end);
    const found = SLOT.exec(drawn) ?? PRIVATE_FIELD.exec(drawn);
    return found ? [found[0]] : [];
  });
}

it('draws no private words in a live region', () => {
  const found = [join(root, 'src'), join(root, 'app')].flatMap(files)
    .filter((path) => ![...OWN_REGIONS, ...KNOWN_REGIONS].some((name) => path.endsWith(name)))
    .flatMap((path) => regions(readFileSync(path, 'utf8')).map((words) => `${relative(root, path)}: ${words}`));
  expect(found).toEqual([]);
  expect(regions("<View accessibilityLiveRegion=\"polite\"><Body>{t('{title} is done.', { title })}</Body></View>")).toEqual(['{title}']);
  expect(regions('<View accessibilityLiveRegion="assertive"><Heading>{copy.ask(item.title)}</Heading></View>')).toEqual(['item.title']);
  expect(regions('<View accessibilityLiveRegion="polite"><Body>{t(\'Saved.\')}</Body></View>{item.title}')).toEqual([]);
});

it('says no sentence with a slot for private words', () => {
  const found = [join(root, 'src'), join(root, 'app')].flatMap(files)
    .flatMap((path) => unsafe(readFileSync(path, 'utf8')).map((sentence) => `${relative(root, path)}: ${sentence}`));
  expect(found).toEqual([]);
});

it('sees such a sentence when there is one', () => {
  expect(unsafe("<Notice>{t('Gave {role} to {name}.', { name })}</Notice>")).toEqual(['Gave {role} to {name}.']);
  expect(unsafe("useAlertAnnouncement(t('Your report was sent: {title}.', { title }));")).toEqual(['Your report was sent: {title}.']);
  expect(unsafe("<Notice spoken={t('Saved.')}>{t('Gave {role} to {name}.', { name })}</Notice>")).toEqual([]);
});
