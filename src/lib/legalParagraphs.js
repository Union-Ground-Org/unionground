// A long legal body is shown
// as several paragraphs instead of one wall of text, on the website
// (src/components/LegalParagraphs.jsx) and in the phone apps' legal reader
// (apps/mobile/src/features/LegalDocumentScreen.tsx). Presentation only: the
// paragraphs are consecutive slices of the published string, cut at sentence
// ends, so joining them with a space gives back the exact text. No word is
// added, removed or changed (the instruments are versioned and pinned).

// Paragraphs stay under about seven lines at the page's measure.
const PARAGRAPH_CHARS = 420;
// Words that end in a full stop without ending a sentence ("U.S.", "EE. UU.").
const ABBREVIATION = /(?:^|[\s(])(?:[A-Z]{1,3}|[A-Z](?:\.[A-Z])+|e\.g|i\.e|etc|vs|No|Nos|St|Sr|Sra|Dr|Mr|Ms|Mrs|Inc|Ltd|approx|aprox|núm|art|Cal|Civ|Gov|Stat|Rev|Sec|Ch|Vol|Ed|Jr|Co|Corp|Dept|Art)$/;

// Offsets of the spaces that follow a sentence end and precede a new
// sentence (a capital letter, an opening ¿ or ¡, a digit or a quotation mark).
/** @param {string} text @returns {number[]} */
function sentenceBreaks(text) {
  /** @type {number[]} */
  const breaks = [];
  for (const match of text.matchAll(/([.!?])(["”’)]?) (?=[A-ZÁÉÍÓÚÑ¿¡“"0-9])/g)) {
    const end = match.index + match[1].length + match[2].length;
    if (match[1] === "." && ABBREVIATION.test(text.slice(0, match.index))) continue;
    breaks.push(end);
  }
  return breaks;
}

/** @param {string} text @returns {string[]} */
export function legalParagraphs(text) {
  if (typeof text !== "string" || text.length <= PARAGRAPH_CHARS + 60) return [text];
  /** @type {string[]} */
  const paragraphs = [];
  let start = 0, last = 0;
  for (const end of sentenceBreaks(text)) {
    if (end - start > PARAGRAPH_CHARS && last > start) {
      paragraphs.push(text.slice(start, last));
      start = last + 1;
    }
    last = end;
  }
  // The tail joins the paragraph before it when it is only a short sentence.
  if (text.length - start > PARAGRAPH_CHARS && last > start && text.length - last > 120) {
    paragraphs.push(text.slice(start, last));
    start = last + 1;
  }
  paragraphs.push(text.slice(start));
  return paragraphs;
}
