import { getSupabaseClient } from './supabase';

/** What was sent as a coaching entry. `after`: the newest note the chapter had before the first send; null for none. */
export type SentCoachingEntry = { chapter: string; summary: string; nextAction: string; attentionLevel: string; after: string | null };

// The chapter's list shows its newest 20 notes, by their authors' names only.
const OWN_ENTRIES = 20;

/**
 * Record 16114: after a lost answer, the coaching entry the person just added:
 * their own, in that chapter, newer than `after`, with every word and the
 * attention level as sent.
 */
export async function findOwnCoachingEntry(userID: string | null, sent: SentCoachingEntry): Promise<{ createdAt: string } | null> {
  const supabase = getSupabaseClient();
  if (!supabase || !userID) throw new Error('No signed-in person to read coaching entries for.');
  const own = supabase.from('chapter_health_coaching').select('summary,next_action,attention_level,created_at')
    .eq('chapter_id', sent.chapter).eq('author_id', userID);
  const { data, error } = await (sent.after ? own.gt('created_at', sent.after) : own).order('created_at', { ascending: false }).limit(OWN_ENTRIES);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('The coaching entries could not be read.');
  const row = (data as Record<string, unknown>[]).find((item) => item.summary === sent.summary.trim()
    && item.next_action === sent.nextAction.trim() && item.attention_level === sent.attentionLevel);
  return row ? { createdAt: String(row.created_at) } : null;
}
