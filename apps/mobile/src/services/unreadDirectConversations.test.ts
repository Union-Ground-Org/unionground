import { beforeEach, expect, it, vi } from 'vitest';
const port = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('./supabase', () => ({ getSupabaseClient: () => ({ from: port.from }) }));
import { loadUnreadDirectConversations } from './unreadDirectConversations';

let size = 250;
let unread = new Set([10, 205, 240]);
let failed = '';
let headFailed = false;
let afterRead: (() => void) | null = null;
const calls: { table: string; filters: [string, unknown[]][] }[] = [];
beforeEach(() => {
  size = 250; unread = new Set([10, 205, 240]); failed = ''; headFailed = false; afterRead = null; calls.length = 0;
  port.from.mockImplementation((table: string) => {
    const filters: [string, unknown[]][] = [];
    calls.push({ table, filters });
    const query: Record<string, unknown> = {};
    for (const key of ['select', 'gt', 'eq', 'in', 'order', 'limit']) query[key] = (...args: unknown[]) => { filters.push([key, args]); return query; };
    query.then = (resolve: (result: unknown) => void) => {
      const countOnly = filters.some(([key, args]) => key === 'select' && (args[1] as { head?: boolean } | undefined)?.head);
      const after = filters.find(([key, args]) => key === 'gt' && args[0] === 'conversation_id')?.[1][1] as string | undefined;
      const id = (index: number) => `c${String(index).padStart(4, '0')}`;
      let data: unknown[];
      if (table === 'member_conversation_summaries') data = [...unread].map(index => ({ conversation_id: id(index), latest_message: `Message ${index}`, unread_count: 1 })).filter(row => !after || row.conversation_id > after).slice(0, 200);
      else {
        const ids = filters.find(([key]) => key === 'in')?.[1][1] as string[];
        data = Array.from({ length: size }, (_, index) => index + 1).filter(index => ids.includes(id(index))).map(index => ({ id: id(index), title: `Committee ${index}`, initials: 'TS', steward_user_id: 'steward', created_at: '2026-01-01T00:00:00Z', updated_at: new Date(Date.UTC(2026, 11, 1) - index * 60000).toISOString() }));
      }
      afterRead?.();
      return Promise.resolve({ data, count: unread.size, error: failed === table || (countOnly && headFailed) ? { message: 'refused' } : null }).then(resolve);
    };
    return query;
  });
});
it('reads unread conversations at depths 10, 205 and 240 instead of the newest 200', async () => {
  const result = await loadUnreadDirectConversations('member', () => true);
  expect(result.rows.map(row => row.title)).toEqual(['Committee 10', 'Committee 205', 'Committee 240']);
  expect(result).toMatchObject({ total: 3, complete: true });
  expect(calls.find(call => call.table === 'member_conversations')?.filters).toContainEqual(['eq', ['user_id', 'member']]);
});
it('pages 1,000 unread conversations with a stable key and reports the remaining count', async () => {
  size = 1050; unread = new Set(Array.from({ length: size }, (_, index) => index + 1));
  const result = await loadUnreadDirectConversations('member', () => true);
  expect(result.rows).toHaveLength(1000);
  expect(result).toMatchObject({ total: 1050, complete: false });
  expect(calls.filter(call => call.table === 'member_conversation_summaries' && call.filters.some(([key]) => key === 'limit'))).toHaveLength(5);
});
it.each(['member_conversation_summaries', 'member_conversations'])('refuses a failed %s read instead of returning caught up', async (table) => {
  failed = table;
  await expect(loadUnreadDirectConversations('member', () => true)).rejects.toBeTruthy();
});
it('refuses a failed count even when rows could be read', async () => {
  headFailed = true;
  await expect(loadUnreadDirectConversations('member', () => true)).rejects.toBeTruthy();
});
it('drops the result if the account changes mid-read', async () => {
  let current = true;
  afterRead = () => { current = false; };
  await expect(loadUnreadDirectConversations('member', () => current)).rejects.toThrow('expired');
});
