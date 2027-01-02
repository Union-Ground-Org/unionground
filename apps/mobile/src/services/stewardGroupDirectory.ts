import { ReadDeadlineError, withReadDeadline } from '../lib/readDeadline';
import { isReadRefusal } from '../lib/readRefusal';
import { getSupabaseClient } from './supabase';

const PAGE_SIZE = 20;

export type StewardGroup = { id: string; name: string; kind: string };
type GroupDirectoryFailure = 'denied' | 'timeout' | 'unavailable';
export type StewardGroupPage =
  | { ok: true; groups: StewardGroup[]; next: string | null }
  | { ok: false; reason: GroupDirectoryFailure };

function readPage(data: unknown, parent: string | null): StewardGroupPage {
  if (!data || typeof data !== 'object' || !('items' in data) || !('hasMore' in data) || typeof data.hasMore !== 'boolean'
    || !Array.isArray(data.items) || data.items.length > PAGE_SIZE || (!data.items.length && data.hasMore)) {
    return { ok: false, reason: 'unavailable' };
  }
  const items: unknown[] = data.items;
  const groups: StewardGroup[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || !('parentId' in item) || item.parentId !== parent
      || !('id' in item) || typeof item.id !== 'string' || !item.id
      || !('name' in item) || typeof item.name !== 'string'
      || !('kind' in item) || typeof item.kind !== 'string') return { ok: false, reason: 'unavailable' };
    groups.push({ id: item.id, name: item.name, kind: item.kind });
  }
  return { ok: true, groups, next: data.hasMore ? groups.at(-1)?.id ?? null : null };
}

export async function loadStewardGroupPage(parent: string | null, after: string | null): Promise<StewardGroupPage> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, reason: 'unavailable' };
  try {
    // The session determines the organization and the assigned branch. The
    // mobile caller supplies only the parent and cursor returned by the reader.
    const reply = await withReadDeadline(Promise.resolve(client.rpc('list_nested_organization_group_children', {
      p_parent_id: parent, p_after_id: after, p_limit: PAGE_SIZE,
    })));
    if (reply.error) {
      return {
        ok: false,
        reason: isReadRefusal({ ...reply.error, status: reply.status }) ? 'denied' : 'unavailable',
      };
    }
    return readPage(reply.data, parent);
  } catch (error: unknown) {
    return {
      ok: false,
      reason: error instanceof ReadDeadlineError ? 'timeout' : isReadRefusal(error) ? 'denied' : 'unavailable',
    };
  }
}
