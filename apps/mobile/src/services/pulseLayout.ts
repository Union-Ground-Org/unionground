import type { Session } from '@supabase/supabase-js';
import { withReadDeadline } from '../lib/readDeadline';
import { createCapturedSessionRpcClient } from './supabase';

// #8927 slice 3: the person's own Pulse layout, read with get_pulse_layout and
// written with save_pulse_layout (20261113148000). The server binds both to the
// caller, their organization and their currently selected chapter, rechecks the
// hat, and returns only entries whose key it still offers (a lost role, a
// removed built chart or another chapter's key is never returned). A write is
// a whole replacement; NULL goes back to the standard set.
export type PulseLayoutEntry = { key: string; pinned: boolean };
export type PulseLayout = { customized: boolean; entries: PulseLayoutEntry[]; options: string[];
  /** Absent where the server has no layout sharing yet; the screen then offers none. */
  shared?: boolean };
// #14614: a layout someone in the chapter shares, already cut
// by the server to the cards this person is offered now (never the sharer's
// built charts). Using it is an ordinary save of these entries.
export type SharedPulseLayout = { share: string; name: string | null; entries: PulseLayoutEntry[] };
export type LayoutRpc = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown; status?: number }> };

const READ_FAILED = 'Your Pulse layout could not be checked.';
const SAVE_FAILED = 'Your Pulse layout could not be saved.';
const SHARE_FAILED = 'Your Pulse layout sharing could not be checked.';
const SHARE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type PulseLayoutSaveFailure = 'not-saved' | 'sign-in' | 'refused' | 'unconfirmed';
export class PulseLayoutSaveError extends Error {
  constructor(readonly reason: PulseLayoutSaveFailure) { super(SAVE_FAILED); }
}

function pulseSaveFailure(error: unknown, status?: number): PulseLayoutSaveFailure {
  if (status === 0 || status === 502 || status === 503 || status === 504) return 'unconfirmed';
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  // A dropped database connection says nothing about the write, whatever the status.
  if (typeof code === 'string' && /^(?:08...|57P..|PGRST00[013])$/.test(code)) return 'unconfirmed';
  if (status === 401 || code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303') return 'sign-in';
  if (status === 403 || code === '42501') return 'refused';
  if (typeof status === 'number' && status >= 400 && status < 500) return 'not-saved';
  return typeof code === 'string' && /^(?:[0-9A-Z]{5}|PGRST\d{3})$/.test(code) ? 'not-saved' : 'unconfirmed';
}
const KEY = /^[a-z0-9:_-]{1,80}$/;
const MAX_ENTRIES = 64;

export function pulseLayoutClient(session: Session): LayoutRpc { return createCapturedSessionRpcClient(session); }
export const fixedLayoutKey = (id: string) => `fixed:${id}`;
export const savedLayoutKey = (id: string) => `saved:${id}`;
// #8927 slice 3: a ready-made chart's card id is its own layout key
// (ready:<chart>); today's cards are fixed:<id>. Both are cards on the Pulse
// and move among each other; built charts (saved:) are listed apart.
export const cardLayoutKey = (id: string) => (id.startsWith('ready:') ? id : fixedLayoutKey(id));
const cardOfKey = (key: string) => (key.startsWith('fixed:') ? key.slice(6) : key.startsWith('ready:') ? key : null);
export const layoutKind = (key: string) => (key.startsWith('saved:') ? 'saved' : 'card');

export function parsePulseLayout(value: unknown): PulseLayout {
  const row = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!row || typeof row.customized !== 'boolean' || !Array.isArray(row.entries) || !Array.isArray(row.options)) throw new Error(READ_FAILED);
  const offered: unknown[] = row.options, listed: unknown[] = row.entries;
  const options = [...new Set(offered.flatMap((key) => typeof key === 'string' && KEY.test(key) ? [key] : []))];
  const seen = new Set<string>(), entries: PulseLayoutEntry[] = [];
  for (const item of listed) {
    const entry = item && typeof item === 'object' ? item as Record<string, unknown> : {};
    if (typeof entry.key !== 'string' || typeof entry.pinned !== 'boolean' || !options.includes(entry.key) || seen.has(entry.key)) continue;
    seen.add(entry.key); entries.push({ key: entry.key, pinned: entry.pinned });
  }
  return { customized: row.customized, entries: entries.slice(0, MAX_ENTRIES), options, ...(typeof row.shared === 'boolean' ? { shared: row.shared } : {}) };
}

// A malformed answer fails the read; a share with no usable card is dropped.
export function parseSharedPulseLayouts(value: unknown): SharedPulseLayout[] {
  if (!Array.isArray(value)) throw new Error(SHARE_FAILED);
  const rows: unknown[] = value;
  return rows.flatMap((item) => {
    const row = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : null;
    if (!row || typeof row.share !== 'string' || !SHARE_ID.test(row.share) || !Array.isArray(row.entries) || !(row.name === null || typeof row.name === 'string')) throw new Error(SHARE_FAILED);
    const listed: unknown[] = row.entries, seen = new Set<string>(), entries: PulseLayoutEntry[] = [];
    for (const candidate of listed) {
      const entry = candidate && typeof candidate === 'object' ? candidate as Record<string, unknown> : {};
      if (typeof entry.key !== 'string' || !KEY.test(entry.key) || entry.key.startsWith('measure:') || typeof entry.pinned !== 'boolean' || seen.has(entry.key)) continue;
      seen.add(entry.key); entries.push({ key: entry.key, pinned: entry.pinned });
    }
    const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim().slice(0, 120) : null;
    return entries.length ? [{ share: row.share, name, entries: entries.slice(0, MAX_ENTRIES) }] : [];
  });
}

// The standard Pulse as layout entries, in the order the screen shows it,
// then every other key the server offers, so the first change a person makes
// starts from what they were looking at and depends on nothing still loading:
// a card whose figures arrive later (weekly history) or a built chart the
// phone has not listed yet stays on, and keys this screen never draws are
// kept untouched. Ready-made charts are not in the standard set: a person adds
// them from Customize, so a first change never switches one on unasked.
export function standardLayoutEntries(cardIDs: readonly string[], chartIDs: readonly string[], options: readonly string[]): PulseLayoutEntry[] {
  const keys = [...cardIDs.filter((id) => !id.startsWith('ready:')).map(fixedLayoutKey), ...chartIDs.map(savedLayoutKey)].filter((key) => options.includes(key));
  return [...new Set([...keys, ...options.filter((key) => !key.startsWith('ready:'))])].slice(0, MAX_ENTRIES).map((key) => ({ key, pinned: false }));
}

// Moves an entry past the nearest visible entry of the same kind (today's
// cards and built charts are listed apart). Entries the phone cannot show stay
// where they are, so a change never drops what the server still holds.
export function moveLayoutEntry(entries: PulseLayoutEntry[], key: string, direction: -1 | 1, visible: ReadonlySet<string>): PulseLayoutEntry[] {
  const from = entries.findIndex((entry) => entry.key === key);
  if (from < 0) return entries;
  const kind = layoutKind(key);
  let to = from + direction;
  while (to >= 0 && to < entries.length && !(visible.has(entries[to]!.key) && layoutKind(entries[to]!.key) === kind)) to += direction;
  if (to < 0 || to >= entries.length) return entries;
  const next = [...entries];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}
// What get_pulse_layout answers for a saved list once some of its cards are no
// longer offered (20261221024000): those cards are gone, and a list that lost
// its last card is the standard Pulse. An empty list stays the person's choice.
export function layoutAsRead(entries: PulseLayoutEntry[] | null, options: readonly string[]): PulseLayoutEntry[] | null {
  const offered = entries && entries.filter((entry) => options.includes(entry.key));
  return entries?.length && !offered?.length ? null : offered;
}
// What the person did at one press in Customize (#16622). A move keeps the cards
// of its kind that were above and below it afterwards, the nearest one first. A
// copy keeps the shared entries, and which of them this phone draws. whole: the
// layout an Undo put back, or the standard set.
export type PulseAct =
  | { kind: 'add'; key: string; replaces?: string } | { kind: 'off'; key: string } | { kind: 'pin'; key: string; pinned: boolean }
  | { kind: 'move'; key: string; direction: -1 | 1; above: string[]; below: string[] }
  | { kind: 'copy'; entries: PulseLayoutEntry[]; cards: string[] } | { kind: 'whole' };
// from: what was on screen, and standard when that was the standard set. to: what the press made of it.
export type PulseStep = { act: PulseAct; from: PulseLayoutEntry[]; standard: boolean; to: PulseLayoutEntry[] | null };
const sameLayout = (a: PulseLayoutEntry[], b: PulseLayoutEntry[]) => JSON.stringify(a) === JSON.stringify(b);
// The presses that still stand: one that goes back to an earlier layout (an
// Undo, or the opposite press) ends what came between, and the standard set
// ends everything before it.
export function standingPulseSteps<T extends PulseStep>(made: readonly T[]): T[] {
  let steps: T[] = [];
  for (const step of made) {
    const { to } = step;
    const back = steps.findIndex((earlier) => to ? sameLayout(earlier.from, to) && !(earlier.standard && !to.length) : earlier.standard);
    steps = back < 0 ? [...steps, step] : steps.slice(0, back);
  }
  return steps.slice(Math.max(0, steps.findLastIndex((step) => step.to === null)));
}
// One press on another layout. The same layout, less withdrawn cards, gives what
// the press gave; otherwise only the card that was pressed changes its place.
// The layout itself comes back when there is nothing to do, and undefined when a
// moved card has no neighbour left to go beside.
function repeatPulseStep({ act, from, to }: PulseStep, on: PulseLayoutEntry[], options: readonly string[]): PulseLayoutEntry[] | null | undefined {
  const offered = (entries: PulseLayoutEntry[]) => entries.filter(({ key }) => options.includes(key));
  if (act.kind === 'whole') return to && (layoutAsRead(to, options) ?? on);
  if (act.kind === 'copy') {
    const shared = offered(act.entries), keys = new Set(shared.map(({ key }) => key));
    return [...shared, ...on.filter(({ key }) => layoutKind(key) === 'saved' && !keys.has(key)).map(({ key }) => ({ key, pinned: false }))];
  }
  // A withdrawn card is not added, and then the card it replaces stays too.
  if (act.kind === 'add' && !options.includes(act.key)) return on;
  if (to && sameLayout(offered(from), on)) return sameLayout(offered(to), on) ? on : offered(to);
  const has = (key: string) => on.some((entry) => entry.key === key), card = on.find((entry) => entry.key === act.key);
  if (act.kind === 'add') return card ? on : [...on.filter(({ key }) => key !== act.replaces), { key: act.key, pinned: false }];
  if (!card) return on;
  if (act.kind === 'off') return layoutWithout(on, act.key);
  if (act.kind === 'pin') return card.pinned === act.pinned ? on : on.map((entry) => (entry === card ? { ...entry, pinned: act.pinned } : entry));
  // Beside the card it passed, on the side it was moved to, or else beside its nearest neighbour that is here.
  const passed = act.direction === 1 && has(act.above[0] ?? '');
  const next = passed ? undefined : act.below.find(has), beside = next ?? act.above.find(has);
  if (beside === undefined) return undefined;
  const place = (entries: PulseLayoutEntry[], key: string) => entries.findIndex((entry) => entry.key === key);
  if ((place(on, act.key) < place(on, beside)) === (next !== undefined)) return on;
  const rest = layoutWithout(on, act.key), at = place(rest, beside) + (next === undefined ? 1 : 0);
  return [...rest.slice(0, at), card, ...rest.slice(at)];
}
// Which of the moved cards without their place are still so after one more press:
// those still there that it did not move itself. A whole layout gives every card its place.
export function stillUnplaced(keys: readonly string[], act: PulseAct, next: PulseLayoutEntry[] | null): string[] {
  if (act.kind === 'copy' || act.kind === 'whole') return [];
  return keys.filter((key) => next?.some((entry) => entry.key === key) && !(act.kind === 'move' && act.key === key));
}
// #16622: the presses since the last saved layout, made again on that layout as
// the server offers it now. steps: those that were repeated, for a next time;
// back: where an Undo of the last one goes; unplaced: the moved cards that are
// there, but not in their place. Null when nothing is left to make again. saved
// is the read just made: it says whether that layout is the person's own or the
// standard set, which it also is once the last card of an own layout was withdrawn.
export function repeatPulseSteps<T extends PulseStep>(made: readonly T[], saved: Pick<PulseLayout, 'customized' | 'options'>): { steps: T[]; entries: PulseLayoutEntry[] | null; back: PulseLayoutEntry[] | null; unplaced: string[] } | null {
  const { options } = saved, standard = !saved.customized;
  const standing = standingPulseSteps(made), first = made[0], last = standing.at(-1);
  if (!first || !last) return null;
  const offered = (entries: PulseLayoutEntry[]) => entries.filter(({ key }) => options.includes(key)), start = offered(first.from);
  const run = (list: T[]) => {
    let entries: PulseLayoutEntry[] | null = start, onStandard = standard;
    const steps: T[] = []; let unplaced: string[] = [];
    for (const step of list) {
      const from: PulseLayoutEntry[] = entries ?? offered(step.from), to = repeatPulseStep(step, from, options);
      unplaced = stillUnplaced(unplaced, step.act, to === undefined ? from : to);
      if (to === undefined && step.act.kind === 'move') unplaced.push(step.act.key);
      if (to === undefined || to === from) continue;
      steps.push({ ...step, from, standard: onStandard, to }); entries = to; onStandard = to === null;
    }
    return { steps, entries, unplaced };
  };
  let done = run(standing);
  // A copy none of whose shared cards is left would only delete the person's own
  // cards: it is not made again, and what came after it goes on the layout before it.
  const copies = standing.flatMap(({ act }, index) => (act.kind === 'copy' ? [{ index, cards: act.cards }] : [])), copy = copies.at(-1);
  if (copy && !done.entries?.some(({ key }) => copy.cards.includes(key))) {
    if (copy.index === standing.length - 1) return null;
    done = run([...standing.slice(0, copies[0]!.index), ...standing.slice(copy.index + 1)]);
  }
  const { steps, entries, unplaced } = done, end = steps.at(-1);
  // Nothing to change, or every card of the change was withdrawn and it would empty the Pulse.
  if (!end || (entries ? !standard && sameLayout(entries, start) : standard) || (entries && !entries.length && last.to?.length)) return null;
  // A copy and the standard set go back to the layout that is saved, not to one that never was.
  const toSaved = end.act.kind === 'copy' || end.to === null;
  return { steps, entries, unplaced, back: toSaved ? (standard ? null : start) : end.standard ? null : end.from };
}
export function layoutWithout(entries: PulseLayoutEntry[], key: string): PulseLayoutEntry[] { return entries.filter((entry) => entry.key !== key); }

type Showable = { id: string; drawable: boolean };
// What the Pulse draws. Without a saved layout nothing changes. With one, a
// card the layout names but the person cannot see now (not offered any more,
// not loaded, or with no figures that may be shown) is skipped: never drawn
// empty, never counted. A card the server offers no key for keeps its place.
// Built charts are never taken off or skipped by a layout (the stored layout
// has no "off" mark, so a chart built later would vanish, and one with no rows
// draws its own withheld note and controls, as on Main): the layout orders
// them, the rest follow in their own order, and each keeps its own pin, which
// also decides Home. saved: null means the built-chart slots show as today.
export function arrangePulse(layout: PulseLayout | null, cards: readonly Showable[], charts: readonly string[]): { pinned: string[]; cards: string[]; saved: string[] | null } {
  if (!layout?.customized) return { pinned: [], cards: cards.map((card) => card.id), saved: null };
  const fixed = layout.entries.flatMap((entry) => { const id = cardOfKey(entry.key); return id === null ? [] : [{ id, pinned: entry.pinned }]; }).filter((entry) => cards.some((card) => card.id === entry.id && card.drawable));
  const placed = layout.entries.filter((entry) => entry.key.startsWith('saved:')).map((entry) => entry.key.slice(6));
  return {
    pinned: fixed.filter((entry) => entry.pinned).map((entry) => entry.id),
    cards: [...fixed.filter((entry) => !entry.pinned).map((entry) => entry.id), ...cards.filter((card) => !layout.options.includes(cardLayoutKey(card.id)) && !card.id.startsWith('ready:')).map((card) => card.id)],
    saved: [...placed, ...charts.filter((id) => !placed.includes(id))].filter((id) => charts.includes(id)),
  };
}

// One session per signed-in person, organization, chapter and hat (the screen
// remounts when any of them changes, and pauses this one). Calls run one at a
// time, every one under the existing read deadline. A write waits for the one
// before it; writes queued behind it collapse to the latest layout, and a
// layout equal to the last confirmed one is not sent again. After a write
// whose answer was lost, a pause, or the start of any read, nothing more is
// written until a fresh read has said what the server holds.
export function createPulseLayoutSession(client: LayoutRpc, chapterID: string, hat: string) {
  let tail: Promise<unknown> = Promise.resolve();
  let verified = false, epoch = 0, generation = 0;
  let confirmed: string | null = null;
  let pending: { entries: PulseLayoutEntry[] | null; promise: Promise<void>; epoch: number } | null = null;
  const call = async (name: 'get_pulse_layout' | 'save_pulse_layout' | 'share_pulse_board' | 'list_shared_pulse_boards', args: Record<string, unknown>) => {
    let result: Awaited<ReturnType<LayoutRpc['rpc']>>;
    const saving = name === 'save_pulse_layout' || name === 'share_pulse_board';
    const other = name === 'get_pulse_layout' ? READ_FAILED : SHARE_FAILED;
    try { result = await withReadDeadline(Promise.resolve(client.rpc(name, { p_chapter_id: chapterID, ...args, p_hat: hat }))); }
    catch { throw saving ? new PulseLayoutSaveError('unconfirmed') : new Error(other); }
    if (result.error) throw saving ? new PulseLayoutSaveError(pulseSaveFailure(result.error, result.status)) : new Error(other);
    return result.data;
  };
  const readShared = async () => parsePulseLayout(await call('get_pulse_layout', {})).shared === true;
  function run<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task, task);
    tail = result.catch(() => undefined); // swallow-ok: the caller receives this rejection; the queue only moves on
    return result;
  }
  return {
    // Each read starts a new generation: writes queued before it are dropped,
    // and every write is refused until this read lands, so nothing is written
    // that was not built on the last verified read. A failed read, or an older
    // read landing while a newer one is out, leaves writes refused.
    load(): Promise<PulseLayout> {
      const mine = ++generation;
      verified = false; epoch += 1;
      return run(async () => {
        const layout = parsePulseLayout(await call('get_pulse_layout', {}));
        if (mine === generation) { confirmed = JSON.stringify(layout.customized ? layout.entries : null); verified = true; }
        return layout;
      });
    },
    save(entries: PulseLayoutEntry[] | null): Promise<void> {
      if (!verified) return Promise.reject(new PulseLayoutSaveError('not-saved'));
      if (pending && pending.epoch === epoch) { pending.entries = entries; return pending.promise; }
      const slot = { entries, epoch, promise: Promise.resolve() };
      slot.promise = run(async () => {
        if (pending === slot) pending = null;
        if (!verified || slot.epoch !== epoch) throw new PulseLayoutSaveError('not-saved');
        const body = JSON.stringify(slot.entries);
        if (body === confirmed) return;
        try { await call('save_pulse_layout', { p_entries: slot.entries }); }
        catch (error) { verified = false; epoch += 1; throw error; }
        confirmed = body;
      });
      pending = slot;
      return slot.promise;
    },
    // Background or unmount: drop queued writes and require a fresh read
    // before writing again. A write already sent still finishes first.
    pause() { verified = false; epoch += 1; },
    // #14614: share this person's layout row with the chapter
    // (or stop), and read what others share for the phone. In line with the
    // writes, one call at a time; neither changes the entries.
    share(shared: boolean): Promise<boolean> {
      return run(async () => {
        try {
          const row = await call('share_pulse_board', { p_shared: shared });
          const value = row && typeof row === 'object' && !Array.isArray(row) ? (row as Record<string, unknown>).shared : undefined;
          if (value !== shared) throw new PulseLayoutSaveError('unconfirmed');
          return shared;
        } catch (error) {
          if (!(error instanceof PulseLayoutSaveError) || error.reason !== 'unconfirmed') throw error;
          // The answer was lost, so the share may stand. Ask what is true now;
          // only a read that fails too leaves it unconfirmed.
          let now: boolean;
          try { now = await readShared(); } catch { throw error; }
          if (now !== shared) throw new PulseLayoutSaveError('not-saved');
          return shared;
        }
      });
    },
    sharedNow(): Promise<boolean> { return run(readShared); },
    listShared(): Promise<SharedPulseLayout[]> {
      return run(async () => parseSharedPulseLayouts(await call('list_shared_pulse_boards', { p_surface: 'phone' })));
    },
  };
}
export type PulseLayoutSession = ReturnType<typeof createPulseLayoutSession>;
