// @vitest-environment jsdom
// #14120: a staff Home's period read, month first, read again for a new unit
// or Try again; a late answer for an earlier unit is dropped and a failed or
// malformed answer reads as failed, never as numbers.
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Reply = { data: unknown; error: unknown };
const reads = vi.hoisted(() => ({ calls: [] as Array<[string, unknown]>, pending: [] as Array<(reply: Reply) => void> }));
vi.mock('../../services/supabase', () => ({
  createCapturedSessionRpcClient: () => ({
    rpc: (name: string, args: unknown) => {
      reads.calls.push([name, args]);
      return new Promise<Reply>((resolve) => { reads.pending.push(resolve); });
    },
  }),
}));
const session = vi.hoisted(() => ({ user: { id: 'person-1' } }));
const live = vi.hoisted(() => ({ refreshing: false, chapterID: 'alder', refreshChapterMemberships: vi.fn(async () => {}) }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ session, refreshing: live.refreshing, refreshChapterMemberships: live.refreshChapterMemberships,
  chapterMemberships: ['alder', 'birch', 'cedar'].map((chapterID) => ({ chapterID, name: chapterID, selected: chapterID === live.chapterID })) }) }));
import { useStaffDeskTrends, type StaffDeskTrendsState } from './useStaffDeskTrends';

const payload = (unit: string) => ({
  unit, timeZone: 'America/New_York', floor: 25, periods: [{ start: '2026-11-01' }, { start: '2026-12-01' }],
  figures: { eventsHeld: { unit: 'count', goodWhen: 'up', history: [30, 32], reasons: [null, null] } },
});

let root: Root, host: HTMLDivElement, latest: StaffDeskTrendsState | null = null;
function Probe({ role }: { role: 'admin' | 'advisor' | null }) { latest = useStaffDeskTrends(role); return null; }
async function mount(role: 'admin' | 'advisor' | null = 'admin') { await act(async () => { root.render(h(Probe, { role })); }); }
async function answer(index: number, reply: Reply) { await act(async () => { reads.pending[index]!(reply); await Promise.resolve(); }); }

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  reads.calls.length = 0; reads.pending.length = 0; latest = null; live.refreshing = false; live.chapterID = 'alder'; live.refreshChapterMemberships.mockClear();
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('useStaffDeskTrends (#14120)', () => {
  it('reads nothing for a desk without period figures', async () => {
    await mount(null);
    expect(latest).toBeNull();
    expect(reads.calls).toEqual([]);
  });

  it("reads the month first, with only the unit, then shows that read's figures", async () => {
    await mount();
    expect(reads.calls).toEqual([['get_admin_desk_trends', { p_unit: 'month' }]]);
    expect(latest).toMatchObject({ unit: 'month', status: 'loading', trends: null });
    await answer(0, { data: payload('month'), error: null });
    expect(latest?.status).toBe('ready');
    expect(latest?.trends?.figures.map((figure) => figure.value)).toEqual([32]);
  });

  it('reads again for a new unit and drops a late answer for the earlier one', async () => {
    await mount();
    await act(async () => { latest!.setUnit('week'); });
    expect(reads.calls.at(-1)).toEqual(['get_admin_desk_trends', { p_unit: 'week' }]);
    await answer(0, { data: payload('month'), error: null });
    expect(latest).toMatchObject({ unit: 'week', status: 'loading', trends: null });
    await answer(1, { data: payload('week'), error: null });
    expect(latest?.trends?.unit).toBe('week');
  });

  it('says failed for a refused or malformed read, and reads again on Try again', async () => {
    await mount();
    await answer(0, { data: null, error: { code: '42501' } });
    expect(latest).toMatchObject({ status: 'failed', trends: null });
    await act(async () => { latest!.retry(); });
    expect(reads.calls).toHaveLength(2);
    await answer(1, { data: { unit: 'month', periods: 'none' }, error: null });
    expect(latest).toMatchObject({ status: 'failed', trends: null });
    await act(async () => { latest!.retry(); });
    await answer(2, { data: payload('month'), error: null });
    expect(latest?.status).toBe('ready');
  });

  it('marks a read this database does not have yet as missing, and no other failure (#14680)', async () => {
    await mount();
    await answer(0, { data: null, error: { code: '42501' } });
    expect(latest).toMatchObject({ status: 'failed', missing: false });
    for (const [index, error] of [{ code: 'PGRST202' }, { code: '42883' }].entries()) {
      await act(async () => { latest!.retry(); });
      await answer(index + 1, { data: null, error });
      expect(latest).toMatchObject({ status: 'failed', missing: true });
    }
    await act(async () => { latest!.retry(); });
    expect(latest).toMatchObject({ status: 'loading', missing: false });
  });

  // #15813: the card names the open chapter, so it never shows the figures of
  // the one before it: not while the new read is slow, not when it fails.
  const switchTo = async (chapterID: string) => { live.chapterID = chapterID; await mount(); };
  const figures = () => latest?.trends?.figures.map((figure) => figure.value) ?? null;
  const ofChapter = (value: number) => ({ data: { ...payload('month'), figures: { eventsHeld: { unit: 'count', goodWhen: 'up', history: [30, value], reasons: [null, null] } } }, error: null });

  it('shows the loading state after a campaign switch until the new campaign answers, also while the app refreshes', async () => {
    await mount(); await answer(0, ofChapter(41));
    expect(figures()).toEqual([41]);
    live.refreshing = true; await switchTo('birch');
    expect(latest).toMatchObject({ status: 'loading', trends: null });
    live.refreshing = false; await mount();
    expect(reads.calls).toHaveLength(2);
    expect(latest).toMatchObject({ status: 'loading', trends: null });
    await answer(1, ofChapter(52));
    expect([latest?.status, figures()]).toEqual(['ready', [52]]);
  });

  it('says failed when the new campaign cannot be read, never the figures of the campaign before', async () => {
    await mount(); await answer(0, ofChapter(41));
    await switchTo('birch'); await answer(1, { data: null, error: { code: '57014' } });
    expect(latest).toMatchObject({ status: 'failed', trends: null });
    await act(async () => { latest!.retry(); });
    expect(latest).toMatchObject({ status: 'loading', trends: null });
    await answer(2, ofChapter(52));
    expect(figures()).toEqual([52]);
  });

  it('keeps the last campaign after two quick switches, whichever answer arrives last', async () => {
    await mount(); await switchTo('birch'); await switchTo('cedar');
    expect(reads.calls).toHaveLength(3);
    await answer(2, ofChapter(63));
    await answer(1, ofChapter(52)); await answer(0, ofChapter(41));
    expect([latest?.status, figures()]).toEqual(['ready', [63]]);
  });

  it('reads again on the way back to a campaign, and drops its first, late answer', async () => {
    await mount(); await switchTo('birch'); await switchTo('alder');
    await answer(0, ofChapter(41));
    expect(latest).toMatchObject({ status: 'loading', trends: null });
    await answer(2, ofChapter(42)); await answer(1, ofChapter(52));
    expect(figures()).toEqual([42]);
  });

  // #16328: a late Advisor answer after a chapter or period switch changes
  // neither the figures nor the membership re-read. A current mismatch re-reads
  // memberships exactly once.
  it('drops a late Advisor answer and re-reads memberships once for the counted campaign (#16328)', async () => {
    const advisor = (unit: string, chapterId: string, value: number) => ({ data: {
      unit, timeZone: 'America/New_York', floor: 25,
      chapterId, chapterName: chapterId === 'birch' ? 'Birch' : 'Alder', hasOtherChapters: true,
      periods: [{ start: '2026-11-01' }, { start: '2026-12-01' }],
      figures: { membersCovered: { unit: 'count', goodWhen: 'up', history: [null, value], reasons: ['history_unavailable', null] } },
    }, error: null });
    await mount('advisor');
    await act(async () => { latest!.setUnit('week'); });
    await answer(1, advisor('week', 'birch', 55));
    expect(latest?.trends).toMatchObject({ chapterId: 'birch', chapterName: 'Birch' });
    expect(latest?.trends?.figures.map((figure) => figure.value)).toEqual([55]);
    expect(live.refreshChapterMemberships).toHaveBeenCalledTimes(1);
    await answer(0, advisor('month', 'alder', 40));
    expect(latest?.trends).toMatchObject({ chapterId: 'birch', chapterName: 'Birch' });
    expect(latest?.trends?.figures.map((figure) => figure.value)).toEqual([55]);
    expect(live.refreshChapterMemberships).toHaveBeenCalledTimes(1);

    live.chapterID = 'birch';
    await mount('advisor');
    await answer(2, advisor('week', 'birch', 55));
    expect(latest?.trends).toMatchObject({ chapterId: 'birch' });
    expect(live.refreshChapterMemberships).toHaveBeenCalledTimes(1);

    // Back on Alder, then another switch elsewhere: the same question, a new mismatch.
    live.chapterID = 'alder';
    await mount('advisor');
    await answer(3, advisor('week', 'alder', 40));
    await act(async () => { latest!.setUnit('month'); });
    await answer(4, advisor('month', 'alder', 40));
    await act(async () => { latest!.setUnit('week'); });
    await answer(5, advisor('week', 'birch', 55));
    expect(live.refreshChapterMemberships).toHaveBeenCalledTimes(2);

    // That re-read failed. Month and back to Week before Month answers asks again.
    await act(async () => { latest!.setUnit('month'); });
    await act(async () => { latest!.setUnit('week'); });
    await answer(7, advisor('week', 'birch', 55));
    expect(live.refreshChapterMemberships).toHaveBeenCalledTimes(3);
  });
});
