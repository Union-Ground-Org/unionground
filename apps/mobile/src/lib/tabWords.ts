// UX-UNIONGROUND-PHONE-SECTION-TABS-BREAK-WORDS-20261223 (#15602, and the case
// tabs' line on #15526): four tabs leave a word about 75 points at the ordinary
// text size, so "Herramientas" (92) broke in two there and "Connections" (84)
// lost its last letter. The word fit's one average width a letter
// (lib/wordFit.ts) would also shrink words that do fit, so the tabs count each
// letter: a rounded-up advance, in ems, for the two bold faces a tab draws in
// (Public Sans, and Plus Jakarta Sans under Fern).
// largestTextSharedParts.screen.test.tsx measures the apps' tab words in both.
const LETTERS: readonly { letters: string; ems: number }[] = [
  { letters: "iljI.'", ems: 0.35 }, { letters: 'ftrJ1-/', ems: 0.45 }, { letters: 'zvsc', ems: 0.57 }, { letters: 'w', ems: 0.86 },
  { letters: 'm', ems: 0.93 }, { letters: 'M', ems: 0.96 }, { letters: 'W', ems: 1.1 },
];
const LOWER = 0.62;
const OTHER = 0.81;

/** The longest word's width in ems, a little over what the phone draws. */
export function longestTabWordEms(labels: readonly string[]): number {
  const words = labels.join(' ').normalize('NFD').replace(/\p{M}/gu, '').split(/\s+/);
  return Math.max(0, ...words.map((word) => [...word].reduce((sum, letter) =>
    sum + (LETTERS.find((group) => group.letters.includes(letter))?.ems ?? (/[a-z]/u.test(letter) ? LOWER : OTHER)), 0)));
}

/** The smallest a tab's words go, against their own size: 11 points for 14. */
const SMALLEST_TAB_TEXT = 11 / 14;

/** The font-size multiplier at which every word fits a tab whose line is `line` points wide, or undefined before it is measured. */
export function tabFit(labels: readonly string[], line: number, fontSize: number): number | undefined {
  const ems = longestTabWordEms(labels);
  if (!(line > 0) || ems === 0) return undefined;
  return Math.max(SMALLEST_TAB_TEXT, line / (ems * fontSize));
}
