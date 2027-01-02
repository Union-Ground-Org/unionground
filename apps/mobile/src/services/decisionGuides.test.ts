// #14696: the member's batch read of notice guides.
import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ getSupabaseClient: () => null }));

const { loadNoticeDecisionGuides, noticeGuideRead, NOTICE_GUIDE_BATCH } = await import('./decisionGuides');

const guide = { version: 1, title: 'Meeting time', start: 'Read', finish: 'Answer', steps: [{ type: 'action', label: 'Check your shift' }] };

describe('loadNoticeDecisionGuides', () => {
  it('reads at most 32 notice ids a call and keeps only the notices that have a guide', async () => {
    const calls: string[][] = [];
    const ids = Array.from({ length: 40 }, (_, index) => `n${index}`);
    const guides = await loadNoticeDecisionGuides([...ids, 'n0', ''], async (batch) => {
      calls.push(batch);
      return { data: batch.includes('n35') ? { n35: guide } : { n1: guide }, error: null };
    });
    expect(calls.map((batch) => batch.length)).toEqual([NOTICE_GUIDE_BATCH, 8]);
    expect([...guides.keys()]).toEqual(['n1', 'n35']);
    expect(guides.get('n1')).toEqual(guide);
  });

  it('names a guide the shared reader refuses as unreadable, never a partial guide', async () => {
    const guides = await loadNoticeDecisionGuides(['n1'], async () => ({ data: { n1: { ...guide, steps: [{ type: 'action', label: ' padded ' }] } }, error: null }));
    expect(guides.get('n1')).toBe('unreadable');
  });

  it('fails the read on a server error or an answer that is not an object', async () => {
    await expect(loadNoticeDecisionGuides(['n1'], async () => ({ data: null, error: { code: 'PGRST202' } }))).rejects.toEqual({ code: 'PGRST202' });
    await expect(loadNoticeDecisionGuides(['n1'], async () => ({ data: [], error: null }))).rejects.toThrow('Decision guides did not load.');
  });

  it('makes no call when there are no notices', async () => {
    const read = vi.fn();
    expect((await loadNoticeDecisionGuides([], read)).size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('noticeGuideRead', () => {
  it('shows nothing while reading or for a notice with no guide, and the retry after a failure', () => {
    const retry = () => undefined;
    expect(noticeGuideRead({ status: 'loading' }, 'n1')).toEqual({ status: 'none' });
    expect(noticeGuideRead({ status: 'failed', retry }, 'n1')).toEqual({ status: 'failed', retry });
    const ready = { status: 'ready' as const, guides: new Map([['n1', guide as never], ['n2', 'unreadable' as const]]) };
    expect(noticeGuideRead(ready, 'n1')).toEqual({ status: 'ready', guide });
    expect(noticeGuideRead(ready, 'n2')).toEqual({ status: 'unreadable' });
    expect(noticeGuideRead(ready, 'n3')).toEqual({ status: 'none' });
  });
});
