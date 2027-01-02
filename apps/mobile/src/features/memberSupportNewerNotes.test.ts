import { describe, expect, it } from 'vitest';
import { decideRightsText, knowsStored, writtenOver, type RightsTrack } from './memberSupportNewerNotes';
import type { RightsWork } from './memberSupportUnreadPage';

// Which text the emergency form shows, decided anew at every reading of the page
// (record 16060). Every row stands once for the notes and once for the ticks.
const work = (notes: string, completedSteps: number[] = []): RightsWork => ({ notes, completedSteps });
const track = (before: RightsWork, sent: RightsWork[] = [], rest: Partial<RightsTrack> = {}): RightsTrack => ({
  before, sent: sent.map((item) => ({ work: item, stored: false })), late: [], ...rest,
});
const BEFORE = work('Stored first');
const SENT = work('Room 4.\nMy witness is Rosa.');
const NEWER = 'Ask about my shift.';

type Case = { row: string; typed: RightsWork; track: RightsTrack; stored: RightsWork; form: 'typed' | 'stored'; choose: boolean };
const cases: Case[] = [
  { row: '1 nothing typed, nothing sent', typed: BEFORE, track: track(BEFORE), stored: work(NEWER), form: 'stored', choose: false },
  { row: '1 ticks: nothing typed, nothing sent', typed: work('', [0]), track: track(work('', [0])), stored: work('', [1]), form: 'stored', choose: false },
  { row: '1 a text the server confirmed, replaced since', typed: SENT, track: track(BEFORE, [], { sent: [{ work: SENT, stored: true }] }), stored: work(NEWER), form: 'stored', choose: false },
  { row: '2 typed is what is stored', typed: work('Same words'), track: track(BEFORE, [SENT]), stored: work('Same words'), form: 'stored', choose: false },
  { row: '3 stored is what it was typed over', typed: work('More words'), track: track(BEFORE), stored: BEFORE, form: 'typed', choose: false },
  { row: '3 stored is one of the texts sent', typed: work('More words'), track: track(BEFORE, [work('x'), SENT]), stored: work('x'), form: 'typed', choose: false },
  { row: '3 back at the first text after something was sent', typed: BEFORE, track: track(BEFORE, [SENT]), stored: SENT, form: 'typed', choose: false },
  { row: '3 ticks: stored is what they were ticked over', typed: work('', [0, 1]), track: track(work('', [0])), stored: work('', [0]), form: 'typed', choose: false },
  { row: '3 an older save landed over the words of an answered alert', typed: SENT, track: track(SENT, [], { late: [work('Room 4.')] }), stored: work('Room 4.'), form: 'typed', choose: false },
  { row: '4 stored holds the text sent and a newer line', typed: SENT, track: track(BEFORE, [SENT]), stored: work(`${SENT.notes}\n${NEWER}`), form: 'stored', choose: false },
  { row: '4 ticks: stored holds the ticks sent and one more', typed: work('Room 4.', [0]), track: track(work(''), [work('Room 4.', [0])]), stored: work('Room 4.', [0, 1]), form: 'stored', choose: false },
  { row: '5 stored brings back a line taken out of the first text', typed: SENT, track: track(BEFORE, [SENT]), stored: work(`${SENT.notes}\nStored first`), form: 'stored', choose: true },
  { row: '5 stored brings back a line taken out of an earlier text sent', typed: work('x'), track: track(work(''), [work('x\ny'), work('x')]), stored: work('x\ny\nnew'), form: 'stored', choose: true },
  { row: '5 ticks: stored brings back a tick taken off', typed: work('Room 4.', [1]), track: track(work('', [0]), [work('Room 4.', [1])]), stored: work('Room 4.', [0, 1]), form: 'stored', choose: true },
  { row: '5 the server confirmed it and joined the removed line', typed: SENT, track: track(BEFORE, [], { sent: [{ work: SENT, stored: true }] }), stored: work(`${SENT.notes}\nStored first`), form: 'stored', choose: true },
  { row: '5 ticks without any notes: stored brings back a tick taken off', typed: work('', [1]), track: track(work('', [0]), [], { sent: [{ work: work('', [1]), stored: true }] }), stored: work('', [0, 1]), form: 'stored', choose: true },
  { row: '5 the only tick was taken off and saved: stored brings it back', typed: work('', []), track: track(work('', [0]), [], { sent: [{ work: work('', []), stored: true }] }), stored: work('', [0, 1]), form: 'stored', choose: true },
  { row: '1 emptied and saved, then replaced by something new', typed: work('', []), track: track(work('', [0]), [], { sent: [{ work: work('', []), stored: true }] }), stored: work(NEWER), form: 'stored', choose: false },
  { row: '6 emptied and sent without an answer, something new stored', typed: work('', []), track: track(work('', [0]), [work('', [])]), stored: work(NEWER), form: 'stored', choose: true },
  { row: '6 stored does not hold the text sent', typed: SENT, track: track(BEFORE, [SENT]), stored: work(NEWER), form: 'stored', choose: true },
  { row: '7 more than the text sent', typed: work(`${SENT.notes}\nThey took my badge.`), track: track(BEFORE, [SENT]), stored: work(`${SENT.notes}\n${NEWER}`), form: 'stored', choose: true },
  { row: '7 more than a text the server confirmed', typed: work(`${SENT.notes}\nThey took my badge.`), track: track(BEFORE, [], { sent: [{ work: SENT, stored: true }] }), stored: work(NEWER), form: 'stored', choose: true },
  { row: '8 less than the text sent, though stored holds it', typed: work('Room 4.'), track: track(BEFORE, [SENT]), stored: work(`${SENT.notes}\n${NEWER}`), form: 'stored', choose: true },
  { row: '8 ticks: one taken off since', typed: work('Room 4.', []), track: track(work(''), [work('Room 4.', [0])]), stored: work('Room 4.', [0, 1]), form: 'stored', choose: true },
  { row: '9 emptied after something was sent', typed: work(''), track: track(BEFORE, [SENT]), stored: work(`${SENT.notes}\n${NEWER}`), form: 'stored', choose: true },
  { row: '9 emptied, and it was empty before', typed: work(''), track: track(work(''), [SENT]), stored: work(`${SENT.notes}\n${NEWER}`), form: 'stored', choose: true },
  { row: '10 nothing was ever sent', typed: work('Typed'), track: track(BEFORE), stored: work(NEWER), form: 'stored', choose: true },
  { row: '10 one line taken out and another added', typed: work('Room 4.\nCome now.'), track: track(BEFORE, [SENT]), stored: work(NEWER), form: 'stored', choose: true },
  { row: '10 an older text sent is typed again', typed: work('x'), track: track(BEFORE, [work('x'), work('y')]), stored: work('x\nnew'), form: 'stored', choose: true },
];

describe('which text the emergency form shows', () => {
  it.each(cases)('$row', ({ typed, track: known, stored, form, choose }) => {
    const decided = decideRightsText(typed, known, stored);
    expect({ form: decided.form, choose: decided.choose }).toEqual({ form, choose });
    // What the next words are typed over is always what is stored now.
    expect(decided.track.before).toEqual(stored);
  });

  it('never leaves a newer line out without a choice', () => {
    for (const { typed, track: known, stored } of cases) {
      const { form, choose } = decideRightsText(typed, known, stored);
      const seen = [known.before, ...known.sent.map((item) => item.work), ...known.late].some((item) => JSON.stringify(item) === JSON.stringify(stored));
      if (!seen) expect(form === 'stored' || choose).toBe(true);
    }
  });

  it('keeps a text without an answer as one that may still land', () => {
    const decided = decideRightsText(SENT, track(BEFORE, [work('Room 4.'), SENT]), SENT);
    expect(decided.form).toBe('stored');
    expect(decided.track).toEqual({ before: SENT, sent: [], late: [work('Room 4.')] });
    const landed = decideRightsText(SENT, decided.track, work('Room 4.'));
    expect({ form: landed.form, choose: landed.choose }).toEqual({ form: 'typed', choose: false });
  });

  it('lets a field nobody touched follow the page, so that only ticking a step asks nothing', () => {
    const decided = decideRightsText(work('Old note.', [0]), track(work('Old note.')), work(NEWER));
    expect(decided).toMatchObject({ form: 'typed', choose: false, work: work(NEWER, [0]) });
  });

  it('asks about a touched field that was changed elsewhere as well', () => {
    expect(decideRightsText(work('Typed', [0]), track(work('Old note.')), work(NEWER))).toMatchObject({ form: 'stored', choose: true });
  });

  it.each<[string, RightsTrack, RightsWork, 'typed' | 'stored', RightsWork]>([
    ['nothing was typed or sent', track(BEFORE), work(NEWER), 'stored', work(NEWER)],
    ['an alert went out with the saved text and got no answer', track(BEFORE, [BEFORE]), work(NEWER), 'stored', work(NEWER)],
    ['the answered words are stored', track(BEFORE, [], { sent: [{ work: SENT, stored: true }] }), SENT, 'stored', SENT],
    ['an older save landed over the answered words', track(BEFORE, [], { sent: [{ work: work('Room 4.'), stored: false }, { work: SENT, stored: true }] }), work('Room 4.'), 'typed', SENT],
  ])('with no words of its own in the form: %s', (_what, known, stored, form, shown) => {
    expect(decideRightsText(null, known, stored)).toMatchObject({ form, choose: false, work: shown });
  });

  it('knows its own texts and no others', () => {
    const known = track(BEFORE, [SENT], { late: [work('x')] });
    expect([BEFORE, SENT, work('x'), work(NEWER)].map((item) => knowsStored(known, item))).toEqual([true, true, true, false]);
  });

  it('names the last confirmed text as the one an alert is written over', () => {
    expect(writtenOver(track(BEFORE, [SENT]))).toEqual({ over: BEFORE, sent: [SENT] });
    expect(writtenOver(track(BEFORE, [], { sent: [{ work: work('x'), stored: false }, { work: SENT, stored: true }, { work: work('y'), stored: false }] }))).toEqual({ over: SENT, sent: [work('y')] });
  });

  it('waits for the text sent last when an earlier one is stored', () => {
    const { track: next } = decideRightsText(SENT, track(BEFORE, [work('Room 4.'), SENT]), work('Room 4.'));
    expect(next).toEqual({ before: work('Room 4.'), sent: [{ work: SENT, stored: false }], late: [] });
  });
});
