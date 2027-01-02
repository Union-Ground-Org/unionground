import { afterEach, describe, expect, it, vi } from 'vitest';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
vi.mock('./supabase', () => ({ createCapturedSessionRpcClient: vi.fn() }));
import { arrangePulse, createPulseLayoutSession, layoutAsRead, layoutKind, layoutWithout, moveLayoutEntry, parsePulseLayout, parseSharedPulseLayouts, repeatPulseSteps, standardLayoutEntries, type LayoutRpc, type PulseLayoutEntry, type PulseStep } from './pulseLayout';

type Call = { name: string; args: Record<string, unknown>; settle: (value: { data: unknown; error: unknown }) => void };
function serverDouble() {
  const calls: Call[] = [];
  const client: LayoutRpc = { rpc: (name, args) => new Promise((settle) => { calls.push({ name, args, settle }); }) };
  return { client, calls };
}
const flush = async () => { for (let index = 0; index < 6; index += 1) await Promise.resolve(); };
const read = { customized: true, entries: [{ key: 'fixed:membership', pinned: true }, { key: 'fixed:meetings', pinned: false }], options: ['fixed:membership', 'fixed:meetings', 'fixed:turnout'] };
const a: PulseLayoutEntry[] = [{ key: 'fixed:meetings', pinned: false }];
const b: PulseLayoutEntry[] = [{ key: 'fixed:turnout', pinned: false }];
afterEach(() => { vi.useRealTimers(); });

describe('Pulse layout answers', () => {
  it('keeps only well-formed, offered, unique keys and refuses a malformed answer', () => {
    expect(parsePulseLayout({ customized: true, entries: [...read.entries, { key: 'fixed:membership', pinned: false }, { key: 'saved:other', pinned: false }, { key: 'BAD KEY', pinned: false }, { key: 'fixed:turnout', pinned: 'yes' }], options: [...read.options, 'BAD KEY', 7] }))
      .toEqual({ customized: true, entries: read.entries, options: read.options });
    expect(parsePulseLayout({ customized: false, entries: [], options: [] })).toEqual({ customized: false, entries: [], options: [] });
    for (const value of [null, [], { customized: 'true', entries: [], options: [] }, { customized: true, entries: {}, options: [] }, { customized: true, entries: [], options: null }]) {
      expect(() => parsePulseLayout(value)).toThrow('Your Pulse layout could not be checked.');
    }
  });
  it('builds the standard order from what the screen already shows, then carries every other offered key', () => {
    expect(standardLayoutEntries(['membership', 'meetings', 'history-local-meeting_checkins'], ['c1'], ['fixed:meetings', 'saved:c9', 'fixed:poll', 'fixed:membership', 'saved:c1']))
      .toEqual(['fixed:membership', 'fixed:meetings', 'saved:c1', 'saved:c9', 'fixed:poll'].map((key) => ({ key, pinned: false })));
  });
  it('moves one entry past the next entry of its own kind and leaves unknown entries in place', () => {
    const entries = [{ key: 'fixed:a', pinned: false }, { key: 'saved:x', pinned: false }, { key: 'fixed:gone', pinned: false }, { key: 'fixed:b', pinned: false }];
    const visible = new Set(['fixed:a', 'saved:x', 'fixed:b']);
    expect(moveLayoutEntry(entries, 'fixed:b', -1, visible).map((entry) => entry.key)).toEqual(['fixed:b', 'saved:x', 'fixed:gone', 'fixed:a']);
    expect(moveLayoutEntry(entries, 'fixed:a', -1, visible)).toBe(entries);
    expect(moveLayoutEntry(entries, 'saved:x', 1, visible)).toBe(entries);
    expect(layoutWithout(entries, 'saved:x').map((entry) => entry.key)).toEqual(['fixed:a', 'fixed:gone', 'fixed:b']);
  });
  it('skips layout cards the person can no longer see, keeps unkeyed cards, and leaves the standard Pulse alone', () => {
    const cards = [{ id: 'membership', drawable: true }, { id: 'meetings', drawable: false }, { id: 'turnout', drawable: true }, { id: 'history-local-meeting_checkins', drawable: true }];
    const layout = { customized: true, entries: [{ key: 'fixed:turnout', pinned: true }, { key: 'fixed:meetings', pinned: false }, { key: 'fixed:membership', pinned: false }, { key: 'saved:c2', pinned: false }, { key: 'saved:c1', pinned: false }], options: ['fixed:membership', 'fixed:meetings', 'fixed:turnout', 'saved:c1', 'saved:c2'] };
    // Built charts are never skipped: one with no rows draws its own note, as on Main.
    expect(arrangePulse(layout, cards, ['c1', 'c2', 'c3']))
      .toEqual({ pinned: ['turnout'], cards: ['membership', 'history-local-meeting_checkins'], saved: ['c2', 'c1', 'c3'] });
    expect(arrangePulse({ ...layout, customized: false }, cards, [])).toEqual({ pinned: [], cards: cards.map((card) => card.id), saved: null });
    expect(arrangePulse(null, cards, [])).toEqual({ pinned: [], cards: cards.map((card) => card.id), saved: null });
  });
});

describe('Ready-made charts in a layout (#8927 slice 3)', () => {
  it('never puts a ready-made chart in the standard set, so a first change switches none on', () => {
    expect(standardLayoutEntries(['membership', 'ready:open-overdue'], [], ['fixed:membership', 'ready:open-overdue', 'ready:casework', 'fixed:poll']).map((entry) => entry.key))
      .toEqual(['fixed:membership', 'fixed:poll']);
  });
  it('draws an added ready-made chart in layout order and pins it like any card, but never unasked', () => {
    const cards = [{ id: 'membership', drawable: true }, { id: 'ready:open-overdue', drawable: true }, { id: 'ready:casework', drawable: true }];
    const layout = { customized: true, entries: [{ key: 'ready:casework', pinned: true }, { key: 'fixed:membership', pinned: false }, { key: 'ready:open-overdue', pinned: false }], options: ['fixed:membership', 'ready:open-overdue', 'ready:casework'] };
    expect(arrangePulse(layout, cards, [])).toEqual({ pinned: ['ready:casework'], cards: ['membership', 'ready:open-overdue'], saved: [] });
    // Not on the layout: not drawn, even though its key is offered.
    expect(arrangePulse({ ...layout, entries: [{ key: 'fixed:membership', pinned: false }] }, cards, []).cards).toEqual(['membership']);
    // An unsaved (standard) Pulse never draws one.
    expect(arrangePulse({ ...layout, customized: false }, cards.slice(0, 1), []).cards).toEqual(['membership']);
  });
  it('moves ready-made charts among today’s cards, apart from built charts', () => {
    const entries = [{ key: 'fixed:a', pinned: false }, { key: 'saved:x', pinned: false }, { key: 'ready:casework', pinned: false }];
    const visible = new Set(entries.map((entry) => entry.key));
    expect(moveLayoutEntry(entries, 'ready:casework', -1, visible).map((entry) => entry.key)).toEqual(['ready:casework', 'saved:x', 'fixed:a']);
    expect(moveLayoutEntry(entries, 'saved:x', -1, visible)).toBe(entries);
  });
});

describe('Pulse layout session', () => {
  it('reads and writes only the bound campaign and hat, through the captured client', async () => {
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'president');
    const loading = session.load(); await flush();
    expect(server.calls[0]).toMatchObject({ name: 'get_pulse_layout', args: { p_chapter_id: 'chapter-a', p_hat: 'president' } });
    server.calls[0]!.settle({ data: read, error: null }); await expect(loading).resolves.toEqual(read);
    const saving = session.save(a); await flush();
    expect(server.calls[1]).toMatchObject({ name: 'save_pulse_layout', args: { p_chapter_id: 'chapter-a', p_entries: a, p_hat: 'president' } });
    server.calls[1]!.settle({ data: null, error: null }); await expect(saving).resolves.toBeUndefined();
    const standard = session.save(null); await flush();
    expect(server.calls[2]!.args).toEqual({ p_chapter_id: 'chapter-a', p_entries: null, p_hat: 'president' });
    server.calls[2]!.settle({ data: null, error: null }); await standard;
  });
  it('conceals every refusal behind one message', async () => {
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'vp');
    const loading = session.load(); await flush();
    server.calls[0]!.settle({ data: null, error: { code: '42501', message: 'layout unavailable' } });
    await expect(loading).rejects.toThrow('Your Pulse layout could not be checked.');
    const again = session.load(); await flush(); server.calls[1]!.settle({ data: read, error: null }); await again;
    const saving = session.save(a); await flush();
    server.calls[2]!.settle({ data: null, error: { code: '22023', message: 'invalid layout' } });
    await expect(saving).rejects.toThrow('Your Pulse layout could not be saved.');
  });
  it('sends one write at a time, coalesces the queued ones to the latest, and never repeats a saved layout', async () => {
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'vp');
    const loading = session.load(); await flush(); server.calls[0]!.settle({ data: read, error: null }); await loading;
    const first = session.save(a); await flush();
    const second = session.save(b), third = session.save(a), fourth = session.save(b); await flush();
    expect(server.calls.filter((call) => call.name === 'save_pulse_layout')).toHaveLength(1);
    server.calls[1]!.settle({ data: null, error: null }); await first; await flush();
    // The double tap and the undo that raced the first write collapse into one
    // write of the latest layout, sent only after the first one answered.
    expect(server.calls.filter((call) => call.name === 'save_pulse_layout').map((call) => call.args.p_entries)).toEqual([a, b]);
    server.calls[2]!.settle({ data: null, error: null }); await Promise.all([second, third, fourth]);
    await session.save(b); await flush();
    expect(server.calls).toHaveLength(3);
    // Two changes in the same moment, before either is sent, become one write.
    const together = Promise.all([session.save(b), session.save(a)]); await flush();
    expect(server.calls.at(-1)!.args.p_entries).toEqual(a); server.calls.at(-1)!.settle({ data: null, error: null }); await together;
    expect(server.calls).toHaveLength(4);
  });
  it('after a lost answer sends nothing more until a fresh read, and reads only after the write settled', async () => {
    vi.useFakeTimers();
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'vp');
    const loading = session.load(); await flush(); server.calls[0]!.settle({ data: read, error: null }); await loading;
    const lost = session.save(a); const queued = session.save(b);
    const lostResult = expect(lost).rejects.toThrow('Your Pulse layout could not be saved.');
    const queuedResult = expect(queued).rejects.toThrow('Your Pulse layout could not be saved.');
    await flush(); const reread = session.load(); await flush();
    expect(server.calls.map((call) => call.name)).toEqual(['get_pulse_layout', 'save_pulse_layout']);
    await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); await lostResult; await queuedResult; await flush();
    // The queued write was dropped, not replayed; the read waited for the deadline.
    expect(server.calls.map((call) => call.name)).toEqual(['get_pulse_layout', 'save_pulse_layout', 'get_pulse_layout']);
    await expect(session.save(b)).rejects.toThrow('Your Pulse layout could not be saved.');
    server.calls[2]!.settle({ data: read, error: null }); await reread;
    const after = session.save(b); await flush(); expect(server.calls.at(-1)).toMatchObject({ name: 'save_pulse_layout', args: { p_entries: b } });
    server.calls.at(-1)!.settle({ data: null, error: null }); await after;
  });
  it('a read that never answers rejects at the existing deadline', async () => {
    vi.useFakeTimers();
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'vp');
    const loading = session.load(); const result = expect(loading).rejects.toThrow('Your Pulse layout could not be checked.');
    await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS - 1); expect(server.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1); await result;
  });
  it('refuses to write before a verified read, and a paused session drops queued writes', async () => {
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'vp');
    await expect(session.save(a)).rejects.toThrow('Your Pulse layout could not be saved.');
    const loading = session.load(); await flush(); server.calls[0]!.settle({ data: read, error: null }); await loading;
    const inFlight = session.save(a); await flush(); const queued = session.save(b); await flush();
    const queuedResult = expect(queued).rejects.toThrow('Your Pulse layout could not be saved.');
    session.pause();
    server.calls[1]!.settle({ data: null, error: null }); await inFlight; await queuedResult; await flush();
    expect(server.calls.filter((call) => call.name === 'save_pulse_layout')).toHaveLength(1);
    // Paused: nothing is written until the layout is read again.
    await expect(session.save(b)).rejects.toThrow('Your Pulse layout could not be saved.');
    expect(server.calls).toHaveLength(2);
  });
  it('a read that starts drops writes queued before it and refuses every write until it lands', async () => {
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'vp');
    const first = session.load(); await flush(); server.calls[0]!.settle({ data: read, error: null }); await first;
    const sent = session.save(a); await flush(); const queued = session.save(b);
    const queuedResult = expect(queued).rejects.toThrow('Your Pulse layout could not be saved.');
    const reread = session.load();
    // Pressed while the read is out: refused at once, never queued behind it.
    await expect(session.save(b)).rejects.toThrow('Your Pulse layout could not be saved.');
    server.calls[1]!.settle({ data: null, error: null }); await sent; await queuedResult; await flush();
    expect(server.calls.map((call) => call.name)).toEqual(['get_pulse_layout', 'save_pulse_layout', 'get_pulse_layout']);
    server.calls[2]!.settle({ data: { customized: true, entries: [{ key: 'fixed:turnout', pinned: false }], options: read.options }, error: null }); await reread;
    const after = session.save(a); await flush();
    expect(server.calls.at(-1)).toMatchObject({ name: 'save_pulse_layout', args: { p_entries: a } });
    server.calls.at(-1)!.settle({ data: null, error: null }); await after;
  });
  it('an older read that lands while a newer one is out does not reopen writes', async () => {
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'vp');
    const older = session.load(), newer = session.load(); await flush();
    server.calls[0]!.settle({ data: read, error: null }); await older; await flush();
    await expect(session.save(a)).rejects.toThrow('Your Pulse layout could not be saved.');
    server.calls[1]!.settle({ data: read, error: null }); await newer;
    const saving = session.save(a); await flush(); expect(server.calls.at(-1)!.name).toBe('save_pulse_layout');
    server.calls.at(-1)!.settle({ data: null, error: null }); await saving;
  });
  it('a failed read leaves writes refused until a read succeeds', async () => {
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'vp');
    const first = session.load(); await flush(); server.calls[0]!.settle({ data: read, error: null }); await first;
    const failing = session.load(); await flush(); server.calls[1]!.settle({ data: null, error: { code: '57014' } });
    await expect(failing).rejects.toThrow('Your Pulse layout could not be checked.');
    await expect(session.save(a)).rejects.toThrow('Your Pulse layout could not be saved.');
    expect(server.calls).toHaveLength(2);
  });
});

describe('shared Pulse layouts (#14614)', () => {
  const share = '6f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f';
  it('keeps well-formed phone entries, trims names, drops empty shares and refuses a malformed answer', () => {
    expect(parseSharedPulseLayouts([
      { share, name: '  Dana Rivera ', entries: [{ key: 'fixed:poll', pinned: true }, { key: 'measure:my_actions', pinned: false }, { key: 'fixed:poll', pinned: false }, { key: 'BAD KEY', pinned: false }] },
      { share: share.replace('6f', '7f'), name: '', entries: [{ key: 'fixed:week', pinned: 'yes' }] },
    ])).toEqual([{ share, name: 'Dana Rivera', entries: [{ key: 'fixed:poll', pinned: true }] }]);
    for (const value of [null, {}, [null], [{ share: 'dana', name: null, entries: [] }], [{ share, name: 7, entries: [] }], [{ share, name: null }]]) {
      expect(() => parseSharedPulseLayouts(value), JSON.stringify(value)).toThrow('Your Pulse layout sharing could not be checked.');
    }
    expect(parsePulseLayout({ ...read, shared: true }).shared).toBe(true);
    expect(parsePulseLayout(read)).not.toHaveProperty('shared');
  });
  it('shares through the bound campaign and hat, verifies the reply, and lists only the phone surface', async () => {
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'member');
    const sharing = session.share(true); await flush();
    expect(server.calls[0]).toMatchObject({ name: 'share_pulse_board', args: { p_chapter_id: 'chapter-a', p_shared: true, p_hat: 'member' } });
    // A reply that does not match is read back; here the read says it stands.
    server.calls[0]!.settle({ data: { shared: false }, error: null }); await flush();
    expect(server.calls[1]).toMatchObject({ name: 'get_pulse_layout', args: { p_chapter_id: 'chapter-a', p_hat: 'member' } });
    server.calls[1]!.settle({ data: { ...read, shared: true }, error: null }); await expect(sharing).resolves.toBe(true);
    const stopping = session.share(false); await flush();
    server.calls[2]!.settle({ data: { shared: false }, error: null }); await expect(stopping).resolves.toBe(false);
    const listing = session.listShared(); await flush();
    expect(server.calls[3]).toMatchObject({ name: 'list_shared_pulse_boards', args: { p_chapter_id: 'chapter-a', p_surface: 'phone', p_hat: 'member' } });
    server.calls[3]!.settle({ data: null, error: { code: '42501', message: 'layout unavailable' } });
    await expect(listing).rejects.toThrow('Your Pulse layout sharing could not be checked.');
  });
  it('tells a refused share from one whose answer was lost', async () => {
    const lost = { data: null, error: { code: '', message: 'network' }, status: 0 };
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'member');
    const refused = session.share(true); await flush();
    server.calls[0]!.settle({ data: null, error: { code: '42501', message: 'layout unavailable' } });
    await expect(refused).rejects.toMatchObject({ reason: 'refused' });
    expect(server.calls).toHaveLength(1);
    const unchanged = session.share(true); await flush();
    server.calls[1]!.settle(lost); await flush();
    server.calls[2]!.settle({ data: read, error: null });
    await expect(unchanged).rejects.toMatchObject({ reason: 'not-saved' });
    const unknown = session.share(true); await flush();
    server.calls[3]!.settle(lost); await flush();
    server.calls[4]!.settle(lost);
    await expect(unknown).rejects.toMatchObject({ reason: 'unconfirmed' });
    const now = session.sharedNow(); await flush();
    server.calls[5]!.settle({ data: { ...read, shared: true }, error: null });
    await expect(now).resolves.toBe(true);
  });
  it.each(['08006', '57P01', 'PGRST001'])('reads a share back after a dropped database connection (%s)', async (code) => {
    const server = serverDouble(), session = createPulseLayoutSession(server.client, 'chapter-a', 'member');
    const sharing = session.share(true); await flush();
    server.calls[0]!.settle({ data: null, error: { code, message: 'connection lost' }, status: 500 } as never); await flush();
    expect(server.calls[1]!.name).toBe('get_pulse_layout');
    server.calls[1]!.settle({ data: { ...read, shared: true }, error: null });
    await expect(sharing).resolves.toBe(true);
  });
});

describe('a layout after cards were withdrawn (#16622)', () => {
  const at = (key: string, pinned = false) => ({ key, pinned });
  it('reads as the server answers it: the standard Pulse once its last card is gone, and an empty list as chosen', () => {
    expect(layoutAsRead([at('a'), at('b', true)], ['b'])).toEqual([at('b', true)]);
    expect(layoutAsRead([at('a')], ['b'])).toBeNull();
    expect(layoutAsRead([], ['b'])).toEqual([]);
    expect(layoutAsRead(null, ['b'])).toBeNull();
  });
});

// #16622: what the person pressed is recorded and made again. Lower case is a
// card, upper case a built chart; w is only on the shared layout, and withdrawn.
describe('the presses made again on the layout that is saved (#16622)', () => {
  type Press = string; // 'up k', 'down k', 'add k', 'off k', 'pin k', 'reset'
  const keyOf = (letter: string) => (letter === letter.toUpperCase() ? `saved:${letter.toLowerCase()}` : `fixed:${letter}`);
  const at = (letter: string) => ({ key: keyOf(letter), pinned: false }), list = (letters: string) => Array.from(letters, at);
  const word = (entries: PulseLayoutEntry[] | null | undefined) => (entries ? entries.map(({ key, pinned }) => { const letter = key.slice(6); return `${key.startsWith('saved:') ? letter.toUpperCase() : letter}${pinned ? '*' : ''}`; }).join('') : entries);
  function press(from: PulseLayoutEntry[], what: Press): PulseStep {
    const [kind, letter = ''] = what.split(' '), key = keyOf(letter), made = { from, standard: false };
    if (kind === 'reset') return { ...made, act: { kind: 'whole' }, to: null };
    if (kind === 'add') return { ...made, act: { kind, key }, to: [...from, at(letter)] };
    if (kind === 'off') return { ...made, act: { kind, key }, to: layoutWithout(from, key) };
    if (kind === 'pin') return { ...made, act: { kind, key, pinned: true }, to: from.map((item) => (item.key === key ? { ...item, pinned: true } : item)) };
    const direction = kind === 'up' ? -1 : 1, to = moveLayoutEntry(from, key, direction, new Set(from.map((item) => item.key)));
    const peers = to.map((item) => item.key).filter((peer) => layoutKind(peer) === layoutKind(key)), index = peers.indexOf(key);
    return { ...made, act: { kind: 'move', key, direction, above: peers.slice(0, index).reverse(), below: peers.slice(index + 1) }, to };
  }
  const all = [...'abcdkmnqwxABXYQ'].map(keyOf), read = (options = all, customized = true) => ({ customized, options });
  function onSaved(saved: string, shown: string, presses: Press[], gone = 'w', cards = 'w') {
    let on = list(shown);
    const steps: PulseStep[] = [{ act: { kind: 'copy', entries: list(shown).filter(({ key }) => layoutKind(key) === 'card'), cards: list(cards).map(({ key }) => key) }, from: list(saved), standard: false, to: on }];
    for (const what of presses) { const step = press(on, what); steps.push(step); on = step.to ?? []; }
    return repeatPulseSteps(steps, read(all.filter((key) => !list(gone).some((item) => item.key === key))));
  }
  it.each<[string, string, string, Press[], string]>([
    ['a built chart above another leaves the cards alone', 'abXY', 'wbaXY', ['up Y'], 'abYX'],
    ['an added card keeps its move to the top', 'ab', 'wab', ['add c', 'up c', 'up c', 'up c'], 'cab'],
    ['the lower card of two moved up', 'axb', 'wab', ['add c', 'up b'], 'baxc'],
    ['the upper card of two moved down', 'axb', 'wab', ['add c', 'down a'], 'xbac'],
    ['an Add leaves the order alone', 'aqb', 'wba', ['add n'], 'aqbn'],
    ['a card already on the asked side stays', 'kxa', 'wak', ['up k', 'add n'], 'kxan'],
    ['taken off, and pinned', 'aqb', 'wba', ['off b', 'pin a'], 'a*q'],
    ['the passed card is gone: before the nearest one below', 'xbk', 'wakb', ['down k', 'up k', 'up k', 'add n'], 'xkbn'],
    ['up and down again changes nothing, and the Add stays', 'kab', 'wabk', ['add n', 'up k', 'down k'], 'kabn'],
  ])('%s', (_name, saved, shown, presses, wanted) => { expect(word(onSaved(saved, shown, presses, _name.startsWith('the passed') ? 'wa' : 'w')?.entries)).toBe(wanted); });
  it('says when a moved card is there but has no neighbour left, and forgets it once a later move finds one', () => {
    expect(onSaved('axb', 'w', ['add c', 'up c'])).toMatchObject({ entries: list('axbc'), unplaced: [keyOf('c')] });
    expect(onSaved('axb', 'wa', ['add c', 'up c', 'up c'])).toMatchObject({ entries: list('caxb'), unplaced: [] });
    expect(onSaved('axb', 'wc', ['up c'])).toBeNull();
  });
  it('leaves every other card in place when the added chart was withdrawn, also the one it would have replaced', () => {
    const add: PulseStep = { act: { kind: 'add', key: keyOf('n'), replaces: keyOf('a') }, from: list('ab'), standard: false, to: list('bn') };
    const gone = read(all.filter((key) => key !== keyOf('n')));
    expect(repeatPulseSteps([add], gone)).toBeNull();
    expect(word(repeatPulseSteps([add, press(add.to!, 'pin b')], gone)?.entries)).toBe('ab*');
  });
  it('forgets a moved card without its place once it was taken off, or a later copy gave it one', () => {
    expect(onSaved('axb', 'w', ['add c', 'up c', 'add n', 'off c'])).toMatchObject({ entries: list('axbn'), unplaced: [] });
    const first: PulseStep = { act: { kind: 'copy', entries: list('w'), cards: [keyOf('w')] }, from: list('ab'), standard: false, to: list('w') };
    const add = press(list('w'), 'add c'), up = press(add.to!, 'up c');
    const second: PulseStep = { act: { kind: 'copy', entries: list('kc'), cards: list('kc').map(({ key }) => key) }, from: up.to!, standard: false, to: list('kc') };
    expect(repeatPulseSteps([first, add, up, second], read(all.filter((key) => key !== keyOf('w'))))).toMatchObject({ entries: list('kc'), unplaced: [] });
  });
  it('makes nothing again when only a copy with no card left, or nothing at all, would come of it', () => {
    expect(onSaved('ab', 'w', [])).toBeNull();
    expect(onSaved('ab', 'wn', ['off n'], 'w', 'wn')).toBeNull();
    expect(onSaved('ab', 'wab', ['add n', 'off n'])).toBeNull();
    expect(repeatPulseSteps([], read())).toBeNull();
    // Every card of the change was withdrawn: this would leave an empty Pulse.
    expect(repeatPulseSteps([press(list('wa'), 'off a')], read([keyOf('a')]))).toBeNull();
  });
  it('gives the Undo of the last press: the layout before it, and the saved one for a copy and the standard set', () => {
    const add = press(list('ab'), 'add c'), off = press(add.to!, 'off a');
    expect(word(repeatPulseSteps([add, off], read())!.back)).toBe('abc');
    expect(word(repeatPulseSteps([add, press(add.to!, 'reset')], read())!.back)).toBe('ab');
    expect(word(onSaved('ab', 'wn', [], '', 'wn')!.back)).toBe('ab');
    // On the standard set, Undo goes back to the standard set and not to a list of it.
    expect(repeatPulseSteps([{ ...press(list('ab'), 'off a'), standard: true }], read(all, false))).toMatchObject({ entries: list('b'), back: null });
    // The read decides that, not what was on screen at the press: the own layout may have lost its last card since.
    const shared: PulseStep = { act: { kind: 'copy', entries: list('m'), cards: [keyOf('m')] }, from: list('wX'), standard: false, to: list('mX') };
    expect(repeatPulseSteps([shared], read([keyOf('m'), keyOf('X')], false))).toMatchObject({ entries: list('mX'), back: null });
    expect(repeatPulseSteps([shared], read([keyOf('m'), keyOf('X')]))).toMatchObject({ entries: list('mX'), back: list('X') });
    expect(repeatPulseSteps([{ ...shared, from: [], to: list('m') }], read())).toMatchObject({ entries: list('m'), back: [] });
    expect(repeatPulseSteps([press(list('w'), 'reset')], read([keyOf('m')], false))).toBeNull();
    // Undone: the copy before it stands, with its own Undo.
    const copy: PulseStep = { act: { kind: 'copy', entries: list('m'), cards: [keyOf('m')] }, from: list('ab'), standard: false, to: list('m') };
    const second: PulseStep = { act: { kind: 'copy', entries: list('n'), cards: [keyOf('n')] }, from: list('m'), standard: false, to: list('n') };
    expect(repeatPulseSteps([copy, second, { act: { kind: 'whole' }, from: list('n'), standard: false, to: list('m') }], read())).toMatchObject({ steps: [copy], entries: list('m'), back: list('ab') });
  });
  const orders = (keys: string[]): string[][] => (keys.length < 2 ? [keys] : keys.flatMap((key) => orders(keys.filter((other) => other !== key)).map((rest) => [key, ...rest])));
  it('puts the moved card on the side it was moved to, and moves no other card, on every small layout', () => {
    let checked = 0;
    for (const shown of ['abc', 'abXY']) for (const letter of shown) for (const way of ['up', 'down']) {
      const step = press(list(shown), `${way} ${letter}`);
      if (step.to === step.from || step.act.kind !== 'move') continue;
      const passed = way === 'up' ? step.act.below[0]! : step.act.above[0]!, letters = [...shown, 'q', 'Q'];
      for (let pick = 1; pick < 1 << letters.length; pick += 1) for (const order of orders(letters.filter((_, index) => (pick >> index) % 2 === 1).slice(0, 5))) {
        const saved = order.join(''), copy: PulseStep = { act: { kind: 'copy', entries: list('w'), cards: [keyOf('w')] }, from: list(saved), standard: false, to: list(shown) };
        const made = repeatPulseSteps([copy, step], read(all.filter((key) => key !== keyOf('w'))));
        const result = made ? made.entries! : list(saved), keys = result.map(({ key }) => key), key = keyOf(letter);
        checked += 1;
        if (saved !== shown) expect(keys.filter((other) => other !== key)).toEqual(list(saved).map((item) => item.key).filter((other) => other !== key));
        if (keys.includes(key) && keys.includes(passed)) expect(keys.indexOf(key) < keys.indexOf(passed)).toBe(way === 'up');
      }
    }
    expect(checked).toBeGreaterThan(5000);
  });
  it('gives exactly what was on screen when it is made on the layout it came from', () => {
    for (const presses of [['up Y', 'down a', 'add c', 'up c'], ['off b', 'pin a', 'up X'], ['down X', 'add n', 'off a']]) {
      let on = list('aXbYd'); const steps = presses.map((what) => { const step = press(on, what); on = step.to!; return step; });
      const usable = steps.filter((step) => step.to !== step.from);
      expect(word(repeatPulseSteps(usable, read())!.entries)).toBe(word(on));
    }
  });
});
