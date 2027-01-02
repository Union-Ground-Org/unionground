import { holdsTypedWork } from '../../../../src/features/memberSupport/index.js';
import type { RightsWork } from './memberSupportUnreadPage';

// A text this phone sent, by a save or an alert. `stored`: the server said so.
export type SentWork = { work: RightsWork; stored: boolean };

// What this phone knows about one situation beside the words in its form. It is
// held with them, so it is still known after the page was left.
export type RightsTrack = {
  /** The saved text the words in the form were typed over. `unread`: no page had been read then. */
  before: RightsWork & { unread?: true };
  /** Sent since then, oldest first, saves and alerts alike. */
  sent: SentWork[];
  /** Sent earlier and never answered: the server may still store one over a newer text. */
  late: RightsWork[];
};

const sameNotes = (one: RightsWork, other: RightsWork) => one.notes.trim() === other.notes.trim();
const sameSteps = (one: RightsWork, other: RightsWork) => [...one.completedSteps].sort().join() === [...other.completedSteps].sort().join();
export const sameWork = (one: RightsWork, other: RightsWork) => sameNotes(one, other) && sameSteps(one, other);

const plain = ({ notes, completedSteps }: RightsWork): RightsWork => ({ notes, completedSteps });
const linesOf = (work: RightsWork) => work.notes.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);

// Does the stored text hold a line or a tick that the member had taken out?
function bringsBack(stored: RightsWork, typed: RightsWork, earlier: RightsWork[]): boolean {
  const lines = new Set(linesOf(typed));
  const storedLines = new Set(linesOf(stored));
  return earlier.some((work) => linesOf(work).some((line) => !lines.has(line) && storedLines.has(line))
    || work.completedSteps.some((step) => !typed.completedSteps.includes(step) && stored.completedSteps.includes(step)));
}

/** Did this phone send anything but the text the page already had? */
export const sentNew = (track: RightsTrack | null) => Boolean(track?.sent.some((item) => !sameWork(item.work, track.before)));

/** Is this stored text one the phone knows: typed over, or sent from here? */
export const knowsStored = ({ before, sent, late }: RightsTrack, stored: RightsWork) => sameWork(before, stored)
  || sent.some((item) => sameWork(item.work, stored)) || late.some((work) => sameWork(work, stored));

/** What an alert says it was written over, and what else went out from here since. */
export function writtenOver({ before, sent }: RightsTrack): { over: RightsTrack['before']; sent: RightsWork[] } {
  const last = sent.findLastIndex((item) => item.stored);
  return { over: last < 0 ? before : sent[last]!.work, sent: sent.slice(last + 1).map((item) => item.work) };
}

/**
 * Which text the form shows once the page was read (record 16060). Asked at
 * every reading, whatever the answer to a save or an alert was. `typed` is null
 * when the form holds no words of its own. `choose`: the typed words stand
 * beside the stored ones until the member picks. `work` is what the form shows,
 * `typed` the member's own words as they left them, for the choice beside it.
 */
export function decideRightsText(typed: RightsWork | null, track: RightsTrack, stored: RightsWork): { form: 'typed' | 'stored'; choose: boolean; work: RightsWork; typed: RightsWork; track: RightsTrack } {
  const { before, sent, late } = track;
  const last = sent.at(-1);
  const lateNow = late.some((work) => sameWork(work, stored));
  // Sent and answered, the words left the form; otherwise it held what was saved.
  let words = typed ?? (last?.stored ? last.work : plain(before));
  const own = words;
  let base: RightsWork = plain(before);
  if (!sentNew(track) && !lateNow) {
    // A field the member never touched follows the page, as everywhere (#16353).
    if (sameNotes(words, before)) { words = { ...words, notes: stored.notes }; base = { ...base, notes: stored.notes }; }
    if (sameSteps(words, before)) { words = { ...words, completedSteps: stored.completedSteps }; base = { ...base, completedSteps: stored.completedSteps }; }
  }
  const at = sent.findLastIndex((item) => sameWork(item.work, stored));
  const known = at >= 0 || lateNow || sameWork(before, stored);
  // What was sent before the stored text and got no answer may still land.
  const waiting = [...late.filter((work) => !sameWork(work, stored)), ...sent.slice(0, Math.max(at, 0)).filter((item) => !item.stored).map((item) => item.work)];
  const next: RightsTrack = known
    ? { before: stored, sent: sent.slice(at + 1), late: waiting }
    : { before: stored, sent: [], late: [...late, ...sent.filter((item) => !item.stored).map((item) => item.work)] };
  const show = (form: 'typed' | 'stored', choose = false) => ({ form, choose, work: form === 'typed' ? words : stored, typed: own, track: next });
  if (sameWork(words, stored)) return show('stored');
  // A late save is no news: the words it was stored over stay in the form.
  if (known || sameWork(base, stored)) return show('typed');
  if (last && sentNew(track) && sameWork(words, last.work)) {
    const back = bringsBack(stored, words, [before, ...sent.slice(0, -1).map((item) => item.work)]);
    // Ticks can stand without a word beside them, and everything can have been taken out.
    const blank = !words.notes.trim();
    const holds = blank ? words.completedSteps.length > 0 && words.completedSteps.every((step) => stored.completedSteps.includes(step)) : holdsTypedWork(stored, words);
    if (holds) return show('stored', back);
    return show('stored', !last.stored || (blank && !words.completedSteps.length && back));
  }
  return show('stored', true);
}
