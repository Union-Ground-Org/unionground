import { useCallback, useEffect, useRef, useState } from 'react';
import type { MemberConversation } from '../models/member';
import { loadUnreadDirectConversations, type UnreadDirectConversations } from '../services/unreadDirectConversations';

export type UnreadDirectState = UnreadDirectConversations & {
  status: 'loading' | 'failed' | 'ready';
  retry(): void;
  confirmRead(id: string): void;
};
const EMPTY: UnreadDirectConversations = { rows: [], total: 0, complete: true };

/** One provider-owned reading shared by the tile, stack, inbox and badge. */
export function useUnreadDirectConversations(userID: string | null, scope: string, refreshToken: unknown, enabled: boolean): UnreadDirectState {
  const [answer, setAnswer] = useState<{ scope: string; value: UnreadDirectConversations; status: UnreadDirectState['status'] } | null>(null);
  const answerRef = useRef(answer);
  const publish = useCallback((next: typeof answer) => { answerRef.current = next; setAnswer(next); }, []);
  const [attempt, setAttempt] = useState(0);
  const ownership = useRef({ scope, enabled, userID });
  ownership.current = { scope, enabled, userID };
  const generation = useRef(0);
  useEffect(() => {
    const read = ++generation.current;
    if (!enabled || !userID) { publish(null); return; }
    const owns = () => generation.current === read && ownership.current.enabled && ownership.current.scope === scope && ownership.current.userID === userID;
    publish({ scope, value: EMPTY, status: 'loading' });
    void loadUnreadDirectConversations(userID, owns).then((value) => {
      if (owns()) publish({ scope, value, status: 'ready' });
    }).catch(() => { if (owns()) publish({ scope, value: EMPTY, status: 'failed' }); });
    return () => { generation.current += 1; };
  }, [attempt, enabled, refreshToken, scope, userID, publish]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const confirmRead = useCallback((id: string) => {
    if (!enabled || !ownership.current.enabled || ownership.current.scope !== scope || ownership.current.userID !== userID) return;
    generation.current += 1;
    // A background recount may have started before this write. Retire it and
    // start another instead of leaving its loading state without an owner.
    const current = answerRef.current;
    if (!current || current.scope !== scope || current.status !== 'ready') {
      setAttempt((value) => value + 1);
      return;
    }
    const wasUnread = current.value.rows.some((row) => row.id === id && row.unreadCount > 0);
    const rows = current.value.rows.map((row) => row.id === id ? { ...row, unreadCount: 0 } : row);
    publish({ ...current, value: { ...current.value, rows, total: Math.max(0, current.value.total - (wasUnread ? 1 : 0)) } });
  }, [enabled, publish, scope, userID]);
  if (!enabled) return { ...EMPTY, status: 'ready', retry, confirmRead };
  const shown = answer?.scope === scope ? answer : null;
  return { ...(shown?.value ?? EMPTY), status: shown?.status ?? 'loading', retry, confirmRead };
}

/**
 * Whether the unread reading still fits the newest conversations, so a check
 * that found nothing new needs no second reading. A failed or partial reading
 * does not fit, nor one that holds an unread conversation older than the
 * newest ones (only a reading of its own sees that one change), nor one whose
 * count was set to read here while the server still says unread.
 */
export function unreadDirectFits(recent: readonly MemberConversation[], reading: Pick<UnreadDirectState, 'status' | 'complete' | 'rows'>): boolean {
  if (reading.status === 'loading') return true;
  if (reading.status === 'failed' || !reading.complete) return false;
  const unread = (rows: readonly MemberConversation[]) => new Map(rows.filter((row) => row.unreadCount > 0).map((row) => [row.id, row.unreadCount]));
  const newest = unread(recent), known = unread(reading.rows);
  return newest.size === known.size && [...known].every(([id, count]) => newest.get(id) === count);
}

export function mergeUnreadDirectConversations(recent: readonly MemberConversation[], unread: readonly MemberConversation[], complete = false, { preserveWindow = false } = {}): MemberConversation[] {
  const base = complete ? recent.map((row) => ({ ...row, unreadCount: 0 })) : recent;
  if (preserveWindow) {
    const counts = new Map(unread.map((row) => [row.id, row.unreadCount]));
    // The raw window owns its ordering and cursor timestamps. A newer
    // summary changes the count here, not the pager's keyset boundary.
    return base.map((row) => counts.has(row.id) ? { ...row, unreadCount: counts.get(row.id)! } : row);
  }
  return [...new Map([...base, ...unread].map((row) => [row.id, row])).values()];
}
