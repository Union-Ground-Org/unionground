import { expect, it } from 'vitest';
import { COMPASS_NO_SOURCE_KEYS, compassAssistantCatalogue } from '../../../../src/lib/i18n/compassAssistant.js';
import { COMPASS_NO_SOURCE_REPLIES, compassReplyText } from './compassReplyText';

const catalogue: Readonly<Record<'en' | 'es', Readonly<Record<string, string>>>> = compassAssistantCatalogue;
const keys: readonly string[] = Object.values(COMPASS_NO_SOURCE_KEYS);
// The server answers with the catalogue's English (compassNoSourceAnswer; tests/compass-reader-role-referral.test.js).
// Its file is not imported here: it needs packages that the phone's own install does not have.
const sent: readonly string[] = keys.map((key) => catalogue.en[key] ?? '');
const [member = ''] = sent;

it('holds the same sentences as the website, in both languages', () => {
  expect(COMPASS_NO_SOURCE_REPLIES.map(([english]) => english)).toEqual(keys.map((key) => catalogue.en[key]));
  // The Spanish names the screen and the committee as the phone does.
  const named = (text: string | undefined) => text?.replace('Derechos de organización', 'Derechos de organización').replace(/Pide a tu miembro del comité que/u, 'Pide al comité que');
  expect(COMPASS_NO_SOURCE_REPLIES.map(([, spanish]) => spanish)).toEqual(keys.map((key) => named(catalogue.es[key])));
});

it('shows every no-source reply the server can send in Spanish, and leaves the English alone', () => {
  expect(sent).toHaveLength(3);
  for (const answer of sent) {
    expect(compassReplyText({ answer, sources: [] }, 'es')).toContain('No tengo una fuente verificada para esa pregunta');
    expect(compassReplyText({ answer, sources: [] }, 'en')).toBe(answer);
  }
});

it('leaves every other answer, and any answer with sources, as sent', () => {
  expect(compassReplyText({ answer: 'Ask for vacation in writing.', sources: [] }, 'es')).toBe('Ask for vacation in writing.');
  expect(compassReplyText({ answer: member, sources: [{}] }, 'es')).toBe(member);
});
