import { describe, expect, it } from 'vitest';

import { nativeUiSpanish } from './nativeUiCopy';

// #15873: the Spanish vote pages said boleta and votación, sondeo and encuesta,
// sección and campaña, afiliados and miembros for the same things. The words
// are in docs/contracts/standards-index.md, 2.3. The invitation screens still
// say sección: their test is on the review gate's list, so their words go with
// the next change that needs the gate.
const entries = Object.entries(nativeUiSpanish) as [string, string][];
const keysWith = (word: RegExp, english: RegExp) => entries.filter(([key, spanish]) => english.test(key) && word.test(spanish)).map(([key]) => key);

describe('one Spanish word for each thing in voting', () => {
  it.each([
    ['a vote is a votación', /\bboletas?\b/iu, /./u],
    ['a worker is a miembro', /\bafiliad[oa]s?\b/iu, /./u],
    ['a campaign is a capítulo', /\bsecci[oó]n\b/iu, /^(?!.*invit).*\bchapter\b/iu],
    ['a pulse survey is an encuesta rápida', /\b(?:pulsos?|sondeos?)\b/iu, /\bpulses? (?:survey|campaign)|\bballots? (?:and|or) pulses?\b/iu],
  ])('%s', (_, word, english) => {
    expect(keysWith(word, english)).toEqual([]);
  });
});
