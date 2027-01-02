import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null }));

import { readMessageMarks } from './messageMarks';

// REQ-UNIONGROUND-PHONE-CONVERSATION-MUSE-LOOK-20261209 (#13576):
// the saved and reminder marks are read with the conversation's
// messages, so a message saved in an earlier visit is marked as it opens.
type Row = { id: string; owner_id: string; source_kind: string; private_message_id: string | null; status?: string };
type Call = { table: string; filters: Array<[string, string, unknown]>; limit: number };

function fakeClient(tables: Record<string, Row[]>, failing: string[] = []) {
  const calls: Call[] = [];
  const fake = {
    from(table: string) {
      const call: Call = { table, filters: [], limit: 0 };
      calls.push(call);
      const query = {
        eq(column: string, value: string) { call.filters.push(['eq', column, value]); return query; },
        in(column: string, values: readonly string[]) { call.filters.push(['in', column, [...values]]); return query; },
        gt(column: string, value: string) { call.filters.push(['gt', column, value]); return query; },
        order() { return query; },
        limit(count: number) { call.limit = count; return { returns: () => answer() }; },
      };
      const answer = () => {
          if (failing.includes(table)) return Promise.resolve({ data: null, error: { message: 'permission denied' } });
          const rows = (tables[table] ?? []).filter((row) => call.filters.every(([kind, column, value]) => {
            const cell = (row as Record<string, unknown>)[column];
            if (kind === 'eq') return cell === value;
            if (kind === 'in') return (value as unknown[]).includes(cell);
            return String(cell) > String(value);
          })).sort((left, right) => (left.id < right.id ? -1 : 1)).slice(0, call.limit);
          return Promise.resolve({ data: rows, error: null });
      };
      return { select: () => query };
    },
  };
  // A stand-in for the few query calls the reader makes.
  return { client: fake as never, calls };
}

const me = 'member-1';
const row = (id: string, message: string, extra: Partial<Row> = {}): Row => ({ id, owner_id: me, source_kind: 'private', private_message_id: message, ...extra });

describe('readMessageMarks', () => {
  it('marks the person\'s own saved messages and pending reminders among the loaded messages', async () => {
    const { client } = fakeClient({
      member_saved_messages: [row('s1', 'm1'), row('s2', 'm3', { owner_id: 'someone-else' }), row('s3', 'm2', { source_kind: 'channel' })],
      member_message_reminders: [row('r1', 'm2', { status: 'pending' }), row('r2', 'm1', { status: 'sent' })],
    });
    const marks = await readMessageMarks(client, me, ['m1', 'm2', 'm3']);
    expect([...marks.saved]).toEqual(['m1']);
    expect([...marks.reminded]).toEqual(['m2']);
  });

  it('reads nothing with no messages or no signed-in person', async () => {
    const { client, calls } = fakeClient({});
    expect((await readMessageMarks(client, me, [])).saved.size).toBe(0);
    expect((await readMessageMarks(client, '', ['m1'])).saved.size).toBe(0);
    expect(calls).toEqual([]);
  });

  it('names at most 100 messages in one request, each a capped read', async () => {
    const ids = Array.from({ length: 250 }, (_, index) => `m${String(index).padStart(3, '0')}`);
    const saved = ids.map((id, index) => row(`s${String(index).padStart(3, '0')}`, id));
    const { client, calls } = fakeClient({ member_saved_messages: saved, member_message_reminders: [] });
    const marks = await readMessageMarks(client, me, ids);
    expect(marks.saved.size).toBe(250);
    const savedCalls = calls.filter((call) => call.table === 'member_saved_messages');
    expect(savedCalls).toHaveLength(3);
    for (const call of savedCalls) {
      const named = call.filters.find(([kind]) => kind === 'in')?.[2] as string[];
      expect(named.length).toBeLessThanOrEqual(100);
      expect(call.limit).toBe(501);
    }
  });

  it('leaves a mark absent when its read is refused, and keeps the other', async () => {
    const { client } = fakeClient({ member_message_reminders: [row('r1', 'm1', { status: 'pending' })] }, ['member_saved_messages']);
    const marks = await readMessageMarks(client, me, ['m1']);
    expect(marks.saved.size).toBe(0);
    expect([...marks.reminded]).toEqual(['m1']);
    expect(marks.savedOk).toBe(false);
    expect(marks.remindedOk).toBe(true);
    expect(marks.ready).toBe(false);
    expect(marks.failed).toBe(true);
  });

  it('reports ready when both saved and reminder reads succeed', async () => {
    const { client } = fakeClient({
      member_saved_messages: [row('s1', 'm1')],
      member_message_reminders: [],
    });
    const ok = await readMessageMarks(client, me, ['m1']);
    expect(ok.savedOk).toBe(true);
    expect(ok.remindedOk).toBe(true);
    expect(ok.ready).toBe(true);
    expect(ok.failed).toBe(false);
  });

  it('reports failed and not ready when the reminder read fails', async () => {
    const { client } = fakeClient({ member_saved_messages: [row('s1', 'm1')] }, ['member_message_reminders']);
    const partial = await readMessageMarks(client, me, ['m1']);
    expect(partial.savedOk).toBe(true);
    expect(partial.remindedOk).toBe(false);
    expect(partial.ready).toBe(false);
    expect(partial.failed).toBe(true);
  });
});
