// @vitest-environment jsdom
// BUG-UNIONGROUND-CHAPTER-STEWARD-THREAD-OF-THE-OPEN-UNION-20261224 (#15989).
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberConversation } from '../models/member';
import { render, type Rendered } from '../testing/reactNativeStandIn';

type Answer = Promise<{ data: unknown; error: unknown }>;
type StubQuery = { select: () => StubQuery; eq: () => StubQuery; limit: () => Answer; maybeSingle: () => Answer };
const port = vi.hoisted(() => ({
  memberships: [] as (() => Promise<{ data: unknown; error: unknown }>)[],
  organizationID: 'org-valley', language: 'en',
  told: (() => Promise.resolve({ data: null, error: { code: 'PGRST202' } })) as () => Promise<{ data: unknown; error: unknown }>, asked: 0,
  open: (() => Promise.resolve({ data: true, error: null })) as () => Promise<{ data: unknown; error: unknown }>, openAsked: 0, named: 0,
  name: (() => Promise.resolve({ data: { name: 'Valley Transit Local 7' }, error: null })) as () => Promise<{ data: unknown; error: unknown }>,
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../services/supabase', () => ({
  getSupabaseClient: () => {
    const query: StubQuery = { select: () => query, eq: () => query, limit: () => port.memberships.shift()!(), maybeSingle: () => { port.named += 1; return port.name(); } };
    return { from: () => query, rpc: (name: string) => { if (name !== 'get_my_steward_conversation_unions') { port.openAsked += 1; return port.open(); } port.asked += 1; return port.told(); } };
  },
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated', session: { user: { id: 'member-1' } }, organizationID: port.organizationID, memberLanguage: port.language, dashboard: null }) }));

const { useStewardUnions } = await import('./useStewardUnions');
const { findNativeStewardConversation } = await import('../lib/messageWorkflow');

const old: MemberConversation = { id: 'old', counterpartRole: 'steward', stewardUserId: null, organizationId: null, title: 'Campaign committee', initials: 'CS', createdAt: '2026-03-01T00:00:00Z', updatedAt: '2026-03-01T00:00:00Z', unreadCount: 0, latestMessage: null };
const both = { data: [
  { organization_id: 'org-harbor', created_at: '2026-01-01T00:00:00Z', revoked_at: null },
  { organization_id: 'org-valley', created_at: '2026-06-01T00:00:00Z', revoked_at: null },
], error: null };

let screen: Rendered | null = null;
let latest: ReturnType<typeof useStewardUnions>;
function Host({ rows, words }: { rows: readonly MemberConversation[]; words?: boolean }) { latest = useStewardUnions(rows, words); return null; }
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => { port.organizationID = 'org-valley'; port.language = 'en'; port.asked = 0; port.openAsked = 0; port.named = 0; port.open = () => Promise.resolve({ data: true, error: null }); port.told = () => Promise.resolve({ data: null, error: { code: 'PGRST202' } }); port.memberships = []; port.name = () => Promise.resolve({ data: { name: 'Valley Transit Local 7' }, error: null }); });
afterEach(async () => { vi.useRealTimers(); await screen?.unmount(); screen = null; });

describe('the unions of a worker on the phones', () => {
  it('lets a press made while asking wait for the answer', async () => {
    let answer: (value: typeof both) => void = () => undefined;
    port.memberships = [() => new Promise((resolve) => { answer = resolve; })];
    const rows = [old];
    screen = await render(h(Host, { rows }));
    expect(latest.pending).toBe(true);
    const pressed = latest.settled();
    answer(both);
    expect(findNativeStewardConversation(rows, null, await pressed)).toBeNull();
    await settle();
    expect(latest.pending).toBe(false);
  });

  it('holds nothing for the name of the union', async () => {
    port.memberships = [() => Promise.resolve(both)];
    port.name = () => new Promise(() => undefined);
    const rows = [old];
    screen = await render(h(Host, { rows }));
    await settle();
    expect(latest.pending).toBe(false);
    expect(findNativeStewardConversation(rows, null, latest.opens)).toBeNull();
    expect(latest.note(old)).toBe('With the committee members of another union of yours');
  });

  it('stops waiting after three seconds and asks again with the next list', async () => {
    vi.useFakeTimers();
    port.memberships = [() => new Promise(() => undefined), () => Promise.resolve(both)];
    screen = await render(h(Host, { rows: [old] }));
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(latest.pending).toBe(false);
    expect(findNativeStewardConversation([old], null, latest.opens)).toBe(old);
    expect(port.memberships).toHaveLength(1);
    const refreshed = [{ ...old }];
    await screen.rerender(h(Host, { rows: refreshed }));
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(findNativeStewardConversation(refreshed, null, latest.opens)).toBeNull();
    expect(port.memberships).toHaveLength(0);
  });

  const rosa: MemberConversation = { ...old, id: 'rosa', stewardUserId: 'rosa' };
  const said = (canRead: boolean) => ({ data: [
    { conversationId: 'old', union: 'Harbor Local 12', stewardCanRead: canRead }, { conversationId: 'rosa', union: 'Harbor Local 12', stewardCanRead: canRead },
  ], error: null });

  it.each([
    ['en', 'With the committee members of Harbor Local 12', 'None of the committee members of Harbor Local 12 can receive messages right now, so a message here would not be sent.', 'None of the committee members of Harbor Local 12 can read this conversation right now, so a message here would wait unread until one can.'],
    ['es', 'Con los miembros del comité de Harbor Local 12', 'Ahora no hay miembros del comité de Harbor Local 12 que puedan recibir mensajes, así que un mensaje aquí no se enviaría.', 'Ahora no hay miembros del comité de Harbor Local 12 que puedan leer esta conversación, así que un mensaje aquí esperaría sin leerse hasta que alguien pueda.'],
  ])('names the other union and says before the send that nobody there can read it (%s)', async (language, note, refused, waits) => {
    port.language = language;
    port.memberships = [() => Promise.resolve(both)];
    port.told = () => Promise.resolve(said(false));
    screen = await render(h(Host, { rows: [old, rosa] }));
    await settle();
    expect(latest.note(old)).toBe(note);
    expect(latest.before(old)).toBe(refused);
    expect(latest.before(rosa)).toBe(waits);
  });

  it('says nothing before the send when a committee member there can read it, and nothing on a database without the function', async () => {
    const answers: [Awaited<Answer>, string][] = [[said(true), 'With the committee members of Harbor Local 12'], [{ data: null, error: { code: 'PGRST202' } }, 'With the committee members of another union of yours']];
    for (const [answer, note] of answers) {
      port.memberships = [() => Promise.resolve(both)];
      port.told = () => Promise.resolve(answer);
      screen = await render(h(Host, { rows: [old] }));
      await settle();
      expect([latest.note(old), latest.before(old)]).toEqual([note, null]);
      await screen.unmount();
    }
  });

  it('asks again with the next list after a failure, once, and not at all for a worker of one union', async () => {
    port.memberships = [() => Promise.resolve(both)];
    port.told = () => Promise.resolve({ data: null, error: { code: '57014' } });
    screen = await render(h(Host, { rows: [old] }));
    await settle();
    expect([port.asked, latest.note(old)]).toEqual([1, 'With the committee members of another union of yours']);
    port.told = () => Promise.resolve(said(true));
    await screen.rerender(h(Host, { rows: [old] }));
    await settle();
    expect([port.asked, latest.note(old)]).toEqual([2, 'With the committee members of Harbor Local 12']);
    await screen.unmount();
    port.organizationID = 'org-harbor';
    port.memberships = [() => Promise.resolve({ data: [both.data[0]], error: null })];
    screen = await render(h(Host, { rows: [old] }));
    await settle();
    expect([port.asked, latest.note(old), latest.before(old)]).toEqual([2, null, null]);
  });

  it('takes the warning away with the next list when a committee member comes back, and then stops asking', async () => {
    port.memberships = [() => Promise.resolve(both)];
    port.told = () => Promise.resolve(said(false));
    screen = await render(h(Host, { rows: [old] }));
    await settle();
    expect(latest.before(old)).toContain('Harbor Local 12');
    port.told = () => Promise.resolve(said(true));
    for (const round of [1, 2]) {
      await screen.rerender(h(Host, { rows: [old] }));
      await settle();
      expect([round, port.asked, latest.before(old)]).toEqual([round, 2, null]);
    }
  });

  const here: MemberConversation = { ...old, id: 'here', organizationId: 'org-valley' };
  const none = { en: 'None of the committee members of Valley Transit Local 7 can receive messages right now, so a message here would not be sent.',
    es: 'Ahora no hay miembros del comité de Valley Transit Local 7 que puedan recibir mensajes, así que un mensaje aquí no se enviaría.' };

  it.each<['en' | 'es', string]>([['en', 'false'], ['es', 'false'], ['en', 'a lost answer']])('takes the warning of the open union away with a later list when a committee member is back, and then stops asking (%s, after %s)', async (language, between) => {
    port.language = language;
    port.memberships = [() => Promise.resolve(both)];
    port.told = () => Promise.resolve({ data: [{ conversationId: 'here', union: 'Valley Transit Local 7', stewardCanRead: true }], error: null });
    port.open = () => Promise.resolve({ data: false, error: null });
    screen = await render(h(Host, { rows: [here] }));
    await settle();
    expect([port.openAsked, latest.before(here)]).toEqual([1, none[language]]);
    if (between !== 'false') port.open = () => Promise.reject(new TypeError('Network request failed'));
    await screen.rerender(h(Host, { rows: [here] }));
    await settle();
    expect([port.openAsked, latest.before(here)]).toEqual([2, none[language]]);
    port.open = () => Promise.resolve({ data: true, error: null });
    for (const round of [1, 2]) {
      await screen.rerender(h(Host, { rows: [here] }));
      await settle();
      expect([round, port.openAsked, latest.before(here)]).toEqual([round, 3, null]);
    }
    expect([port.memberships.length, port.named]).toEqual([0, 1]);
  });

  it('does not ask again without a new list, and drops an answer that comes after another union was opened', async () => {
    port.memberships = [() => Promise.resolve(both), () => Promise.resolve(both)];
    port.open = () => Promise.resolve({ data: false, error: null });
    const rows = [here];
    screen = await render(h(Host, { rows }));
    await settle();
    await screen.rerender(h(Host, { rows }));
    await settle();
    expect(port.openAsked).toBe(1);
    const late = Promise.withResolvers<{ data: unknown; error: unknown }>();
    port.open = () => late.promise;
    await screen.rerender(h(Host, { rows: [here] }));
    await settle();
    expect(port.openAsked).toBe(2);
    const there: MemberConversation = { ...old, id: 'there', organizationId: 'org-harbor' };
    port.organizationID = 'org-harbor';
    port.open = () => Promise.resolve({ data: false, error: null });
    await screen.rerender(h(Host, { rows: [there] }));
    await settle();
    expect(latest.before(there)).toBe(none.en);
    await act(async () => { late.resolve({ data: true, error: null }); });
    expect(latest.before(there)).toBe(none.en);
  });

  it('asks for no words where none are shown, and still opens the right conversation', async () => {
    port.memberships = [() => Promise.resolve(both)];
    screen = await render(h(Host, { rows: [old], words: false }));
    await settle();
    expect([port.asked, port.openAsked, port.named]).toEqual([0, 0, 0]);
    expect(latest.pending).toBe(false);
    expect(findNativeStewardConversation([old], null, latest.opens)).toBeNull();
  });

  it('drops the answer when another union is opened, also a late one', async () => {
    const late: ((value: { data: unknown; error: unknown }) => void)[] = [];
    port.memberships = [() => Promise.resolve(both), () => Promise.resolve(both)];
    port.told = () => new Promise((resolve) => { late.push(resolve); });
    const rows = [{ ...old, organizationId: 'org-valley' }];
    screen = await render(h(Host, { rows }));
    await settle();
    port.organizationID = 'org-harbor';
    await screen.rerender(h(Host, { rows }));
    await settle();
    expect(late).toHaveLength(2);
    await act(async () => { late[0]!({ data: [{ conversationId: 'old', union: 'Late', stewardCanRead: true }], error: null }); });
    expect(latest.note(rows[0]!)).toBe('With the committee members of another union of yours');
    await act(async () => { late[1]!({ data: [{ conversationId: 'old', union: 'Valley', stewardCanRead: true }], error: null }); });
    expect(latest.note(rows[0]!)).toBe('With the committee members of Valley');
  });
});
