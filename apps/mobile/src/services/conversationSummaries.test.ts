import { beforeEach, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => backend, processLock: vi.fn() }));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'http://localhost', supabasePublishableKey: 'test' } }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));
import { loadConversationSummaries, loadMemberDirectPage } from './supabase';
import { findNativeStewardConversation } from '../lib/messageWorkflow';

const conversations = [
  { id: 'named', user_id: 'member', steward_user_id: 'steward-a', title: 'Named committee member', initials: 'NS', created_at: '2026-10-01', updated_at: '2026-10-09' },
  { id: 'general', user_id: 'member', steward_user_id: null, title: 'General committee member', initials: 'GS', created_at: '2026-10-01', updated_at: '2026-10-08' },
  { id: 'other-member', user_id: 'someone-else', steward_user_id: null, title: 'Other worker', initials: 'OM', created_at: '2026-10-01', updated_at: '2026-10-09' },
];
beforeEach(() => {
  backend.from.mockReset().mockImplementation((table: string) => {
    let columns: string[] = [];
    let userID: string | undefined;
    const builder = {
      select: (value: string) => { columns = value.split(','); return builder; },
      eq: (column: string, value: string) => { if (column === 'user_id') userID = value; return builder; },
      order: () => builder,
      limit: () => builder,
      in: () => builder,
      then: (resolve: (result: { data: unknown[]; error: null }) => unknown) => {
        // Apply the requested projection: an omitted binding really disappears.
        const data = table === 'member_conversations'
          ? conversations.filter((row) => row.user_id === userID).map((row) => Object.fromEntries(
            columns.map((column) => [column, row[column as keyof typeof row]]),
          ))
          : [{ conversation_id: 'named', unread_count: 2, latest_message: 'Hello' }];
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return builder;
  });
});
it('preserves named and general committee member routing after the foreground poll replaces the dashboard rows', async () => {
  const refreshed = await loadConversationSummaries('member');
  expect(refreshed.map((row) => row.id)).toEqual(['named', 'general']);
  expect(refreshed[0]).toMatchObject({ stewardUserId: 'steward-a', counterpartRole: 'steward', unreadCount: 2, latestMessage: 'Hello' });
  expect(refreshed[1]).toMatchObject({ stewardUserId: null, counterpartRole: 'steward', unreadCount: 0 });
  expect(findNativeStewardConversation(refreshed)?.id).toBe('general');
  expect(findNativeStewardConversation(refreshed, 'steward-a')?.id).toBe('named');
  expect(findNativeStewardConversation(refreshed, 'steward-b')).toBeNull();
});

it('loads a bounded older worker page and projects only its own returned conversation IDs', async () => {
  const updatedAt = '2025-12-09T17:00:00.123456Z';
  const idAt = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  const cursor = { id: idAt(202), updatedAt };
  const older = Array.from({ length: 201 }, (_, index) => ({
    ...conversations[0]!, id: idAt(201 - index), updated_at: updatedAt,
  }));
  const ownRead = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: older, error: null }),
  };
  const summaries = {
    select: vi.fn().mockReturnThis(),
    in: vi.fn().mockResolvedValue({ data: [{ conversation_id: idAt(201), unread_count: 1, latest_message: 'Older reply' }], error: null }),
  };
  backend.from.mockReset().mockReturnValueOnce(ownRead).mockReturnValueOnce(summaries);
  const page = await loadMemberDirectPage('member', cursor, () => true);

  expect(backend.from.mock.calls).toEqual([['member_conversations'], ['member_conversation_summaries']]);
  expect(ownRead.eq).toHaveBeenCalledExactlyOnceWith('user_id', 'member');
  const at = JSON.stringify(updatedAt);
  expect(ownRead.or).toHaveBeenCalledExactlyOnceWith(`updated_at.lt.${at},and(updated_at.eq.${at},id.lt.${JSON.stringify(cursor.id)})`);
  expect(ownRead.order.mock.calls).toEqual([['updated_at', { ascending: false }], ['id', { ascending: false }]]);
  expect(ownRead.limit).toHaveBeenCalledExactlyOnceWith(201);
  expect(summaries.in).toHaveBeenCalledExactlyOnceWith('conversation_id', older.slice(0, 200).map(({ id }) => id));
  expect(page.rows).toHaveLength(200);
  expect(page.rows[0]).toMatchObject({ id: idAt(201), stewardUserId: 'steward-a', unreadCount: 1, latestMessage: 'Older reply' });
  expect(page.next).toEqual({ id: idAt(2), updatedAt });
});

it('stops the dependent summary read when the account changes during a worker page', async () => {
  let ownsSession = true;
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    limit: vi.fn(async () => {
      ownsSession = false;
      return { data: [conversations[0]], error: null };
    }),
  };
  backend.from.mockReset().mockReturnValueOnce(query);
  await expect(loadMemberDirectPage('member', null, () => ownsSession))
    .resolves.toEqual({ rows: [], next: null, total: null, refused: true });
  expect(backend.from.mock.calls).toEqual([['member_conversations']]);
});
