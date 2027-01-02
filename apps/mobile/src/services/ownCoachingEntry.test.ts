import { expect, it, vi } from 'vitest';
import { tableStandIn } from '../testing/stubSessionWriter';

const store = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], error: null as unknown }));
vi.mock('./supabase', () => ({ getSupabaseClient: () => ({ from: tableStandIn((table) => {
  expect(table).toBe('chapter_health_coaching');
  return { rows: store.rows, error: store.error };
}) }) }));
import { findOwnCoachingEntry } from './ownCoachingEntry';

// Record 16114: only the person's own entry, in that chapter, newer than the
// chapter's newest note before the first send, with every word as sent.
const row = { chapter_id: 'chapter-a', author_id: 'advisor-a', summary: 'Weekly check-in held', next_action: 'Call the unit lead', attention_level: 'support', created_at: '2026-12-24T15:00:00+00:00' };
const sent = { chapter: 'chapter-a', summary: ' Weekly check-in held ', nextAction: 'Call the unit lead', attentionLevel: 'support', after: '2026-12-20T15:00:00+00:00' };

it('finds the entry as it was sent', async () => {
  store.rows = [row];
  expect(await findOwnCoachingEntry('advisor-a', sent)).toEqual({ createdAt: row.created_at });
  expect(await findOwnCoachingEntry('advisor-a', { ...sent, after: null })).toEqual({ createdAt: row.created_at });
});

it.each([
  ['somebody else wrote it', { author_id: 'advisor-b' }],
  ['it is another campaign\u2019s', { chapter_id: 'chapter-b' }],
  ['it was there before', { created_at: '2026-12-19T15:00:00+00:00' }],
  ['the summary differs', { summary: 'Weekly check-in moved' }],
  ['the next action differs', { next_action: '' }],
  ['the attention level differs', { attention_level: 'urgent' }],
])('does not take a note for it when %s', async (_why, change) => {
  store.rows = [{ ...row, ...change }];
  expect(await findOwnCoachingEntry('advisor-a', sent)).toBeNull();
});

it('refuses instead of answering when it cannot read', async () => {
  await expect(findOwnCoachingEntry(null, sent)).rejects.toThrow('No signed-in person');
  store.error = new Error('offline');
  await expect(findOwnCoachingEntry('advisor-a', sent)).rejects.toThrow('offline');
  store.error = null;
});
