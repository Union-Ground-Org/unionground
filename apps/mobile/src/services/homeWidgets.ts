import type { Session } from '@supabase/supabase-js';
import * as Crypto from 'expo-crypto';

import HomeWidgetsModule from '../../modules/home-widgets/src/HomeWidgetsModule';
import { inStoreDemoSpace } from '../lib/deviceStoreSpace';
import { messageTimestamp } from '../lib/messagingShared';
import { createCapturedSessionRpcClient, getSupabaseClient } from './supabase';
import { createHomeWidgetController, widgetSnapshot, type HomeWidgetScope } from './homeWidgetSnapshot';
import { loadChannelBlocks, shownChannelPostsFilter } from '../../../../src/features/messaging/channelBlocks.js';
import { groupTimeZone, zoneDay } from '../../../../src/lib/zoneTime.js';

const unavailable = async () => { throw new Error('Install a native build with home-screen widgets.'); };
export const homeWidgetsAvailable = HomeWidgetsModule !== null;
export const homeWidgets = createHomeWidgetController({
  // The widget extension has one shared native store. A store demo may
  // neither clear the member's snapshot nor replace it with demo counts.
  resetAsync: async (generation) => {
    if (!inStoreDemoSpace()) await HomeWidgetsModule?.resetAsync(generation);
  },
  publishAsync: async (...snapshot) => {
    if (inStoreDemoSpace()) return;
    if (!HomeWidgetsModule) return unavailable();
    await HomeWidgetsModule.publishAsync(...snapshot);
  },
}, () => Crypto.randomUUID());

export function purgeHomeWidgets(): void {
  void homeWidgets.disable().catch(() => undefined);
}

export function suspendHomeWidgets(): void {
  void homeWidgets.suspend().catch(() => undefined);
}

const MAX_ROWS = 1_000;
const SPACE_COUNT_BATCH = 8;
type Membership = { chapterId: string; organizationId: string; selected: boolean };
type HeadCount = { count: number | null; error: unknown };

function selectedChapterTimeZone(value: unknown, chapterID: string): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Widget counts unavailable.');
  const payload = value as { released?: unknown; chapters?: unknown };
  if (payload.released === false) return groupTimeZone(null);
  if (payload.released !== true || !Array.isArray(payload.chapters)) throw new Error('Widget counts unavailable.');
  for (const entry of payload.chapters as unknown[]) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const chapter = entry as { chapterId?: unknown; timeZone?: unknown };
    if (chapter.chapterId !== chapterID || typeof chapter.timeZone !== 'string') continue;
    return groupTimeZone(chapter.timeZone);
  }
  throw new Error('Widget counts unavailable.');
}

function exactCount(result: HeadCount): number {
  if (result.error || typeof result.count !== 'number') throw new Error('Widget counts unavailable.');
  return result.count;
}

export async function readHomeWidgetSnapshot(session: Session, scope: HomeWidgetScope) {
  const readStartedAt = Date.now();
  const auth = getSupabaseClient();
  if (!auth || session.user.id !== scope.userID) throw new Error('Widget counts unavailable.');
  const { data: identity, error: identityError } = await auth.auth.getUser(session.access_token);
  if (identityError || identity.user?.id !== scope.userID) throw new Error('Widget counts unavailable.');
  const client = createCapturedSessionRpcClient(session);
  const confirmScope = async () => {
    const result = await client.rpc('get_my_chapter_memberships');
    if (result.error || !Array.isArray(result.data) || !(result.data as Membership[]).some((row) => (
      row.selected === true && row.chapterId === scope.chapterID && row.organizationId === scope.organizationID
    ))) throw new Error('Widget counts unavailable.');
  };
  await confirmScope();
  const groupTimeZones: { data: unknown; error: unknown } = await client.rpc('get_group_time_zones');
  if (groupTimeZones.error) throw new Error('Widget counts unavailable.');
  const timeZone = selectedChapterTimeZone(groupTimeZones.data, scope.chapterID);
  const date = new Date(readStartedAt);
  const day = zoneDay(date, timeZone);
  if (!day) throw new Error('Widget counts unavailable.');
  const [primaryTasks, assignments, conversations, spaces, reads] = await Promise.all([
    client.from('chapter_tasks').select('id,due_date,status', { count: 'exact' })
      .eq('chapter_id', scope.chapterID).eq('assignee_id', scope.userID).eq('due_date', day).neq('status', 'done')
      .limit(MAX_ROWS + 1),
    client.from('chapter_task_assignments').select('task_id,chapter_tasks!inner(id,due_date,status)', { count: 'exact' })
      .eq('chapter_id', scope.chapterID).eq('assignee_id', scope.userID)
      .eq('chapter_tasks.due_date', day).neq('chapter_tasks.status', 'done').limit(MAX_ROWS + 1),
    client.from('member_conversations').select('id', { count: 'exact' }).eq('user_id', scope.userID)
      .eq('organization_id', scope.organizationID).limit(MAX_ROWS + 1),
    client.from('chapter_spaces').select('id', { count: 'exact' }).eq('chapter_id', scope.chapterID)
      .is('archived_at', null).limit(MAX_ROWS + 1),
    client.from('chapter_space_reads').select('space_id,last_read_at', { count: 'exact' }).eq('user_id', scope.userID).limit(MAX_ROWS + 1),
  ]);
  for (const result of [primaryTasks, assignments, conversations, spaces, reads]) if (result.error) throw new Error('Widget counts unavailable.');
  if ([primaryTasks, assignments, conversations, spaces, reads].some((result) => result.count == null || result.count !== result.data?.length || result.count > MAX_ROWS)) {
    throw new Error('Widget counts unavailable.');
  }
  const assignedTaskIDs = [...new Set((assignments.data ?? []).map((row: { task_id: string }) => row.task_id))];
  const assignedTasks = assignedTaskIDs.length
    ? await client.from('chapter_tasks').select('id,due_date,status', { count: 'exact' })
      .eq('chapter_id', scope.chapterID).in('id', assignedTaskIDs).eq('due_date', day).neq('status', 'done').limit(MAX_ROWS + 1)
    : { data: [], count: 0, error: null };
  if (assignedTasks.error || assignedTasks.count == null || assignedTasks.count !== assignedTasks.data?.length || assignedTasks.count > MAX_ROWS) {
    throw new Error('Widget counts unavailable.');
  }
  const todayTaskIDs = new Set([
    ...(primaryTasks.data ?? []).map((row: { id: string }) => row.id),
    ...(assignedTasks.data ?? []).map((row: { id: string }) => row.id),
  ]);
  const conversationIDs = (conversations.data ?? []).map((row: { id: string }) => row.id);
  const cursors = new Map((reads.data ?? []).map((row: { space_id: string; last_read_at: string }) => [row.space_id, row.last_read_at]));
  // BUG-UG-UNREAD-WIDGET-FAILS-PAST-1000-CHANNEL-POSTS-20261106: the
  // chapter's post history grows without bound, so unread threads are counted
  // on the server, one exact head count per visible space: threads with a live
  // post newer than that space's cursor (any live post when never read, the
  // shared readCursor rule). No post or thread rows leave the server.
  // #16465: what the inbox leaves out is left out here, on the server too: removed
  // posts, and posts of people the member blocked, except official ones. Null
  // when nobody is blocked, on a server without the list, and for more people
  // than a request line holds.
  const shown = shownChannelPostsFilter(await loadChannelBlocks(client).catch(() => { throw new Error('Widget counts unavailable.'); }));
  const unreadThreadCount = (spaceID: string) => {
    const cursor = cursors.get(spaceID) ?? null;
    const others = client.from('chapter_threads').select('id,chapter_thread_posts!inner(id)', { count: 'exact', head: true })
      .eq('chapter_id', scope.chapterID).eq('space_id', spaceID).is('chapter_thread_posts.deleted_at', null)
      .is('chapter_thread_posts.removed_at', null)
      // The person's own posts are never unread for them (shared channel rule,
      // BUG-UG-OWN-POSTS-COUNT-AS-UNREAD-20261111). A deleted
      // author's posts keep a null author_id, and SQL never treats null as
      // not equal, so they are matched explicitly, as isOwnChannelPost does
      // (BUG-UG-NATIVE-HOME-WIDGET-UNREAD-SKIPS-POSTS-BY-DELETED-AUTHORS-20261115).
      .or(`author_id.is.null,author_id.neq.${scope.userID}`, { referencedTable: 'chapter_thread_posts' });
    const query = shown ? others.or(shown, { referencedTable: 'chapter_thread_posts' }) : others;
    return messageTimestamp(cursor) == null ? query : query.gt('chapter_thread_posts.created_at', cursor);
  };
  const spaceIDs = (spaces.data ?? []).map((row: { id: string }) => row.id);
  const threadCounts: HeadCount[] = [];
  for (let index = 0; index < spaceIDs.length; index += SPACE_COUNT_BATCH) {
    const batch = spaceIDs.slice(index, index + SPACE_COUNT_BATCH);
    threadCounts.push(...await Promise.all(batch.map(unreadThreadCount)));
  }
  // Only the caller's unread summaries are needed, which keeps this read bounded too.
  const summaries = await client.from('member_conversation_summaries').select('conversation_id,unread_count', { count: 'exact' })
    .gt('unread_count', 0).limit(MAX_ROWS + 1);
  if (summaries.error || summaries.count == null || summaries.count !== summaries.data?.length || summaries.count > MAX_ROWS) {
    throw new Error('Widget counts unavailable.');
  }
  const owned = new Set(conversationIDs);
  const direct = (summaries.data ?? []).filter((row: { conversation_id: string; unread_count: number }) => (
    owned.has(row.conversation_id) && row.unread_count > 0
  )).length;
  // The in-app inbox counts one item per unread channel. Keep the widget on
  // that same unit when several unread threads live in one space.
  const unreadThreads = threadCounts.reduce((total, result) => total + exactCount(result), 0);
  await confirmScope();
  // A result spanning the chapter's midnight belongs to yesterday, never to a
  // new Today snapshot.
  if (zoneDay(new Date(), timeZone) !== day) throw new Error('Widget counts unavailable.');
  return widgetSnapshot(todayTaskIDs.size, direct + unreadThreads, readStartedAt, timeZone);
}
