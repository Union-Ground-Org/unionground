import type { MemberConversation } from '../models/member';
import { withReadDeadline } from '../lib/readDeadline';
import { compareCodeUnits } from '../lib/compareText';
import { getSupabaseClient } from './supabase';

export type UnreadDirectConversations = { rows: MemberConversation[]; total: number; complete: boolean };
type Summary = { conversation_id: string; latest_message: string | null; unread_count: number };
type Conversation = { id: string; steward_user_id: string | null; organization_id?: string | null; title: string; initials: string; created_at: string; updated_at: string };
const PAGE = 200;
const MAX_PAGES = 5;

// The security-invoker view contains only the caller's own conversations and
// counts only non-removed steward messages. Filter BEFORE paging so a quiet
// unread conversation behind the newest 200 remains reachable (ledger 1526).
export async function loadUnreadDirectConversations(userID: string, ownsSession: () => boolean): Promise<UnreadDirectConversations> {
  const client = getSupabaseClient();
  if (!client) throw new Error('The secure mobile backend is not configured.');
  let active = true;
  const current = () => { if (!active || !ownsSession()) throw new Error('The unread conversation read expired.'); };
  current();
  return withReadDeadline((async () => {
    const counted = await client.from('member_conversation_summaries').select('conversation_id', { count: 'exact', head: true }).gt('unread_count', 0);
    current();
    if (counted.error) throw counted.error;
    if (typeof counted.count !== 'number') throw new Error('Unread conversations could not be counted.');
    const rows: MemberConversation[] = [];
    let after: string | null = null;
    let exhausted = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      let query = client.from('member_conversation_summaries').select('conversation_id,latest_message,unread_count').gt('unread_count', 0);
      if (after) query = query.gt('conversation_id', after);
      const result = await query.order('conversation_id', { ascending: true }).limit(PAGE);
      current();
      if (result.error) throw result.error;
      const summaries = result.data as Summary[];
      if (summaries.length === 0) { exhausted = true; break; }
      const own = await client.from('member_conversations').select('id,steward_user_id,organization_id,title,initials,created_at,updated_at')
        .eq('user_id', userID).in('id', summaries.map((row) => row.conversation_id));
      current();
      if (own.error) throw own.error;
      const byID = new Map(summaries.map((row) => [row.conversation_id, row]));
      for (const row of own.data as Conversation[]) {
        const summary = byID.get(row.id);
        if (!summary || summary.unread_count <= 0) continue;
        rows.push({ id: row.id, counterpartRole: 'steward', stewardUserId: row.steward_user_id, organizationId: row.organization_id ?? null,
          title: row.title, initials: row.initials, createdAt: row.created_at, updatedAt: row.updated_at,
          unreadCount: summary.unread_count, latestMessage: summary.latest_message });
      }
      const tail = summaries.at(-1)?.conversation_id;
      if (!tail || (after !== null && tail <= after)) throw new Error('Unread conversation paging did not advance.');
      after = tail;
      if (summaries.length < PAGE) { exhausted = true; break; }
    }
    current();
    const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
    unique.sort((left, right) => compareCodeUnits(right.updatedAt, left.updatedAt) || compareCodeUnits(left.id, right.id));
    return { rows: unique, total: counted.count, complete: (exhausted || unique.length === counted.count) && unique.length === counted.count };
  })()).finally(() => { active = false; });
}
