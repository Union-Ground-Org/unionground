// Types for replyThreadsApi.js, read by the phone app's TypeScript (#13574).
// The shapes are what the four 20261211111500 reply-thread RPCs return.
export type ReplyThreadMessage = { id: string; body: string; body_es?: string | null; author_name?: string; created_at: string; removed_at?: string | null };
export type ReplyThreadsCursor = { lastActivityAt: string; rootId: string };
export function loadReplyThreads<T = unknown>(client: unknown, cursor?: ReplyThreadsCursor | null): Promise<T>;
export function countUnreadReplyThreads(client: unknown): Promise<number>;
export function loadReplyThreadPage<T = unknown>(client: unknown, rootId: string, channelId: string, cursor?: Pick<ReplyThreadMessage, 'id' | 'created_at'> | null): Promise<T>;
export function markReplyThreadRead(client: unknown, rootId: string, reply: ReplyThreadMessage): Promise<void>;
