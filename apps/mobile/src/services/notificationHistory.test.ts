import { expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('react-native-url-polyfill/auto', () => ({}));
vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) } }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => backend, processLock: vi.fn() }));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: true, supabaseUrl: 'http://localhost', supabasePublishableKey: 'test' } }));
vi.mock('../lib/secureSessionStorage', () => ({ createBackendScopedSessionStorage: () => ({}) }));

import { loadEarlierMemberNotifications } from './supabase';

it('scopes older alerts to the worker and uses a stable cursor when times match', async () => {
  const createdAt = '2026-12-01T00:00:00.000001Z';
  const conversationID = '5b0d6c2e-7f41-4c39-9a52-1f3e8d7c6b10';
  const rows = Array.from({ length: 51 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(51 - index).padStart(12, '0')}`,
    created_at: createdAt, title: `Alert ${index}`, body: 'Update', kind: index === 1 ? 'messages' : 'general',
    copy_key: index === 0 ? 'requests.access.declined' : index === 1 ? 'steward.message' : null,
    peer_conversation_id: null,
    member_conversation_id: index === 1 ? conversationID : null,
    source_chapter_id: index === 0 ? conversationID : null,
    read_at: null,
  }));
  const at = JSON.stringify(createdAt);
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValueOnce({ data: rows, error: null })
      .mockResolvedValueOnce({ data: [rows[50]], error: null }),
  };
  backend.from.mockReturnValue(query);
  const before = { id: '00000000-0000-4000-8000-000000000052', createdAt };
  const first = await loadEarlierMemberNotifications('member-a', before);
  expect(backend.from).toHaveBeenCalledWith('member_notifications');
  expect(query.select).toHaveBeenCalledWith('id,title,body,kind,copy_key,peer_conversation_id,member_conversation_id,organization_id,source_chapter_id,read_at,created_at');
  expect(query.eq).toHaveBeenCalledWith('user_id', 'member-a');
  expect(query.or).toHaveBeenNthCalledWith(1, `created_at.lt.${at},and(created_at.eq.${at},id.lt.${JSON.stringify(before.id)})`);
  expect(query.order.mock.calls).toEqual([['created_at', { ascending: false }], ['id', { ascending: false }]]);
  expect(query.limit).toHaveBeenCalledWith(51);
  expect(first.notifications).toHaveLength(50);
  expect(first.notifications[0]?.copyKey).toBe('requests.access.declined');
  expect(first.notifications[1]?.href).toBe(`/conversation/${conversationID}`);
  expect(first.notifications.slice(0, 2).map((row) => row.sourceChapterID)).toEqual([conversationID, undefined]);
  expect(first.earlierCursor).toEqual({ id: rows[49]!.id, createdAt });
  const second = await loadEarlierMemberNotifications('member-a', first.earlierCursor!);
  expect(query.or).toHaveBeenNthCalledWith(2, `created_at.lt.${at},and(created_at.eq.${at},id.lt.${JSON.stringify(rows[49]!.id)})`);
  expect(second.notifications.map((row) => row.id)).toEqual([rows[50]!.id]);
  expect(second.earlierCursor).toBeNull();
});
