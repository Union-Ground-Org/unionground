// Scratch candidate for #13574. The G6 RPC adapter is a prerequisite, not a
// second server implementation. Its existing authorization remains authoritative.
import { countUnreadReplyThreads, loadReplyThreads, loadReplyThreadPage, markReplyThreadRead } from '../../../../src/features/messaging/replyThreadsApi.js';
import type { MobileSessionWriter } from '../services/supabase';
import { instantMicros } from './replyThreadPractice';

// Above every real thread id, so a list read from an instant starts with every
// thread whose newest reply is at that instant.
const LAST_ROOT_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
// How many times the demo reader looks for a thread that new replies keep moving.
const FIND_ROW_ATTEMPTS = 3;

/** `hidden` (#15989): the reader blocked the author; a list gets no words and no name for it. */
export type ThreadMessage = { id: string; body: string; body_es?: string | null; author_name?: string; created_at: string; hidden?: boolean };
export type ThreadCursor = { lastActivityAt: string; rootId: string };
export type ReplyThread = {
  rootId: string; channelId: string; threadId: string; channelName: string; channelNameEs?: string | null;
  root: ThreadMessage; newestReply: ThreadMessage; people: string[];
  replyCount: number; unreadReplies: number; lastActivityAt: string;
};
export type ReplyThreadPage = { items: ReplyThread[]; unreadCount: number; hasMore: boolean; nextCursor: ThreadCursor | null };
export type ReplyReaderMessage = ThreadMessage & { author_name: string; parent_id: string | null; redacted_at?: string | null; edited_at?: string | null };
export type ReplyReaderPage = { parent: ReplyReaderMessage; replies: ReplyReaderMessage[]; count: number; hasMore: boolean };
export const THREADS_COPY = {
  en: { title: 'Threads', loading: 'Loading threads…', empty: 'No reply threads yet.', failed: 'Threads could not be loaded. Try again.',
    denied: 'This thread is no longer available to you.', retry: 'Try again', refresh: 'Refresh', older: 'Older threads', newest: 'Newest threads',
    mark: 'Mark as read', reply: 'Reply', open: 'Open thread', markFailed: 'The thread was not marked as read. Try again.',
    practice: 'Demo practice: marking a thread read stays in this visit, and nothing is saved.', markedRefresh: 'Thread marked as read. Refresh to check its unread count.', marked: 'Thread marked as read.', count: (n: number) => n === 1 ? '1 thread with unread replies' : `${n} threads with unread replies`, replies: (n: number) => n === 1 ? '1 reply' : `${n} replies`,
    unknownTime: 'Time unavailable', signIn: 'Sign in to read your threads.' },
  es: { title: 'Hilos', loading: 'Cargando hilos…', empty: 'Aún no hay hilos de respuestas.', failed: 'No se pudieron cargar los hilos. Inténtalo de nuevo.',
    denied: 'Ya no tienes acceso a este hilo.', retry: 'Reintentar', refresh: 'Actualizar', older: 'Hilos anteriores', newest: 'Hilos más recientes',
    mark: 'Marcar como leído', reply: 'Responder', open: 'Abrir hilo', markFailed: 'No se marcó el hilo como leído. Inténtalo de nuevo.',
    practice: 'Práctica de demostración: marcar un hilo como leído se queda en esta visita, y no se guarda nada.', markedRefresh: 'Hilo marcado como leído. Actualiza para consultar su recuento sin leer.', marked: 'Hilo marcado como leído.', count: (n: number) => n === 1 ? '1 hilo con respuestas sin leer' : `${n} hilos con respuestas sin leer`, replies: (n: number) => n === 1 ? '1 respuesta' : `${n} respuestas`,
    unknownTime: 'Hora no disponible', signIn: 'Inicia sesión para leer tus hilos.' },
};

export const threadBody = (message: ThreadMessage, language: 'en' | 'es') => language === 'es' && message.body_es?.trim() ? message.body_es : message.body;
export type ThreadLanding = { pathname: '/channel/[id]'; params: { id: string; post: string; thread: '1'; reply?: '1' } };
export function threadLanding(row: ReplyThread, readyToReply: boolean): ThreadLanding {
  return { pathname: '/channel/[id]', params: { id: row.threadId, post: row.rootId, thread: '1', ...(readyToReply ? { reply: '1' } : {}) } };
}
export function threadScope(app: { mode: string; session?: { user?: { id?: string } } | null; organizationID?: string | null;
  dashboard?: { member?: { chapterID?: string | null } } | null; chosenStaffRole?: string | null; authorizedRoles?: readonly string[]; sessionRestricted?: boolean; sessionRestrictionPending?: boolean; sharedDemoVisit?: { key: string } | null }) {
  return JSON.stringify([app.mode, app.session?.user?.id, app.organizationID, app.dashboard?.member?.chapterID,
    app.chosenStaffRole, app.authorizedRoles, app.sessionRestricted, app.sessionRestrictionPending, app.sharedDemoVisit?.key]);
}
export function threadAccessRefused(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && ['42501', 'PGRST301'].includes(String(error.code)));
}

export function nativeThreadsApi(writer: MobileSessionWriter, current: () => boolean) {
  const client = async () => {
    const bound = await writer.client();
    if (!current() || await writer.check() !== 'current' || !current()) throw new Error('Thread scope changed');
    return bound;
  };
  const confirmed = async <T>(read: Promise<T>): Promise<T> => {
    const result = await read;
    if (!current() || await writer.check() !== 'current' || !current()) throw new Error('Thread scope changed');
    return result;
  };
  return {
    count: async (): Promise<number> => confirmed(countUnreadReplyThreads(await client())),
    list: async (cursor: ThreadCursor | null): Promise<ReplyThreadPage> => confirmed(loadReplyThreads<ReplyThreadPage>(await client(), cursor)),
    // Resolve the root again, through its channel, before handing it to a native
    // route. A stale card is never enough authority to open a reply field.
    open: async (row: ReplyThread) => confirmed(loadReplyThreadPage(await client(), row.rootId, row.channelId)),
    page: async (root: string, channel: string, cursor: ThreadMessage | null): Promise<ReplyReaderPage> => {
      const page = await confirmed(loadReplyThreadPage<ReplyReaderPage>(await client(), root, channel, cursor));
      if (!Number.isSafeInteger(page.count) || page.count < 0) throw new Error('Thread count unavailable');
      return page;
    },
    // Shared demo practice (replyThreadPractice.ts): is any reply newer than a
    // visit's mark? A read only; nothing is written.
    // A refused thread (access ended) is no longer in the server's count, so its
    // mark must not lower it: report it as no longer held.
    newerThan: async (mark: { rootId: string; channelId: string; at: string; id: string }): Promise<boolean> => {
      let page: ReplyReaderPage;
      try {
        page = await confirmed(loadReplyThreadPage<ReplyReaderPage>(await client(), mark.rootId, mark.channelId, { id: mark.id, created_at: mark.at }));
      } catch (error) {
        if (threadAccessRefused(error)) return true;
        throw error;
      }
      if (!Array.isArray(page.replies)) throw new Error('Thread unavailable');
      return page.replies.length > 0;
    },
    // Shared demo practice: the thread's row as the list shows it now, or null.
    // Ledger 1782: found at its own place in the list, never by reading pages
    // from the top (a thread past the first pages was reported missing). The
    // list orders threads by their newest reply, the same replies this reader
    // pages through, so read on from the reply shown to the newest one, then
    // read the list from that instant down, through every thread that shares
    // it. Only the server's own row for this root and channel counts.
    findRow: async (rootId: string, channelId: string, shown: Pick<ThreadMessage, 'id' | 'created_at'>): Promise<ReplyThread | null> => {
      const readOn = async (from: Pick<ThreadMessage, 'id' | 'created_at'>) => {
        let newest = from;
        for (;;) {
          const page = await confirmed(loadReplyThreadPage<ReplyReaderPage>(await client(), rootId, channelId, newest));
          if (!Array.isArray(page.replies)) throw new Error('Thread unavailable');
          const last = page.replies.at(-1);
          if (last) {
            if (last.id === newest.id) throw new Error('Thread unavailable');
            newest = last;
          }
          if (!page.hasMore) return newest;
        }
      };
      // A reply that lands after the newest one was read lifts the
      // thread above the instant the list is read from. Read on to the newest
      // reply again and look again, a bounded number of times; a thread whose
      // newest reply did not move is not in this person's list.
      let newest = await readOn(shown);
      for (let attempt = 1; ; attempt += 1) {
        const at = instantMicros(newest.created_at);
        if (at === null) throw new Error('Thread unavailable');
        let cursor: ThreadCursor = { lastActivityAt: newest.created_at, rootId: LAST_ROOT_ID };
        for (;;) {
          const page: ReplyThreadPage = await confirmed(loadReplyThreads<ReplyThreadPage>(await client(), cursor));
          const row = page.items.find((item) => item.rootId === rootId && item.channelId === channelId);
          if (row) return row;
          const last = page.items.at(-1);
          if (!page.hasMore || !page.nextCursor || !last || instantMicros(last.lastActivityAt) !== at) break;
          cursor = page.nextCursor;
        }
        if (attempt >= FIND_ROW_ATTEMPTS) return null;
        const moved = await readOn(newest);
        if (moved.id === newest.id) return null;
        newest = moved;
      }
    },
    mark: async (row: Pick<ReplyThread, 'rootId' | 'newestReply'>): Promise<'current' | 'changed' | 'unavailable'> => {
      await markReplyThreadRead(await client(), row.rootId, row.newestReply);
      if (!current()) return 'changed';
      try { const proof = await writer.check(); return current() ? proof : 'changed'; }
      catch { return current() ? 'unavailable' : 'changed'; }
    },
  };
}
