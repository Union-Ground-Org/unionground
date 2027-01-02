import { beforeEach, expect, it, vi } from 'vitest';
import type { MobileSessionWriter } from './supabase';
const port = vi.hoisted(() => ({ rpc: vi.fn(), pages: [] as unknown[][], filters: [] as unknown[], ranges: [] as number[][] }));
vi.mock('./supabase', () => ({ getSupabaseClient: () => null }));
import { createQuickAddTask, loadTaskPlaces, quickAddMayRetry, type MessageTaskSource } from './taskQuickAdd';
const client = {} as Awaited<ReturnType<MobileSessionWriter['client']>>;
Object.assign(client, { rpc: port.rpc, from: (name: string) => {
    expect(name).toBe('chapter_workstreams');
    const query = { select: () => query, eq: (...args: unknown[]) => { port.filters.push(args); return query; },
      is: (...args: unknown[]) => { port.filters.push(args); return query; }, order: () => query,
      range: async (start: number, end: number) => { port.ranges.push([start, end]); return { data: port.pages.shift() ?? [], error: null }; } };
    return query;
  } });
const writer: MobileSessionWriter = {
  userId: 'staff-a',
  client: async () => client,
  session: async () => { throw new Error('No session read expected'); },
  check: async () => 'current',
  isCurrent: async () => true,
  acknowledged: async (value) => ({ acknowledged: true, value, continuationCurrent: true }),
};
beforeEach(() => { port.rpc.mockReset(); port.pages = []; port.filters = []; port.ranges = []; });
const fields = { title: ' Call Dana ', status: 'to_do' as const, dueDate: null, assigneeId: null, workstream: 'General' };
it('creates a message-linked task atomically with exact scope assertions and carries created on replay and creation', async () => {
  const source: MessageTaskSource = { kind: 'private_message', id: 'message-a', chapterId: 'chapter-a', organizationId: 'org-a' };
  port.rpc.mockResolvedValueOnce({ data: { created: false, task: { id: 'existing', title: 'Existing title', status: 'backlog', workstream: 'General', updated_at: '2026-12-12T09:00:00Z' } }, error: null });
  expect(await createQuickAddTask(writer, fields, () => true, source)).toMatchObject({
    created: false,
    task: { id: 'existing', title: 'Existing title', status: 'backlog' },
  });
  expect(port.rpc).toHaveBeenCalledWith('create_chapter_task_from_message', {
    p_kind: 'private_message', p_id: 'message-a', p_chapter_id: 'chapter-a', p_organization_id: 'org-a',
    p_fields: { title: 'Call Dana', status: 'to_do', due_date: null, assignee_id: null, workstream: 'General' },
  });
  port.rpc.mockResolvedValueOnce({ data: { created: true, task: { id: 'fresh', title: 'Call Dana', status: 'to_do', workstream: 'General', updated_at: '2026-12-12T09:05:00Z' } }, error: null });
  expect(await createQuickAddTask(writer, fields, () => true, source)).toMatchObject({
    created: true,
    task: { id: 'fresh', title: 'Call Dana', status: 'to_do' },
  });
});
it('uses the existing title-only server path with its optional fields and reads the saved row', async () => {
  port.rpc.mockResolvedValue({ data: [{ id: 'task-a', title: 'Call Dana', status: 'to_do', workstream: 'General', updated_at: '2026-12-12T04:00:00Z' }], error: null });
  expect(await createQuickAddTask(writer, fields, () => true)).toMatchObject({
    created: true,
    task: { id: 'task-a', title: 'Call Dana', status: 'to_do' },
  });
  expect(port.rpc).toHaveBeenCalledWith('create_chapter_task', { p_fields: { title: 'Call Dana', status: 'to_do', due_date: null, assignee_id: null, workstream: 'General' } });
});
it('refuses invalid titles and a stale sheet before dispatch', async () => {
  await expect(createQuickAddTask(writer, { ...fields, title: ' ' }, () => true)).rejects.toThrow();
  await expect(createQuickAddTask(writer, fields, () => false)).rejects.toThrow();
  expect(port.rpc).not.toHaveBeenCalled();
});
it('keeps a lost acknowledgement uncertain, and recognizes a rolled-back server refusal', async () => {
  port.rpc.mockResolvedValue({ data: null, error: null });
  await expect(createQuickAddTask(writer, fields, () => true)).rejects.toThrow('not confirmed');
  expect(quickAddMayRetry(new Error('network'))).toBe(false);
  expect(quickAddMayRetry({ code: '42501' })).toBe(true);
  expect(quickAddMayRetry({ code: '22023' })).toBe(true);
});
it('reads all active places in exactly the selected campaign, including beyond one page', async () => {
  port.pages = [Array.from({ length: 200 }, (_, index) => ({ id: String(index), name: `Place ${index}` })), [{ id: 'last', name: 'Last place' }]];
  const result = await loadTaskPlaces(writer, 'chapter-a');
  expect(result).toHaveLength(201);
  expect(result.at(-1)).toBe('Last place');
  expect(port.ranges).toEqual([[0, 199], [200, 399]]);
  expect(port.filters).toEqual([['chapter_id', 'chapter-a'], ['archived_at', null], ['chapter_id', 'chapter-a'], ['archived_at', null]]);
});
