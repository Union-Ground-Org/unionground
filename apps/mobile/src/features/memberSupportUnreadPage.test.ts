import { afterEach, describe, expect, it, vi } from 'vitest';
import { firstWithin, isBlankWork, withSavedBelow } from './memberSupportUnreadPage';

const SIGN = '[Older notes cut here: too long.]';
const MAX = 4_000;
const join = (typed: string, saved: string, steps: [number[], number[]] = [[], []]) =>
  withSavedBelow({ notes: typed, completedSteps: steps[0] }, { notes: saved, completedSteps: steps[1] }, SIGN, MAX);

const GATES = 'North gate\nClosed until noon\nSouth gate\nClosed';
const CORRECTED = 'North gate\nClosed\nSouth gate\nClosed';

describe('typed words above the saved ones', () => {
  it('puts the typed words first and keeps the ticks of both', () => {
    expect(join('Room 4. Come now.', 'My locker is 12.', [[2], [0, 2]])).toEqual({ notes: 'Room 4. Come now.\n\nMy locker is 12.', completedSteps: [0, 2], rest: '' });
  });

  // "Closed" under the South gate says nothing about the North gate: the saved words are left out
  // only where all of them stand in the typed ones, together and in the same order.
  it.each([
    ['a correction whose line also stands elsewhere', CORRECTED, GATES, `${GATES}\n\n${CORRECTED}`],
    ['the same lines in another order', 'Dock closed\nGate open', 'Gate open\nDock closed', 'Gate open\nDock closed\n\nDock closed\nGate open'],
    ['saved words that share one line', 'Room 4.\nMy locker is 12.', 'Room 4.\nCome now.', 'Room 4.\nCome now.\n\nRoom 4.\nMy locker is 12.'],
    ['saved words with an empty line', 'Badge taken.\n\nMy locker is 12.', 'Room 4.', 'Room 4.\n\nBadge taken.\n\nMy locker is 12.'],
    ['saved words that stand in the typed ones as they are', 'South gate\nClosed', GATES, GATES],
    ['saved words that the worker wrote on', CORRECTED, `They took my badge.\n${CORRECTED}\nCome now.`, `They took my badge.\n${CORRECTED}\nCome now.`],
    ['typed words that stand further down in the saved ones', GATES, 'Closed', `Closed\n\n${GATES}`],
    // After an alert whose answer was lost the saved words can begin with the typed ones.
    ['only what follows where the saved words begin with the typed ones', 'Room 4.\nCome now.\n\nMy locker is 12.', 'Room 4.\nCome now.', 'Room 4.\nCome now.\n\nMy locker is 12.'],
    ['the saved line break there', 'Room 4.\nMy locker is 12.', 'Room 4.', 'Room 4.\nMy locker is 12.'],
  ])('joins %s, and the joined text to itself', (_what, saved, typed, both) => {
    expect(join(typed, saved)).toMatchObject({ notes: both, rest: '' });
    expect(join(both, saved)).toMatchObject({ notes: both, rest: '' });
  });

  it('cuts what follows the typed words where the saved ones begin with them, and doubles nothing', () => {
    const top = 'Room 4. Come now.';
    const more = Array.from({ length: 900 }, (_, index) => `w${index}`).join(' ');
    const { notes, rest } = join(top, `${top}\n${more}`);
    expect(notes.length).toBeLessThanOrEqual(MAX);
    expect(notes.startsWith(`${top}\nw0 w1`)).toBe(true);
    expect(notes.endsWith(SIGN)).toBe(true);
    expect(`${notes.slice(top.length + 1, -SIGN.length - 1)} ${rest}`).toBe(more);
  });

  it.each([
    ['Room 4', 'Room 42 now', true],
    ['Call 555-01', 'Call 555-0123', true],
    // The beginning of a typed line can be a newer, shorter correction from another device.
    ['Called John', 'Called John Smith at 5', true],
    ['Loading dock closed', 'Loading dock closed until noon', true],
    ['Room 4.', 'Room 4. Come now.', true],
    ['Room 4', 'Room 4', false],
    ['  Room 4 ', 'Room 4', false],
    ['Come now', 'They come now', true],
  ])('puts "%s" below "%s" unless the very same line is there', (saved, typed, below) => {
    expect(join(typed, saved).notes).toBe(below ? `${typed}\n\n${saved}` : typed);
  });

  it('keeps the typed words whole at every length, stays inside the limit and loses no saved word', () => {
    for (const typed of [0, 1, 2_000, 3_960, 3_965, 3_998, 4_000]) for (const saved of [1, 33, 1_998, 2_000, 4_000]) {
      const top = 't'.repeat(typed);
      const words = 'word '.repeat(900).slice(0, saved).trim();
      const { notes, rest } = join(top, words);
      expect(notes.length).toBeLessThanOrEqual(MAX);
      expect(notes.startsWith(top)).toBe(true);
      const went = notes.slice(top.length).replace(SIGN, '').trim();
      expect([went, rest].filter(Boolean).join(' ')).toBe(words);
    }
  });

  it('knows a form with nothing in it', () => {
    expect(isBlankWork({ notes: ' \n', completedSteps: [] })).toBe(true);
    expect(isBlankWork({ notes: '', completedSteps: [0] })).toBe(false);
  });
});

describe('a reading that may not hold the alert up', () => {
  afterEach(() => { vi.useRealTimers(); });
  const never = () => new Promise<string>(() => undefined);
  const failed = async (): Promise<string> => { throw new Error('offline'); };
  it('gives the first answer there is, and nothing when all fail', async () => {
    await expect(firstWithin([failed(), Promise.resolve('read')], 3_000)).resolves.toBe('read');
    await expect(firstWithin([Promise.resolve(null), Promise.resolve('read')], 3_000)).resolves.toBe('read');
    await expect(firstWithin([never(), Promise.resolve('read')], 3_000)).resolves.toBe('read');
    await expect(firstWithin([failed(), Promise.resolve(null)], 3_000)).resolves.toBeNull();
  });
  it('stops waiting after the limit', async () => {
    vi.useFakeTimers();
    const answered = vi.fn();
    void firstWithin([never(), failed()], 3_000).then(answered);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(answered).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(answered).toHaveBeenCalledExactlyOnceWith(null);
  });
});
