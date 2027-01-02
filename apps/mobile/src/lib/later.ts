import type { useApp } from '../state/AppProvider';
import type { MobileSessionWriter } from '../services/supabase';
import type { RequestTicket } from './requestGeneration';
import { withReadDeadline } from './readDeadline';
import { resumeDraftReadsConfirmed, resumeDraftScopeOf } from './resumeDraftOwnership';

export type LaterPart = 'in_progress' | 'archived' | 'completed';
export type LaterCursor = { savedAt: string; id: string };
export type LaterItem = {
  id: string; sourceKind: 'private' | 'channel' | 'task'; messageId: string; targetId: string;
  author: string; place: string; sentAt: string; firstLine: string; firstLineEs: string | null;
  /** #15989: the reader blocked the author; the server sends no name and no words. */
  hidden?: true;
};
export type LaterPage = { items: LaterItem[]; next: LaterCursor | null; count: number; depth: number };

export function laterScope(app: ReturnType<typeof useApp>): string | null {
  const scope = resumeDraftScopeOf(app);
  const chapter = app.dashboard?.member?.chapterID;
  if (!scope || !chapter || !resumeDraftReadsConfirmed(app) || app.dashboard?.member.id !== app.session?.user.id ||
    app.locked || app.privacyCovered || app.sessionRestricted || app.sessionRestrictionPending ||
    app.assuranceUnavailable || app.signOutBusy || !app.confirmedMembershipScope?.some(
      entry => entry.chapterID === chapter && entry.organizationID === app.organizationID,
    )) return null;
  return JSON.stringify([scope, app.notificationHistoryScope, app.sampleHat, app.storeDemo]);
}

export function laterRoute(item: LaterItem): string {
  const target = encodeURIComponent(item.targetId);
  const message = encodeURIComponent(item.messageId);
  if (item.sourceKind === 'channel') return `/channel/${target}?post=${message}`;
  if (item.sourceKind === 'task') return `/task-conversation/${target}?message=${message}`;
  return `/conversation/${target}?message=${message}`;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Later response');
  return value as Record<string, unknown>;
}

function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw new Error('Invalid Later id');
  return value;
}

export function laterCount(value: unknown): number {
  const count = record(value).inProgress;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Error('Invalid Later count');
  return count;
}

export function laterPage(value: unknown, part: LaterPart): LaterPage {
  const page = record(value);
  if (!Array.isArray(page.items)) throw new Error('Invalid Later page');
  const items = page.items.map((raw: unknown): LaterItem => {
    const row = record(raw);
    const { sourceKind, author, place, sentAt, firstLine, firstLineEs } = row;
    const hidden: Pick<LaterItem, 'hidden'> = row.hidden === true ? { hidden: true } : {};
    if (row.status !== part || (sourceKind !== 'private' && sourceKind !== 'channel' && sourceKind !== 'task')
      || typeof author !== 'string' || typeof place !== 'string' || typeof sentAt !== 'string' || typeof firstLine !== 'string') {
      throw new Error('Invalid Later item');
    }
    return { id: id(row.id), targetId: id(row.targetId), messageId: id(row.messageId), sourceKind, author, place, sentAt, firstLine,
      firstLineEs: typeof firstLineEs === 'string' ? firstLineEs : null, ...hidden };
  });
  const next = page.next === null ? null : record(page.next);
  if (next && (typeof next.savedAt !== 'string' || !next.savedAt)) throw new Error('Invalid Later cursor');
  return { items, next: next ? { savedAt: String(next.savedAt), id: id(next.id) } : null, count: laterCount(page.counts), depth: 1 };
}

// The server filters unreadable sources before paging. Even an unchanged
// count cannot authorize a cached prefix: another save may have replaced it.
// Rebuild only the requested depth, following each fresh two-field cursor.
export async function readLaterPages(writer: MobileSessionWriter, ticket: RequestTicket, part: LaterPart,
  depth: number, publish: (page: LaterPage) => void) {
  const seen = new Set<string>();
  const items: LaterItem[] = [];
  let before: LaterCursor | null = null;
  let total: unknown;
  for (let index = 1; index <= depth; index++) {
    const data = await laterRpc(writer, ticket, 'list_member_later', {
      p_status: part, p_limit: 50,
      ...(before ? { p_before_saved_at: before.savedAt, p_before_id: before.id } : {}),
    });
    ticket.assertCurrent();
    const page = laterPage(data, part);
    const count = record(data.counts)[part === 'in_progress' ? 'inProgress' : part];
    if (index > 1 && count !== total) throw new LaterListChanged();
    total = count;
    for (const item of page.items) {
      if (!seen.has(item.id)) items.push(item);
      seen.add(item.id);
    }
    publish({ ...page, items: [...items], depth: index });
    before = page.next;
    if (!before) break;
  }
}

export class LaterListChanged extends Error {}

// Check the mounted workspace again after the session lock, before dispatch.
// A timed-out client acquisition must not dispatch a late mutation.
export async function laterRpc(writer: MobileSessionWriter, ticket: RequestTicket, name: string, args: Record<string, unknown> = {}) {
  ticket.assertCurrent();
  const client = await withReadDeadline(writer.client()).catch(accessFailed);
  ticket.assertCurrent();
  const { data, error, status }: { data: unknown; error: unknown; status?: number } = await withReadDeadline(Promise.resolve(client.rpc(name, args)));
  if (status === 401 || status === 403 || !await withReadDeadline(writer.isCurrent()).catch(accessFailed)) throw new LaterAccessError();
  if (error) throw error;
  ticket.assertCurrent();
  return record(data);
}

export class LaterAccessError extends Error {}

function accessFailed(cause: unknown): never {
  throw new LaterAccessError('Later session unavailable', { cause });
}
