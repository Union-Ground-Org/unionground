// UX-UNIONGROUND-AUDIT-APPS-MIXED-ENGLISH-SPANISH-20261207 (#12858): members
// write channel threads and messages in their own language, and the app
// stores no language with them. An English reader saw Spanish-only rows in
// the inbox with nothing saying so, which read as untranslated app text
// (audit ios-coordinator-125, ios-steward-287, ios-vp-208, android-admin-159,
// android-advisor-158). The row now says the text is in Spanish. Nothing is
// translated or hidden: chapters and members write their own Spanish.
//
// The test is deliberately conservative, so a name or a borrowed word never
// labels an English row: Spanish opening punctuation (¿ ¡), or two signals
// among words that are Spanish and not English and an accented vowel or ñ (an
// accent alone is often a name, José).
import type { NativeUiText } from './nativeUiCopy';

const spanishPunctuation = /[¿¡]/;
const spanishLetters = /[ñÑáéíóúÁÉÍÓÚ]/;
// Only words that are Spanish and not also English or a common part of US
// place and family names (no el, los, las, del, con, hay, todo, favor, su,
// mi, ver, dos, nada or the given name una; #13027; nor
// reunion, para, como, tres, sus, algo, mis or hola, from its final).
const spanishWords = new Set([
  'que', 'por', 'unos', 'unas', 'gracias', 'pero', 'donde', 'cuando', 'esta', 'este', 'estoy', 'tengo', 'tiene',
  'puede', 'usted', 'ustedes', 'nosotros', 'hoy', 'aqui', 'tambien', 'muy', 'bien', 'todos', 'alguien', 'vamos',
  'buenos', 'buenas', 'dias', 'semana', 'turno', 'horario', 'clases', 'cambio', 'papeles', 'delegado', 'sindicato',
  'veces', 'cuatro', 'segun', 'articulo', 'pregunta', 'trabajo', 'horas', 'capitulo', 'anuncios',
]);

export function looksSpanish(text: string | null | undefined): boolean {
  const value = (text ?? '').trim();
  if (!value) return false;
  if (spanishPunctuation.test(value)) return true;
  const composed = value.normalize('NFC');
  const words = value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[a-z]+/g) ?? [];
  const signals = new Set(words.filter((word) => spanishWords.has(word))).size + (spanishLetters.test(composed) ? 1 : 0);
  return signals >= 2;
}

// #13057, the other direction: a Spanish reader is told when a row is written
// in English. Only English words that are not also Spanish words or common
// borrowings (no has, he, me, no, son, come, ok, email or app), and never when
// the same text looks Spanish, so an English name or brand in a Spanish
// message never labels it.
const englishWords = new Set([
  'the', 'and', 'with', 'you', 'your', 'will', 'have', 'this', 'that', 'what', 'when', 'where', 'there', 'their',
  'they', 'about', 'from', 'please', 'thanks', 'thank', 'would', 'should', 'could', 'been', 'were', 'was', 'are',
  'is', 'it', 'of', 'to', 'for', 'at', 'on', 'in', 'my', 'we', 'our', 'can', 'not', 'did', 'be', 'all', 'who',
  'how', 'why', 'if', 'just', 'see', 'do',
]);

// The listed English words in a text. Links and email addresses are left out,
// so an English link slug in a Spanish message does not count, and a word
// written all in capitals is an acronym (IT, ON, AT&T), not the English word
// (#13061).
function englishWordCount(text: string): number {
  const words = text.replace(/\S+(?:@|:\/\/)\S+|\bwww\.\S+/giu, ' ').normalize('NFD').replace(/\p{M}/gu, '').match(/[A-Za-z]+/g) ?? [];
  return new Set(words.filter((word) => !(word.length > 1 && word === word.toUpperCase())).map((word) => word.toLowerCase())
    .filter((word) => englishWords.has(word))).size;
}

export function looksEnglish(text: string | null | undefined): boolean {
  const value = (text ?? '').trim();
  if (!value || looksSpanish(value)) return false;
  return englishWordCount(value) >= 2;
}

export type ContentLanguageLabel = 'Spanish' | 'English';

/**
 * The label a reader sees beside a row written in the other language: an
 * English reader is told a row is in Spanish, a Spanish reader that it is in
 * English; none otherwise. The row's title and preview are judged together as
 * one text, so a direct conversation titled with a name is not labeled by it.
 * For a Spanish reader the last text (the preview or body) must itself hold an
 * English word, so an English channel name over a Spanish message does not
 * label the message English (#13061).
 */
export function contentLanguageLabel(readerLanguage: 'en' | 'es', ...texts: readonly (string | null | undefined)[]): ContentLanguageLabel | null {
  const present = texts.flatMap((value) => (value ? [value] : []));
  const text = present.join(' \n ');
  if (readerLanguage === 'en') return looksSpanish(text) ? 'Spanish' : null;
  return looksEnglish(text) && englishWordCount(present[present.length - 1] ?? '') >= 1 ? 'English' : null;
}

/**
 * The row's label as shown text: a prefix for its meta line ("Spanish · ",
 * "Inglés · ") and a suffix for its spoken label (", in Spanish",
 * ", en inglés"). Both are empty when the row is in the reader's language.
 */
export function contentLanguageCopy(t: NativeUiText, readerLanguage: 'en' | 'es', ...texts: readonly (string | null | undefined)[]): { prefix: string; spokenSuffix: string } {
  const label = contentLanguageLabel(readerLanguage, ...texts);
  if (!label) return { prefix: '', spokenSuffix: '' };
  return { prefix: `${t(label)} · `, spokenSuffix: `, ${t(label === 'Spanish' ? 'in Spanish' : 'in English')}` };
}
