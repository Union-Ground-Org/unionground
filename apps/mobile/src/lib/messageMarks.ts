import type { SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { boundedRows, cappedLimit } from '../../../../src/lib/boundedPage.js';
import { withReadDeadline } from './readDeadline';
import { getSupabaseClient } from '../services/supabase';

// REQ-UNIONGROUND-PHONE-CONVERSATION-MUSE-LOOK-20261209 (#13576):
// a saved message and a message with a pending reminder carry a small
// mark on the bubble's corner as the conversation opens, not only after its
// menu has been read. The person's own saved and reminder rows for the
// loaded messages are read here under row-level security, as the website's
// earlier-page marks read them (src/features/messaging/earlierMarks.js). A
// refused or failed read leaves the marks absent and never hides a message.
// #12620: readiness and failure are reported per
// loaded message set so automatic archiving stays suspended until both
// protection reads succeed; a later failed read retains previously confirmed
// protections; read/write ordering allows newer authoritative reads to retire
// local mark confirmations.

/** Ids named in one request, and rows read per request (one probe row past it). */
const ID_BATCH = 100;
const MARK_PAGE = 500;

let markOrder = 0;

/** Monotonic sequence shared by server marks reads and local mark confirmations. */
export function nextMarkOrder(): number {
  markOrder += 1;
  return markOrder;
}

export type MessageMarksRead = {
  saved: ReadonlySet<string>;
  reminded: ReadonlySet<string>;
  savedOk: boolean;
  remindedOk: boolean;
  ready: boolean;
  failed: boolean;
};

export type MessageMarks = MessageMarksRead & {
  savedOrder: number;
  remindedOrder: number;
  retry: () => void;
};

const noop = (): void => {};

export const NO_MARKS: MessageMarks = {
  saved: new Set(),
  reminded: new Set(),
  savedOk: false,
  remindedOk: false,
  ready: false,
  failed: false,
  savedOrder: 0,
  remindedOrder: 0,
  retry: noop,
};

type MarksState = MessageMarksRead & {
  scope: string;
  savedOrder: number;
  remindedOrder: number;
  loadedKey: string;
};

const EMPTY_MARKS_STATE: MarksState = {
  scope: '',
  saved: new Set(),
  reminded: new Set(),
  savedOk: false,
  remindedOk: false,
  ready: false,
  failed: false,
  savedOrder: 0,
  remindedOrder: 0,
  loadedKey: '',
};

type MarkRow = { id: string; private_message_id: string | null };

async function markedIds(client: SupabaseClient, table: string, userId: string, ids: readonly string[], pendingOnly: boolean): Promise<Set<string>> {
  const marked = new Set<string>();
  for (let index = 0; index < ids.length; index += ID_BATCH) {
    let after: string | null = null;
    for (;;) {
      let query = client.from(table).select('id,private_message_id')
        .eq('owner_id', userId).eq('source_kind', 'private')
        .in('private_message_id', ids.slice(index, index + ID_BATCH));
      if (pendingOnly) query = query.eq('status', 'pending');
      if (after !== null) query = query.gt('id', after);
      const { data, error } = await query.order('id').limit(cappedLimit(MARK_PAGE)).returns<MarkRow[]>();
      if (error) throw error;
      const page = boundedRows(data, MARK_PAGE);
      for (const row of page.rows) if (row.private_message_id) marked.add(row.private_message_id);
      const last = page.rows[page.rows.length - 1];
      if (!page.more || !last) break;
      after = last.id;
    }
  }
  return marked;
}

async function tryMarkedIds(
  client: SupabaseClient,
  table: string,
  userId: string,
  ids: readonly string[],
  pendingOnly: boolean,
): Promise<{ ok: true; ids: Set<string> } | { ok: false }> {
  try {
    return { ok: true, ids: await withReadDeadline(markedIds(client, table, userId, ids, pendingOnly)) };
  } catch {
    return { ok: false };
  }
}

/** The person's own saved and pending-reminder marks for these private messages. */
export async function readMessageMarks(client: SupabaseClient, userId: string, ids: readonly string[]): Promise<MessageMarksRead> {
  if (!userId) {
    return { saved: new Set(), reminded: new Set(), savedOk: false, remindedOk: false, ready: false, failed: false };
  }
  if (!ids.length) {
    return { saved: new Set(), reminded: new Set(), savedOk: true, remindedOk: true, ready: true, failed: false };
  }
  const [savedResult, remindedResult] = await Promise.all([
    tryMarkedIds(client, 'member_saved_messages', userId, ids, false),
    tryMarkedIds(client, 'member_message_reminders', userId, ids, true),
  ]);
  const savedOk = savedResult.ok;
  const remindedOk = remindedResult.ok;
  const ready = savedOk && remindedOk;
  return {
    saved: savedResult.ok ? savedResult.ids : new Set(),
    reminded: remindedResult.ok ? remindedResult.ids : new Set(),
    savedOk,
    remindedOk,
    ready,
    failed: !ready,
  };
}

/**
 * The marks for a conversation's loaded messages, read on open, every 30
 * seconds and on a return to the app, like the reply counts beside them.
 */
export function useMessageMarks(userId: string | undefined, scopeKey: string, ids: readonly string[], enabled: boolean): MessageMarks {
  const [state, setState] = useState<MarksState>(EMPTY_MARKS_STATE);
  const [revision, setRevision] = useState(0);
  const key = JSON.stringify(ids);
  const fullScope = `${enabled ? '1' : '0'}:${userId ?? ''}:${scopeKey}`;
  const retry = useCallback(() => setRevision((value) => value + 1), []);
  // Tooling ledger 1445: the marks clear only for another person, thread or
  // a disabled read; a new message or an earlier page keeps them until the
  // next read lands, so they never blink off.
  useEffect(() => { setState(EMPTY_MARKS_STATE); }, [userId, scopeKey, enabled]);
  useEffect(() => {
    let active = true;
    let version = 0;
    if (!enabled || !userId) return undefined;
    const idList = JSON.parse(key) as string[];
    if (!idList.length) {
      const order = nextMarkOrder();
      setState({
        scope: fullScope,
        saved: new Set(),
        reminded: new Set(),
        savedOk: true,
        remindedOk: true,
        ready: true,
        failed: false,
        savedOrder: order,
        remindedOrder: order,
        loadedKey: key,
      });
      return undefined;
    }
    const load = async () => {
      const current = ++version;
      const startedOrder = nextMarkOrder();
      // A missing client or a failed read retains previously confirmed marks
      // and marks this loaded set not ready so automatic archiving suspends.
      try {
        const client = getSupabaseClient();
        if (!client) {
          if (active && current === version) {
            setState((prev) => {
              const base = prev.scope === fullScope ? prev : EMPTY_MARKS_STATE;
              return { ...base, scope: fullScope, savedOk: false, remindedOk: false, ready: false, failed: true };
            });
          }
          return;
        }
        const next = await readMessageMarks(client, userId, idList);
        if (!active || current !== version) return;
        setState((prev) => {
          const base = prev.scope === fullScope ? prev : EMPTY_MARKS_STATE;
          return {
            scope: fullScope,
            saved: next.savedOk ? next.saved : base.saved,
            reminded: next.remindedOk ? next.reminded : base.reminded,
            savedOk: next.savedOk,
            remindedOk: next.remindedOk,
            ready: next.ready,
            failed: next.failed,
            savedOrder: next.savedOk ? startedOrder : base.savedOrder,
            remindedOrder: next.remindedOk ? startedOrder : base.remindedOrder,
            loadedKey: next.ready ? key : base.loadedKey,
          };
        });
      } catch {
        if (active && current === version) {
          setState((prev) => {
            const base = prev.scope === fullScope ? prev : EMPTY_MARKS_STATE;
            return { ...base, scope: fullScope, savedOk: false, remindedOk: false, ready: false, failed: true };
          });
        }
      }
    };
    void load();
    const timer = setInterval(() => { if (AppState.currentState === 'active') void load(); }, 30000);
    const subscription = AppState.addEventListener('change', (appState) => { if (appState === 'active') void load(); });
    return () => { active = false; clearInterval(timer); subscription.remove(); };
  }, [userId, scopeKey, key, enabled, revision, fullScope]);

  const current = state.scope === fullScope ? state : EMPTY_MARKS_STATE;
  const ready = Boolean(enabled && userId) && (ids.length === 0 || (current.ready && current.loadedKey === key));

  return useMemo<MessageMarks>(() => ({
    saved: current.saved,
    reminded: current.reminded,
    savedOk: current.savedOk,
    remindedOk: current.remindedOk,
    ready,
    failed: current.failed,
    savedOrder: current.savedOrder,
    remindedOrder: current.remindedOrder,
    retry,
  }), [current.saved, current.reminded, current.savedOk, current.remindedOk, ready, current.failed, current.savedOrder, current.remindedOrder, retry]);
}
