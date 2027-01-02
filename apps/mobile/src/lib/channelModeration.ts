// Removing and reporting a post in a chapter channel, and who may post there
// (#15919, #15863, #16430).
// Uses the exact seven database RPCs as the website; get_chapter_post_rights
// decides what the phone menu offers, and no client adds a new right.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import { getSupabaseClient, type MobileSessionWriter } from '../services/supabase';
import { withReadDeadline } from './readDeadline';
import { joinChapterTopic } from './chapterTopic';
import {
  CASE_REMOVAL_REASONS,
  REMOVAL_REASON_LIMIT,
  REPORT_CATEGORIES,
  STAFF_REMOVAL,
  channelModerationRefusalKey,
  channelPostingErrorKey,
  channelPostingRefusalKey,
  isUnconfirmedChannelModerationError,
  validateOptionalReportNote,
  validateRemovalReason,
  type CaseRemovalReason,
  type ChannelPostRemovalInfo,
  type ChannelSpacePostingRule,
  type ChannelTitleRemovalInfo,
  type ReportCategory,
} from './channelModerationCopy';

export {
  CASE_REMOVAL_REASONS,
  REMOVAL_REASON_LIMIT,
  REPORT_CATEGORIES,
  STAFF_REMOVAL,
  channelModerationRefusalKey,
  channelPostingErrorKey,
  channelPostingRefusalKey,
  isUnconfirmedChannelModerationError,
  validateOptionalReportNote,
  validateRemovalReason,
};
export type {
  CaseRemovalReason,
  ChannelPostRemovalInfo,
  ChannelSpacePostingRule,
  ChannelTitleRemovalInfo,
  ReportCategory,
};

export const RIGHTS_PAGE = 200;

const CHANNEL_STAFF_ROLES = new Set(['steward', 'coordinator', 'advisor', 'admin', 'vp']);

/** Whether the reader holds any chapter/organization staff role that reviews channel reports. */
export function hasChannelModerationStaffRole(roles: readonly string[] | null | undefined): boolean {
  return Boolean(roles?.some((role) => CHANNEL_STAFF_ROLES.has(role)));
}

export type ChannelPostRights = {
  removeOwn: boolean;
  removeAsStaff: boolean;
  report: boolean;
  reportedByMe: boolean;
  caseThread: boolean;
  firstPost: boolean;
  removal: ChannelPostRemovalInfo | null;
};

export type RemoveChannelPostResult = {
  removed: boolean;
  postId: string;
  threadId: string;
  body: string;
  bodyEs: string | null;
  removedAt: string;
  title: string;
  titleRemovedAt: string | null;
};

export type RemoveChannelTitleResult = {
  removed: boolean;
  threadId: string;
  title: string;
  titleRemovedAt: string;
};

export type ReportChannelPostResult = {
  reported: boolean;
  already: boolean;
  staffReads?: boolean;
};

export type ReportedChannelPostReport = {
  category: ReportCategory;
  note: string | null;
  day: string;
};

export type ReportedChannelPostEntry = {
  postId: string;
  threadId: string;
  chapterId: string;
  chapterName: string;
  channelName: string;
  channelNameEs?: string | null;
  threadTitle: string;
  caseThread: boolean;
  authorName: string;
  authorRole?: string | null;
  body: string;
  bodyEs?: string | null;
  postedAt: string;
  reports: ReportedChannelPostReport[];
};

export type KeepReportedChannelPostResult = {
  kept: boolean;
  postId: string;
  reports: number;
};

type RpcClient = {
  rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown; status?: unknown }>;
};

function pagesOf(values: readonly (string | null | undefined)[]): string[][] {
  const ids = [...new Set(values.filter((value): value is string => typeof value === 'string' && value.length > 0))];
  const pages: string[][] = [];
  for (let index = 0; index < ids.length; index += RIGHTS_PAGE) {
    pages.push(ids.slice(index, index + RIGHTS_PAGE));
  }
  return pages;
}

export function isRemovedChannelPost(post: { removedAt?: string | null; removed_at?: string | null } | null | undefined): boolean {
  return Boolean(post?.removedAt || post?.removed_at);
}

async function runRpc<T>(client: RpcClient, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await withReadDeadline(Promise.resolve(client.rpc(name, args)));
  if (result.error) throw attachBusinessRpcProvenance(result.error, result.status);
  return result.data as T;
}

async function runWriteRpc<T>(writer: MobileSessionWriter, name: string, args: Record<string, unknown>): Promise<T> {
  const client: RpcClient = await writer.client();
  const result = await Promise.resolve(client.rpc(name, args));
  if (result.error) throw attachBusinessRpcProvenance(result.error, result.status);
  return result.data as T;
}

export async function fetchChannelPostRights(
  client: RpcClient,
  postIds: readonly string[],
): Promise<Record<string, ChannelPostRights>> {
  const pages = pagesOf(postIds);
  if (!pages.length) return {};
  const answers = await Promise.all(
    pages.map((page) => runRpc<Record<string, ChannelPostRights> | null>(client, 'get_chapter_post_rights', { p_post_ids: page })),
  );
  return Object.assign({}, ...answers.filter((entry): entry is Record<string, ChannelPostRights> => Boolean(entry && typeof entry === 'object')));
}

export async function fetchChannelSpacePostingRules(
  client: RpcClient,
  spaceIds: readonly string[],
): Promise<Record<string, ChannelSpacePostingRule>> {
  const pages = pagesOf(spaceIds);
  if (!pages.length) return {};
  const answers = await Promise.all(
    pages.map((page) => runRpc<Record<string, ChannelSpacePostingRule> | null>(client, 'get_chapter_space_posting_rules', { p_space_ids: page })),
  );
  return Object.assign({}, ...answers.filter((entry): entry is Record<string, ChannelSpacePostingRule> => Boolean(entry && typeof entry === 'object')));
}

export async function removeChannelPost(
  writer: MobileSessionWriter,
  input: { postId: string; code?: string | null; reason?: string | null; withTitle?: boolean },
): Promise<RemoveChannelPostResult> {
  return runWriteRpc<RemoveChannelPostResult>(writer, 'remove_chapter_post', {
    p_post_id: input.postId,
    p_reason_code: input.code ?? null,
    p_reason: input.reason ?? null,
    p_with_title: Boolean(input.withTitle),
  });
}

export async function removeChannelThreadTitle(
  writer: MobileSessionWriter,
  input: { threadId: string; code: string; reason?: string | null },
): Promise<RemoveChannelTitleResult> {
  return runWriteRpc<RemoveChannelTitleResult>(writer, 'remove_chapter_thread_title', {
    p_thread_id: input.threadId,
    p_reason_code: input.code,
    p_reason: input.reason ?? null,
  });
}

export async function reportChannelPost(
  writer: MobileSessionWriter,
  input: { postId: string; category: ReportCategory; note?: string | null },
): Promise<ReportChannelPostResult> {
  return runWriteRpc<ReportChannelPostResult>(writer, 'report_chapter_post', {
    p_post_id: input.postId,
    p_category: input.category,
    p_note: input.note ?? null,
  });
}

export async function listReportedChannelPosts(client: RpcClient): Promise<ReportedChannelPostEntry[]> {
  const rows = await runRpc<unknown>(client, 'list_chapter_post_reports', {});
  return Array.isArray(rows) ? rows as ReportedChannelPostEntry[] : [];
}

export async function keepReportedChannelPost(
  writer: MobileSessionWriter,
  postId: string,
): Promise<KeepReportedChannelPostResult> {
  return runWriteRpc<KeepReportedChannelPostResult>(writer, 'keep_reported_chapter_post', { p_post_id: postId });
}

const NO_RIGHTS: Readonly<Record<string, ChannelPostRights>> = Object.freeze({});
const NO_RULES: Readonly<Record<string, ChannelSpacePostingRule>> = Object.freeze({});

/**
 * What the signed-in reader may do with each channel post on screen, answered
 * by `get_chapter_post_rights`. A failed read offers nothing: no menu choice
 * promises a right the server has not confirmed.
 */
export function useChannelPostRights(
  postIds: readonly string[],
  scope: string,
  enabled: boolean,
): readonly [Readonly<Record<string, ChannelPostRights>>, () => void] {
  const question = [...new Set(postIds.filter(Boolean))].sort().join(',');
  const [answer, setAnswer] = useState<{ scope: string; value: Readonly<Record<string, ChannelPostRights>> } | null>(null);
  const [turn, setTurn] = useState(0);
  const asks = enabled && question.length > 0;

  useEffect(() => {
    if (!asks) return undefined;
    const client: RpcClient | null = getSupabaseClient();
    if (!client) return undefined;
    let live = true;
    void fetchChannelPostRights(client, question.split(','))
      .then((value) => { if (live) setAnswer({ scope, value }); })
      // A failed read offers nothing, including over an earlier answer for the
      // same posts: the reader may have lost the right since.
      .catch(() => { if (live) setAnswer({ scope, value: NO_RIGHTS }); });
    return () => { live = false; };
  }, [asks, question, scope, turn]);

  const askAgain = useCallback(() => setTurn((value) => value + 1), []);
  return [asks && answer?.scope === scope ? answer.value : NO_RIGHTS, askAgain] as const;
}

/**
 * The posting rule and removed-title reasons of one or more chapter spaces,
 * answered by `get_chapter_space_posting_rules`.
 */
export function useChannelPostingRules(
  spaceIds: readonly (string | null | undefined)[],
  scope: string,
  enabled: boolean,
): readonly [Readonly<Record<string, ChannelSpacePostingRule>>, () => void, 'pending' | 'failed' | 'ready', boolean] {
  const question = [...new Set(spaceIds.filter((id): id is string => Boolean(id)))].sort().join(',');
  const [turn, setTurn] = useState(0);
  // A return to the same scope after losing access also needs a new answer.
  const query = useMemo(() => enabled && question ? { scope, question } : null, [enabled, scope, question]);
  const [answer, setAnswer] = useState<{
    query: NonNullable<typeof query>;
    turn: number;
    value: Readonly<Record<string, ChannelSpacePostingRule>>;
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!query) return undefined;
    const client: RpcClient | null = getSupabaseClient();
    let live = true;
    const failed = () => {
      if (live) setAnswer((old) => ({ query, turn, failed: true, value: old?.query === query ? old.value : NO_RULES }));
    };
    if (!client) { failed(); return undefined; }
    void fetchChannelSpacePostingRules(client, query.question.split(','))
      .then((value) => { if (live) setAnswer({ query, turn, value, failed: false }); })
      .catch(failed);
    return () => { live = false; };
  }, [query, turn]);

  const askAgain = useCallback(() => setTurn((value) => value + 1), []);
  // Keep a known refusal visible while rechecking. Only 'ready' can grant a right.
  if (!query || answer?.query !== query) return [NO_RULES, askAgain, 'pending', false];
  // The last value: the newest finished read failed, also while the next one runs.
  return [answer.value, askAgain, answer.turn !== turn ? 'pending' : answer.failed ? 'failed' : 'ready', answer.failed];
}

/**
 * Calls `onRemoved` when a post or title of `threadId` is removed elsewhere
 * while the channel screen is open, via the chapter's private broadcast topic.
 */
export function useChannelRemovals(
  chapterId: string | null | undefined,
  threadId: string | null | undefined,
  enabled: boolean,
  onRemoved: () => void,
): void {
  const callback = useRef(onRemoved);
  callback.current = onRemoved;
  const shownThread = useRef(threadId);
  shownThread.current = threadId;

  useEffect(() => {
    if (!enabled || !chapterId || !threadId) return undefined;
    const client = getSupabaseClient();
    if (!client || typeof client.channel !== 'function') return undefined;
    const leave = joinChapterTopic(client, chapterId, {
      channel_post_removed: (payload) => {
        const removedThreadId = payload && typeof payload.threadId === 'string' ? payload.threadId : null;
        if (removedThreadId && removedThreadId === shownThread.current) {
          callback.current();
        }
      },
    });
    return () => { void leave(); };
  }, [enabled, chapterId, threadId]);
}
