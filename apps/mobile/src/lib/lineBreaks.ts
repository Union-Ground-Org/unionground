// UX-UNIONGROUND-AUDIT-APPS-TEXT-WRAP-AWKWARD-20261207 (#12874): display-only
// line-break rules for short native text. They change where a line may break,
// never what it says: a no-break space (U+00A0) reads and is spoken as a space,
// and a word joiner (U+2060) is invisible and silent. Apply them to the text a
// person sees, not to accessibility labels, keys or values sent to the server.

const NBSP = ' ';
const WORD_JOINER = '⁠';
const ZERO_WIDTH_SPACE = '​';

// A dash never starts a line ("… meeting\n— December 2026"), and a separator
// dot stays with the words before it.
export function keepDashesBack(text: string): string {
  return text.replace(/ ([—–]) /gu, `${NBSP}$1 `);
}

function keepSeparatorsBack(text: string): string {
  return text.replace(/ ([—–·]) /gu, `${NBSP}$1 `);
}

// A hyphenated word never breaks at its own hyphen ("sign-\nups").
export function keepHyphenatedWords(text: string): string {
  return text.replace(/(\p{L})-(?=\p{L})/gu, `$1-${WORD_JOINER}`);
}

// A long hyphenated run ("second-shift-swap-requests-and-coverage",
// "Wiśniewski-Hernández") may break after its hyphens. On Android the Messages
// row title did not break at a hyphen: a run too long for its line was cut
// between two letters, and a short word before it ("#") was left alone on a
// line. iPhone already breaks there. A run of fewer than `minimum` characters
// ("sign-ups") is left whole.
export function breakLongHyphenatedRuns(text: string, minimum = 16): string {
  return text.replace(/\S+/gu, (run) => (run.length < minimum ? run : run.replace(/([\p{L}\p{N}])-(?=[\p{L}\p{N}])/gu, `$1-${ZERO_WIDTH_SPACE}`)));
}

// A slashed role name never breaks at its slash ("coordinador/\na de quejas";
// record 14689, area 2).
export function keepSlashedWords(text: string): string {
  return text.replace(/(\p{L})\/(?=\p{L})/gu, `$1/${WORD_JOINER}`);
}

// A Spanish word written for both genders keeps its ending ("Delegado/\na").
// Only the ending after the slash is held, so a web address may still break.
export function keepGenderEndings(text: string): string {
  return text.replace(/(\p{L})\/(?=(?:[aeo]s?)(?![\p{L}\p{N}/]))/gu, `$1/${WORD_JOINER}`);
}

// The last word never sits alone on a line, unless it is long enough to fill
// most of one.
function keepLastWords(text: string, longest = 12): string {
  return text.replace(/ (\S{1,12})$/u, (match, word: string) => (word.length <= longest ? `${NBSP}${word}` : match));
}

// A title or sentence: no leading dash, no break inside a hyphenated word, no
// lone last word.
export function wrapTitle(text: string | null | undefined): string {
  if (!text) return '';
  return keepLastWords(keepHyphenatedWords(keepSeparatorsBack(text)));
}

// Running text: no break inside a hyphenated word, and the last line is never a
// single short word.
export function wrapProse(text: string | null | undefined): string {
  if (!text) return '';
  return keepLastWords(keepHyphenatedWords(text));
}

// A date, time, zone or number with its unit stays on one line ("Dec 15",
// "4:00 PM EST", "p. m.", "412 Larch"), and each " · " part stays with the part
// before it.
export function wrapMeta(text: string | null | undefined): string {
  if (!text) return '';
  return keepSeparatorsBack(text)
    .replace(/\b([ap])\. m\./giu, `$1.${NBSP}m.`)
    .replace(/(\d) (?=(?:[AP]M|[ap]\.|[A-Z]{2,5}\b|\p{L}{1,4}\b))/gu, `$1${NBSP}`)
    .replace(/\b(\p{L}{3,10}\.?) (?=\d)/gu, `$1${NBSP}`)
    .replace(/(\b[AP]M|[ap]\.\u00a0m\.) (?=[A-Z]{2,5}\b)/gu, `$1${NBSP}`);
}

// A Spanish clock time keeps its "a. m." or "p. m." in one piece, and beside
// its figure ("7:15 a. / m." on Android at the largest text). English is as
// written.
export function keepDayHalves(text: string): string {
  return text.replace(/(\d) ([ap])\. m\./gu, `$1${NBSP}$2.${NBSP}m.`);
}

// Where a time has less room than itself (the booking hours steppers), only the
// two halves of "a. m." stay together: it may break before them, never inside,
// with or without a time zone behind ("10:00 / a. m. GMT-5").
export function keepHalvesTogether(text: string): string {
  return text.replace(/ ([ap])\. m\./gu, ` $1.${NBSP}m.`);
}

// A chart row's name (#12874, area 7: "Brightwater Community Living · Healthy
// · Dec 1, / 2026" split its date): the date stays whole, each " · " part
// stays with the part before it, and the last word never sits alone. A plain
// name with no " · " parts keeps only a slashed role name whole.
export function wrapRowLabel(text: string | null | undefined): string {
  if (!text) return '';
  if (!text.includes(' · ')) return keepSlashedWords(text);
  return keepLastWords(wrapMeta(text));
}

// The width a row keeps for its name, so no word of it breaks beside a figure:
// 130 points at the ordinary text size, more as the text grows, and never more
// than the row itself has.
export function rowNameRoom(textScale: number, rowWidth: number): number {
  return Math.min(130 * textScale, Math.max(0, rowWidth));
}

// The same for a row of a Pulse card, whose page and card take 72 points of the
// window: the name's room, and how wide its figure may be. Past the first large
// text sizes the figure takes a line of its own, so it needs the whole row.
export function pulseRowRoom(textScale: number, windowWidth: number, lead = 0): { name: { minWidth: number; maxWidth: '100%' }; figure: { maxWidth: '50%' | '100%' } } {
  return { name: { minWidth: rowNameRoom(textScale, windowWidth - 72 - lead), maxWidth: '100%' }, figure: { maxWidth: textScale > 1.3 ? '100%' : '50%' } };
}

// A short place or name ("Birchwood House", "Brightwater – Heron Street")
// stays on one line; a long one keeps its house number with the street and its
// last two words together.
export function wrapPlace(text: string | null | undefined, longest = 28): string {
  if (!text) return '';
  if (text.length <= longest) return text.replace(/ /gu, NBSP);
  const joined = keepLastWords(keepHyphenatedWords(text.replace(/(\d) (?=\p{L})/gu, `$1${NBSP}`)), longest);
  // Words joined past the room a line has are let go: a run wider than its line
  // is cut between two letters, which is worse than a street without its number.
  return joined.split(' ').map((run) => (run.length <= longest ? run : run.replaceAll(NBSP, ' ').replaceAll(WORD_JOINER, ''))).join(' ');
}

// The shared Heading and Body take each platform's own wrapping, and only on
// that platform: on iPhone the standard line-break strategy, which never leaves
// one lone word on the last line (React Native defaults to none); on Android
// the balanced strategy, which evens the line lengths.
export function platformTextWrap(os: string): { lineBreakStrategyIOS?: 'standard'; textBreakStrategy?: 'balanced' } {
  if (os === 'ios') return { lineBreakStrategyIOS: 'standard' };
  if (os === 'android') return { textBreakStrategy: 'balanced' };
  return {};
}

// A short set of choice chips (#12874, area 3: the search scopes left "Ballots"
// alone on a second row) lays out as an even grid instead of wrapping freely:
// four short choices as two rows of two, five or six as rows of three. Long
// labels, or more than six choices, keep the free wrap, where a grid cell
// would squeeze the words.
export function evenChipColumns(labels: readonly string[], longest = 14): number | null {
  const count = labels.length;
  if (count < 4 || count > 6) return null;
  if (labels.some((label) => label.length > longest)) return null;
  return count === 4 ? 2 : 3;
}

// Choices too long for three to a row (#12874, area 8: the member support
// tabs wrapped 2 + 3 and its three situations 2 + 1): four to eight long
// choices go two to a row, and two or three long choices one to a row, so no
// choice is left alone beside an empty gap. Short choices keep
// evenChipColumns, or the free wrap.
export function longChipColumns(labels: readonly string[], longest = 14): number | null {
  const count = labels.length;
  if (count < 2 || count > 8 || !labels.some((label) => label.length > longest)) return null;
  return count <= 3 ? 1 : 2;
}

// Many choices (record 12874, area 10: the ten analytics tabs wrapped into
// three ragged rows of 4, 3 and 3): seven to twelve choices go two to a row,
// an odd last one spanning the row, so the set reads as a grid of tabs rather
// than a cloud of chips.
export function manyChipColumns(labels: readonly string[]): number | null {
  const count = labels.length;
  return count >= 7 && count <= 12 ? 2 : null;
}

// A record title that runs on after its subject (record 12874, area 12, with
// #12780: the case header "Handover notes missing at the start of shift ·
// Colleen M…" ran out of its two lines). The subject is the text before the
// first " · "; the rest (a person, a place, a reference) can take a line of its
// own, without any part listed in `omit` (one the screen already shows). A
// title with no " · " part is all subject.
export function titleAndTail(text: string | null | undefined, omit: readonly string[] = []): { subject: string; tail: string | null } {
  if (!text) return { subject: '', tail: null };
  const at = text.indexOf(' · ');
  if (at <= 0 || at + 3 >= text.length) return { subject: text, tail: null };
  const rest = text.slice(at + 3).split(' · ').filter((part) => part && !omit.includes(part));
  return { subject: text.slice(0, at), tail: rest.length ? rest.join(' · ') : null };
}

// A web address in running text (#12874, area 6: "example.org/ privacy/
// deletion-request" broke after its first slash) moves to the next line whole
// instead of breaking at a slash or hyphen. A word joiner after each slash and
// hyphen inside the address keeps it together; the words around it still wrap.
export function keepAddressesWhole(text: string | null | undefined): string {
  if (!text) return '';
  return text.replace(/\b(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[\w\-./]*)?/giu, (address) => address.replace(/([/-])(?=\S)/gu, `$1${WORD_JOINER}`));
}
