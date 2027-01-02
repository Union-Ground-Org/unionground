// Emergency rights on a page that was never read (record 16060): the alert to a
// Steward still goes out, with what the member types there.
// The notes and ticked steps of one situation, saved or typed.
export type RightsWork = { notes: string; completedSteps: number[] };

// The saved notes are asked for once more on the press, session check included, and for no longer than this.
export const READ_FIRST_MS = 3_000;
// A first reading that takes longer than this no longer keeps the button away.
export const SLOW_READ_MS = 3_000;

export const isBlankWork = (work: RightsWork) => !work.notes.trim() && work.completedSteps.length === 0;

const writtenLines = (notes: string) => notes.trim().split(/\r\n|\r|\n/);
const linesOf = (notes: string) => writtenLines(notes).map((line) => line.trim());
const standsAt = (all: string[], some: string[], start: number) => some.every((line, index) => all[start + index] === line);

/**
 * Do the lines of `part` stand in `whole`, together and in the same order? The beginning of a longer
 * line can be a correction, and "Closed" under "South gate" says nothing about the North gate.
 */
export function holdsLines(whole: string, part: string): boolean {
  const [all, some] = [linesOf(whole), linesOf(part)];
  return all.some((_, start) => standsAt(all, some, start));
}

/**
 * Two texts as one: the typed one above, whole, then the saved one, unless it stands in the
 * typed one as it is, and the ticks of both. A saved text that begins with the typed one, as
 * after an alert whose answer was lost, only adds what follows. Saved words beyond the length
 * are cut at a word, with `sign` where there is room for it. `rest` is what did not go.
 */
export function withSavedBelow(typed: RightsWork, saved: RightsWork, sign: string, max: number): RightsWork & { rest: string } {
  const top = typed.notes.trim();
  const typedLines = linesOf(top);
  const onTop = standsAt(linesOf(saved.notes), typedLines, 0) ? typedLines.length : 0;
  const below = holdsLines(top, saved.notes) ? '' : writtenLines(saved.notes).slice(onTop).join('\n');
  const gap = onTop ? '\n' : '\n\n';
  const completedSteps = [...new Set([...typed.completedSteps, ...saved.completedSteps])].sort((one, other) => one - other);
  const joined = [top, below].filter(Boolean).join(gap);
  if (joined.length <= max) return { notes: joined, completedSteps, rest: '' };
  const room = max - top.length - gap.length - sign.length - 1;
  const piece = room > 0 ? /^[^]*(?=\s)/.exec(below.slice(0, room + 1))?.[0].trimEnd() ?? '' : '';
  const signed = [top, [piece, sign].filter(Boolean).join('\n')].filter(Boolean).join(gap);
  return { notes: signed.length <= max ? signed : top, completedSteps, rest: below.slice(piece.length).trim() };
}

/** The first answer of these readings; null when none has one, or when `limit` is over. */
export function firstWithin<T>(readings: Promise<T | null>[], limit: number): Promise<T | null> {
  return new Promise((resolve) => {
    let open = readings.length;
    const clock = setTimeout(() => resolve(null), limit);
    const done = (answer: T | null) => {
      open -= 1;
      if (answer === null && open > 0) return;
      clearTimeout(clock);
      resolve(answer);
    };
    // swallow-ok: a reading that fails leaves the page unread, which the page says; the alert must still go out.
    for (const reading of readings) reading.then(done, () => done(null));
  });
}
