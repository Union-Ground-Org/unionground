// REQ-UNIONGROUND-DECISION-GUIDE-PHONE-SCREENS-20261218 (#14696): the guides
// attached to the notices a member can already read. The server reader
// (get_member_notice_decision_guides, 20261218170200) runs under the notice's
// own row security, takes 1 to 32 notice ids and answers an object of id to
// guide, leaving out notices with no guide and any it will not show. Every
// guide is checked with the website's reader; one that fails the check is
// named unreadable rather than drawn in part.
import { useCallback, useEffect, useMemo, useState } from 'react';

import { readDecisionGuide, type DecisionGuide } from '../../../../src/lib/decisionGuide.js';
import type { DecisionGuideRead } from '../components/DecisionGuideView';
import { withReadDeadline } from '../lib/readDeadline';
import { getSupabaseClient } from './supabase';

export const NOTICE_GUIDE_BATCH = 32;

export type NoticeGuides = ReadonlyMap<string, DecisionGuide | 'unreadable'>;

type RpcAnswer = { data: unknown; error: unknown };
type GuideReader = (ids: string[]) => PromiseLike<RpcAnswer>;

const defaultReader: GuideReader = (ids) => {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('The secure mobile backend is not configured.');
  return supabase.rpc('get_member_notice_decision_guides', { p_notice_ids: ids });
};

export async function loadNoticeDecisionGuides(noticeIDs: readonly string[], read: GuideReader = defaultReader): Promise<NoticeGuides> {
  const ids = [...new Set(noticeIDs.filter((id) => typeof id === 'string' && id !== ''))];
  const guides = new Map<string, DecisionGuide | 'unreadable'>();
  for (let start = 0; start < ids.length; start += NOTICE_GUIDE_BATCH) {
    const batch = ids.slice(start, start + NOTICE_GUIDE_BATCH);
    const result = await withReadDeadline(Promise.resolve(read(batch)));
    if (result.error) throw result.error;
    const rows = result.data;
    if (rows === null || typeof rows !== 'object' || Array.isArray(rows)) throw new Error('Decision guides did not load.');
    for (const id of batch) {
      if (!Object.hasOwn(rows, id)) continue;
      guides.set(id, readDecisionGuide(Reflect.get(rows, id)) ?? 'unreadable');
    }
  }
  return guides;
}

/** What one notice card shows for its guide, from a batch read. */
export function noticeGuideRead(state: NoticeGuideState, noticeID: string): DecisionGuideRead {
  // A card shows nothing while its guide is read: most notices have none.
  if (state.status === 'loading') return { status: 'none' };
  if (state.status === 'failed') return { status: 'failed', retry: state.retry };
  const guide = state.guides.get(noticeID);
  if (!guide) return { status: 'none' };
  return guide === 'unreadable' ? { status: 'unreadable' } : { status: 'ready', guide };
}

export type NoticeGuideState =
  | { status: 'loading' }
  | { status: 'failed'; retry: () => void }
  | { status: 'ready'; guides: NoticeGuides };

/**
 * One batch read for the notices on a screen. No notices, no read. A failed
 * read leaves every notice readable and offers a retry for the guides alone.
 */
export function useNoticeDecisionGuides(noticeIDs: readonly string[], enabled = true): NoticeGuideState {
  const key = useMemo(() => [...new Set(noticeIDs)].sort().join('|'), [noticeIDs]);
  const [reload, setReload] = useState(0);
  const [state, setState] = useState<{ key: string; reload: number; guides: NoticeGuides | null; failed: boolean } | null>(null);
  const retry = useCallback(() => setReload((value) => value + 1), []);
  useEffect(() => {
    if (!enabled || key === '') return undefined;
    let current = true;
    void loadNoticeDecisionGuides(key.split('|'))
      .then((guides) => { if (current) setState({ key, reload, guides, failed: false }); })
      .catch(() => { if (current) setState({ key, reload, guides: null, failed: true }); });
    return () => { current = false; };
  }, [enabled, key, reload]);
  if (!enabled || key === '') return { status: 'ready', guides: new Map() };
  if (!state || state.key !== key || state.reload !== reload) return { status: 'loading' };
  return state.failed || !state.guides ? { status: 'failed', retry } : { status: 'ready', guides: state.guides };
}
