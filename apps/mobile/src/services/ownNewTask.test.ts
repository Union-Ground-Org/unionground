import { expect, it, vi } from 'vitest';
import { stubSessionWriter, tableStandIn } from '../testing/stubSessionWriter';
vi.mock('./supabase', () => ({ getSupabaseClient: () => null }));
import { findOwnNewTask, newestOwnTaskTime, type SentTask } from './ownNewTask';

// Record 16114: only the person's own new task with this title is the one whose answer was lost.
it('finds the task just made, never an older one, somebody else’s or an archived one', async () => {
  const made = { id: 'new', title: 'Call Dana', created_by: 'staff-a', created_at: '2026-12-12T04:00:00Z', updated_at: '2026-12-12T04:00:00Z', status: 'to_do', workstream: 'General', deleted_at: null };
  let rows: Record<string, unknown>[] = [made];
  let error: unknown = null;
  const reader = stubSessionWriter(() => ({ from: tableStandIn(() => ({ rows, error })) }), 'staff-a');
  const since = '2026-12-11T09:00:00Z';
  const sent: SentTask = { title: ' Call Dana ', status: 'to_do', dueDate: null, workstream: 'General' };
  expect(await findOwnNewTask(reader, sent, since)).toMatchObject({ id: 'new', title: 'Call Dana' });
  expect(await newestOwnTaskTime(reader)).toBe('2026-12-12T04:00:00Z');
  for (const change of [{ created_at: since }, { created_by: 'staff-b' }, { title: 'Call Rowan' }, { deleted_at: '2026-12-12T05:00:00Z' }, { workstream: 'Organizing' }, { status: 'backlog' }, { due_date: '2026-12-30' }]) {
    rows = [{ ...made, ...change }];
    expect(await findOwnNewTask(reader, sent, since)).toBeNull();
  }
  rows = [{ ...made, due_date: '2026-12-30' }];
  expect(await findOwnNewTask(reader, { ...sent, dueDate: '2026-12-30' }, since)).toMatchObject({ id: 'new' });
  // It landed, and somebody moved it before the look: it is still the one.
  for (const change of [{ workstream: 'Organizing' }, { status: 'in_progress' }, { due_date: '2026-12-30' }]) {
    rows = [{ ...made, ...change, updated_at: '2026-12-12T04:00:09Z' }];
    expect(await findOwnNewTask(reader, sent, since)).toMatchObject({ id: 'new' });
  }
  // One that stands as it was sent goes before a newer one that was changed.
  rows = [{ ...made, id: 'moved', workstream: 'Organizing', updated_at: '2026-12-12T04:00:09Z' }, made];
  expect(await findOwnNewTask(reader, sent, since)).toMatchObject({ id: 'new' });
  rows = [];
  expect(await newestOwnTaskTime(reader)).toBeNull();
  error = { message: 'TypeError: Network request failed' };
  await expect(findOwnNewTask(reader, sent, since)).rejects.toBeTruthy();
  await expect(newestOwnTaskTime(reader)).rejects.toBeTruthy();
});
