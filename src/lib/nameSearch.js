// The one comparison for a typed search, on the website and both phones. A name is found however its letters were typed or saved:
// "Adrian" finds "Adrián" and "Adrián" finds "Adrian", in capitals or small
// letters. Only the comparison folds; a name is always shown as it was saved.
// private.fold_for_search is its twin in the database: the same marks come off
// in both. Free of a catalogue and of React, so the phones import it as is.

// The combining accents, and the vowel points of Hebrew and Arabic, which
// people leave out when they type. What is left is put together again, so a
// Korean syllable stays one character.
const MARKS = /[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670]/gu;

/**
 * @param {unknown} text
 * @returns {string}
 */
export function foldForSearch(text) {
  return String(text ?? "").normalize("NFD").replace(MARKS, "").normalize("NFC").toLowerCase();
}

/**
 * Whether the typed text stands in any one of the fields. Nothing typed finds
 * everything, as an empty search box shows the whole list.
 * @param {unknown} typed
 * @param {...unknown} fields
 * @returns {boolean}
 */
export function searchFinds(typed, ...fields) {
  const needle = foldForSearch(typed).trim();
  return !needle || fields.some((field) => foldForSearch(field).includes(needle));
}

const LATIN_LETTER = /[a-z]/;
const NON_WORD = /[^\p{L}\p{N}]+/gu;

/**
 * Space-padded word form of already-folded text, built once per indexed entry
 * so short-word search compares without refolding or splitting per keystroke.
 * @param {string} folded
 * @returns {string}
 */
export function wordFormForSearch(folded) {
  return ` ${String(folded ?? "").replace(NON_WORD, " ").trim()}`;
}

/**
 * Whether `typed` stands in any one of the fields, requiring a search of three
 * characters or fewer with a Latin letter to start a word so "ice" is not
 * found inside "voice", "notice" or "office", while digits-only
 * suffixes ("872" in "GR-2026-45872") and non-space scripts ("小明" in "王小明")
 * match anywhere.
 * @param {unknown} typed
 * @param {...unknown} fields
 * @returns {boolean}
 */
export function searchFindsWord(typed, ...fields) {
  const needle = foldForSearch(typed).replace(/\s+/g, " ").trim();
  if (!needle) return true;
  if (needle.length > 3 || !LATIN_LETTER.test(needle)) {
    return fields.some((field) => foldForSearch(field).includes(needle));
  }
  const target = wordFormForSearch(needle);
  return fields.some((field) => wordFormForSearch(foldForSearch(field)).includes(target));
}
