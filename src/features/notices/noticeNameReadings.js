// Two groups whose names look alike are both treated as ambiguous in the notice
// audience picker. This reads a name the way it looks, through the repository's
// one table of look-alike letters, which is generated from the Unicode
// confusables data (UTS #39) for the catalog privacy filter and is
// never edited by hand. The website and both phone apps pass it to
// loadNoticeAudiences as context.nameReadings.
import { LOOK_ALIKE_LETTERS } from "../../../scripts/union-catalog/look-alike-letters.mjs";

const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const BASIC = /^[A-Za-z0-9]$/u;
const LATIN = /^\p{Script=Latin}$/u;
const MARK = /^\p{M}$/u;

// One reading of a word, or null when the word carries a letter of another
// script with no Latin look-alike: such a word is written in that script and
// is read only as written, so names in other scripts are never folded.
function readWord(word, lReading) {
  let read = "";
  for (const character of word) {
    if (BASIC.test(character) || LATIN.test(character) || MARK.test(character)) read += character;
    else if (LOOK_ALIKE_LETTERS.has(character)) {
      const letter = LOOK_ALIKE_LETTERS.get(character);
      // The data reads a palochka, a Ukrainian I or a Greek iota as "l"; it
      // looks like a capital I too.
      read += letter === "l" ? lReading : letter;
    } else return null;
  }
  return read;
}

function isFoldableWord(word) {
  for (const character of word) {
    if (!BASIC.test(character) && !LATIN.test(character) && !MARK.test(character) && !LOOK_ALIKE_LETTERS.has(character)) return false;
  }
  return true;
}

// Per-position lowercase readings of a visible group name. Each position holds
// 1 or 2 candidate letters, so mixed pairs such as "Illinois" and "ІӀlinois"
// (U+0406 + U+04C0) are compared independently per position in linear time
// without expanding 2^k permutations, while distinct Latin-only names ("Illinois"
// vs "lIllinois", "Mill" vs "Mili") stay disjoint.
function noticeNamePositions(visible) {
  const positions = [];
  const pushLiteral = (text) => {
    for (const character of text) {
      for (const lower of character.toLowerCase()) positions.push([lower]);
    }
  };
  let cursor = 0;
  for (const match of visible.matchAll(WORD)) {
    const start = match.index ?? 0;
    if (start > cursor) pushLiteral(visible.slice(cursor, start));
    const word = match[0];
    if (isFoldableWord(word)) {
      for (const character of word) {
        if (BASIC.test(character) || LATIN.test(character) || MARK.test(character)) {
          for (const lower of character.toLowerCase()) positions.push([lower]);
        } else {
          const letter = LOOK_ALIKE_LETTERS.get(character);
          positions.push(letter === "l" ? ["l", "i"] : [letter.toLowerCase()]);
        }
      }
    } else pushLiteral(word);
    cursor = start + word.length;
  }
  if (cursor < visible.length) pushLiteral(visible.slice(cursor));
  return positions;
}

/**
 * The ways a group's name can be read (case kept), given its visible form.
 * Two names that share a reading look alike. A name with no look-alike letter
 * has only itself.
 */
export function noticeNameReadings(visible) {
  const readings = new Set([visible]);
  for (const lReading of ["l", "I"]) readings.add(visible.replace(WORD, (word) => readWord(word, lReading) ?? word));
  return [...readings];
}
noticeNameReadings.positions = noticeNamePositions;
