import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { StatusTone } from '../theme/statusRamp';
import { nativeTaskRoute } from './connectedWorkflowRoutes';
import { myWorkDueLabel } from './myWorkList';
import type { NativeUiText } from './nativeUiCopy';
import { withReadDeadline } from './readDeadline';
import { taskStatusTone } from './taskStatusTone';

// REQ-UNIONGROUND-NATIVE-CONVERSATION-NAMED-ITEM-SHARING-20261211 (#14123), the
// phone half of #13649 (reminders are left out). A
// task or a saved form is named in a private, steward
// or peer conversation through one server reference (migration
// 20261211034500): Share in a conversation on the item, or + in the message
// field. The reference grants no access: every read below goes back through
// the item's own permissions, so a reader sees a card only while they may open
// the item, and a reader who loses access loses the card, not the message.
// The same read returns a task made from a message (#13643), archived ones
// included, so a closed task keeps its card and says Closed.

export type NamedItemKind = 'task' | 'form';
export type NamedItemSource = 'private' | 'peer';
/** The hat the person wears now: only a worn Steward hat shares as the steward. */
export type ConversationHat = 'member' | 'steward';

export type NamedItem = {
  kind: NamedItemKind;
  id: string;
  title: string;
  status: string;
  dueOn: string | null;
  /** Set once the task is archived or the form withdrawn: the card says Closed. */
  closedAt: string | null;
};

export type ShareDestination = {
  kind: NamedItemSource;
  id: string;
  title: string;
  /** Whose private conversation it is to this person: their own, or a member's on the steward desk. */
  surface: 'member' | 'steward';
};

export type NamedItemPage = { items: NamedItem[]; nextCursor: string | null };
export type DestinationPage = { items: ShareDestination[]; nextCursor: string | null };
/** The cards after each loaded message, by message id. */
export type NamedItemCards = ReadonlyMap<string, readonly NamedItem[]>;
export const NO_NAMED_ITEM_CARDS: NamedItemCards = new Map();
const NONE_ASKED: ReadonlySet<string> = new Set();

/** The ids the server takes in one card read. */
const CARD_BATCH = 100;
/** Destination pages read for one Show more when the hat filter empties them. */
const DESTINATION_PAGE_READS = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RpcClient = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
/** The session the screen captured; every call goes out under it (an account switch cannot reuse it). */
export type ConversationItemsWriter = { client: () => Promise<RpcClient> };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

export function namedItemFrom(value: unknown): NamedItem | null {
  const row = record(value);
  const kind = row?.kind;
  const id = text(row?.id);
  const title = text(row?.title);
  if (!row || (kind !== 'task' && kind !== 'form') || !id || !title) return null;
  return { kind, id, title, status: text(row.status) ?? '', dueOn: text(row.dueOn), closedAt: text(row.closedAt) };
}

function destinationFrom(value: unknown): ShareDestination | null {
  const row = record(value);
  const kind = row?.kind;
  const id = text(row?.id);
  if (!row || (kind !== 'private' && kind !== 'peer') || !id) return null;
  return { kind, id, title: text(row.title) ?? '', surface: row.surface === 'steward' ? 'steward' : 'member' };
}

/**
 * What a refused send refused (the server's "not allowed" code, as opposed to
 * a failed call): the item ("item unavailable": the sender may no longer open
 * it) or the conversation ("conversation unavailable": they may no longer
 * write there). Anything else is not a named refusal and reads as unconfirmed.
 */
export function namedItemRefusal(error: unknown): 'item' | 'conversation' | null {
  const failure = record(error);
  if (failure?.code !== '42501') return null;
  const words = typeof failure.message === 'string' ? failure.message : '';
  return words.includes('conversation') ? 'conversation' : words.includes('item') ? 'item' : null;
}

// A server without the selected-hat argument (before migration
// 20261211230000) answers that the function is not found; nothing ran, so the
// same call goes again without it. The destinations are filtered by the worn
// hat on this side either way.
const missingSignature = (error: unknown) => record(error)?.code === 'PGRST202';

/** The destinations a person may share into while wearing this hat (the held #13649 follow-up's rule). */
export function destinationsForHat(rows: readonly ShareDestination[], hat: ConversationHat): ShareDestination[] {
  return rows.filter((row) => row.kind === 'peer' || row.surface === 'member' || (hat === 'steward' && row.surface === 'steward'));
}

export type NamedItemSend = {
  kind: NamedItemSource;
  conversationID: string;
  body: string;
  item: Pick<NamedItem, 'kind' | 'id'> | null;
  operationID: string;
};

export type ConversationItemsApi = ReturnType<typeof conversationItemsApi>;

/**
 * A fresh operation key for one send. expo-crypto loads with a plain require
 * at first use (as ScheduleMeetingCard loads it), so a screen that offers
 * named items loads no native module until a key is needed.
 */
export function newOperationID(): string {
  return (require('expo-crypto') as typeof import('expo-crypto')).randomUUID();
}

export function conversationItemsApi(writer: ConversationItemsWriter, hat: ConversationHat) {
  const call = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const { data, error } = await (await writer.client()).rpc(name, args);
    if (error) throw error;
    if (data === null || data === undefined) throw new Error('Conversation item response unavailable');
    return data;
  };
  const withHat = async (name: string, args: Record<string, unknown>) => {
    try {
      return await call(name, { ...args, p_selected_hat: hat });
    } catch (error) {
      if (!missingSignature(error)) throw error;
      return call(name, args);
    }
  };
  const items = (rows: unknown) => (Array.isArray(rows) ? rows : []).flatMap((row) => namedItemFrom(row) ?? []);
  return {
    hat,
    /** One item, read again under its own permissions; null when this person may not open it. */
    item: async (kind: NamedItemKind, id: string, language: string): Promise<NamedItem | null> =>
      namedItemFrom(await withReadDeadline(call('get_conversation_named_item', { p_kind: kind, p_id: id, p_locale: language }))),
    /** The picker's page: tasks and forms this person may open, matching the search. */
    items: async ({ query, kind, cursor, language }: { query: string; kind: NamedItemKind | null; cursor: string | null; language: string }): Promise<NamedItemPage> => {
      const page = record(await withReadDeadline(call('list_conversation_named_items', { p_query: query, p_kind: kind, p_after: cursor, p_locale: language })));
      return { items: items(page?.items), nextCursor: text(page?.nextCursor) };
    },
    /**
     * The conversations this person may write in, under the worn hat. The
     * server pages before the hat filter, so a page the filter empties reads
     * on (tooling ledger 1712 (b)), up to a bound, instead of showing an
     * empty list beside Show more.
     */
    conversations: async (cursor: string | null): Promise<DestinationPage> => {
      let after = cursor;
      for (let pages = 0; ; pages += 1) {
        const page = record(await withReadDeadline(withHat('list_item_share_conversations', { p_after: after })));
        const rows = (Array.isArray(page?.items) ? page.items : []).flatMap((row) => destinationFrom(row) ?? []);
        const items = destinationsForHat(rows, hat);
        after = text(page?.nextCursor);
        if (items.length > 0 || after === null || pages + 1 >= DESTINATION_PAGE_READS) return { items, nextCursor: after };
      }
    },
    /** One message with the item named, kept to one write by its operation key. */
    send: async ({ kind, conversationID, body, item, operationID }: NamedItemSend): Promise<{ messageID: string; message: Record<string, unknown> }> => {
      const result = record(await withHat('send_conversation_named_item', {
        p_source_kind: kind, p_conversation_id: conversationID, p_body: body,
        p_item_kind: item?.kind ?? null, p_item_id: item?.id ?? null, p_operation_id: operationID,
      }));
      const message = record(result?.message);
      const messageID = text(message?.id);
      if (!message || !messageID) throw new Error('Message not confirmed');
      return { messageID, message };
    },
    /** The cards for these loaded messages, every page. */
    cards: async (kind: NamedItemSource, messageIDs: readonly string[], language: string): Promise<NamedItemCards> => {
      const ids = [...new Set(messageIDs.filter((id) => UUID.test(id)))];
      const byMessage = new Map<string, NamedItem[]>();
      for (let index = 0; index < ids.length; index += CARD_BATCH) {
        const batch = ids.slice(index, index + CARD_BATCH);
        let after: string | null = null;
        do {
          const page = record(await withReadDeadline(call('read_conversation_named_items', { p_source_kind: kind, p_message_ids: batch, p_locale: language, p_after: after })));
          for (const row of Array.isArray(page?.cards) ? page.cards : []) {
            const card = record(row);
            const messageID = text(card?.messageId);
            const item = namedItemFrom(card?.item);
            if (!messageID || !item) continue;
            const list = byMessage.get(messageID) ?? [];
            if (!list.some((known) => known.kind === item.kind && known.id === item.id)) list.push(item);
            byMessage.set(messageID, list);
          }
          after = text(page?.nextCursor);
        } while (after);
      }
      return byMessage;
    },
  };
}

/**
 * What a card's pill says (#13649):
 * Closed once the item is archived, Done once a task
 * is done or a form approved, Past due once a task's due date is before the
 * reader's own day (2.5, tooling ledger 1492), otherwise the due date, and no
 * pill for an item with no date.
 */
export type NamedItemState = 'closed' | 'done' | 'pastDue' | 'due' | 'noDate';

// `today` is the reader's own calendar day in their group's time zone.
export function namedItemState(item: Pick<NamedItem, 'kind' | 'status' | 'dueOn' | 'closedAt'>, today: string): NamedItemState {
  if (item.closedAt) return 'closed';
  if (item.kind === 'task' ? item.status === 'done' : item.status === 'approved') return 'done';
  if (!item.dueOn) return 'noDate';
  return item.dueOn < today ? 'pastDue' : 'due';
}

export type NamedItemOpen = { kind: 'task'; route: string } | { kind: 'form'; formID: string };

export type NamedItemCardModel = {
  key: string;
  kind: NamedItemKind;
  title: string;
  /** "Due Fri" for an item with a due date still to come; null otherwise. */
  dueLabel: string | null;
  /** Closed, Done or Past due in its status tone; null otherwise. */
  state: { label: string; tone: StatusTone } | null;
  /** The one open action, or null when there is nowhere this reader may open it (a closed item). */
  open: NamedItemOpen | null;
};

/**
 * The cards after one message, as the conversation screens draw them. A task
 * card needs a worn role that opens tasks (W13); the server has already left
 * out every item the reader may not open. A Closed card has no open action:
 * the phones have no authorized place to open an archived task or a withdrawn
 * form. Tones follow the chapter task screen (taskStatusTone, record #12808):
 * Done ok, Past due danger (2.8: red means late), Closed neutral.
 */
export function namedItemCardModels(items: readonly NamedItem[] | undefined, options: {
  mayOpenTasks: boolean; today: string; weekEnd: string; locale: string; t: NativeUiText;
}): NamedItemCardModel[] {
  const { mayOpenTasks, today, weekEnd, locale, t } = options;
  return (items ?? []).flatMap((item): NamedItemCardModel[] => {
    if (item.kind === 'task' && !mayOpenTasks) return [];
    const state = namedItemState(item, today);
    const route = item.kind === 'task' ? nativeTaskRoute(item.id) : null;
    if (item.kind === 'task' && !route) return [];
    return [{
      key: `${item.kind}:${item.id}`,
      kind: item.kind,
      title: item.title,
      dueLabel: state === 'due' && item.dueOn
        ? t('Due {when}', { when: myWorkDueLabel(item.dueOn, today, weekEnd, locale, { today: t('Today'), tomorrow: t('Tomorrow') }) })
        : null,
      // Spanish agrees with the kind: una tarea cerrada, un formulario cerrado (ledger 1712 (g)).
      state: state === 'closed' ? { label: item.kind === 'form' ? t('Closed form state') : t('Closed item state'), tone: 'neutral' }
        : state === 'done' ? { label: t('Done'), tone: taskStatusTone({ status: 'done' }) }
          : state === 'pastDue' ? { label: t('Past due'), tone: 'danger' }
            : null,
      open: state === 'closed' ? null
        : item.kind === 'task' && route ? { kind: 'task', route }
          : { kind: 'form', formID: item.id },
    }];
  });
}

type ItemName = Pick<NamedItem, 'kind' | 'id'>;
export const sameNamedItem = (a: ItemName | null, b: ItemName | null): boolean => (a?.id ?? null) === (b?.id ?? null) && (a?.kind ?? null) === (b?.kind ?? null);

/**
 * Whether more than `unseen` of `rows`, which carry a message's words, are the
 * message that was sent with `item` (null: with none). The words alone do not
 * say it: the same words can have gone once plain and once with a form
 * (#16797). `rivals` are the items the same words went with besides, as far as
 * this phone knows. null while the cards of one of them are still being read. A
 * card that could not be read proves nothing, so then the words decide only
 * when there is no rival. `linksTasks`: a card can also be a task that was made
 * from the message later, as in a private conversation.
 */
export function sentWithItem(rows: readonly { id: string }[], item: ItemName | null, named: Pick<ConversationNamedItems, 'cards' | 'known'>,
  { rivals, linksTasks, unseen = 0 }: { rivals: readonly ItemName[]; linksTasks: boolean; unseen?: number }): boolean | null {
  const same = rows.filter((row) => {
    const cards = named.cards.get(row.id) ?? [];
    if (item) return cards.some((card) => sameNamedItem(card, item));
    const known = named.known(row.id);
    if (known !== true) return known === false && rivals.length === 0;
    return cards.every((card) => linksTasks && card.kind === 'task' && !rivals.some((rival) => sameNamedItem(card, rival)));
  });
  if (same.length > unseen) return true;
  return rows.some((row) => named.known(row.id) === null) ? null : false;
}

export type ConversationNamedItems = {
  cards: NamedItemCards;
  failed: boolean;
  reload: () => void;
  /** Whether the last good read asked about this message; null while a read that will is on its way, false when it failed. */
  known: (messageID: string) => boolean | null;
};

/**
 * The cards of a conversation's loaded messages, read on open, every 30
 * seconds, on a return to the app, when the screen is focused again (back from
 * the task) and when the caller asks (the linked-task sheet closed, a task was
 * made or saved in it, a message with an item was sent). A read that fails
 * shows no cards and says so with Retry; a read asked for after the person or
 * the conversation changed, or after the screen left, is dropped (#13692), and
 * a late answer never reaches another scope.
 */
export function useConversationNamedItems(options: {
  api: Pick<ConversationItemsApi, 'cards'> | null;
  scopeKey: string;
  kind: NamedItemSource;
  messageIDs: readonly string[];
  language: string;
  enabled: boolean;
  focused?: boolean;
  /** Its own 30-second read; null when the screen asks after each of its own refreshes instead (the peer screen). */
  pollMs?: number | null;
}): ConversationNamedItems {
  const { api, scopeKey, kind, messageIDs, language, enabled, focused = true, pollMs = 30000 } = options;
  const [snapshot, setSnapshot] = useState<{ scope: string; cards: NamedItemCards; asked: ReadonlySet<string>; failed: boolean }>({ scope: scopeKey, cards: NO_NAMED_ITEM_CARDS, asked: NONE_ASKED, failed: false });
  const [revision, setRevision] = useState(0);
  const apiNow = useRef(api);
  apiNow.current = api;
  const scopeNow = useRef<string | null>(scopeKey);
  useEffect(() => {
    scopeNow.current = scopeKey;
    return () => { scopeNow.current = null; };
  }, [scopeKey]);
  const reload = useCallback(() => { if (scopeNow.current === scopeKey) setRevision((value) => value + 1); }, [scopeKey]);
  const key = JSON.stringify(messageIDs);
  const live = enabled && api !== null;
  useEffect(() => {
    let active = true;
    let version = 0;
    if (!live || !focused) return undefined;
    const load = async () => {
      const current = ++version;
      const reader = apiNow.current;
      if (!reader) return;
      try {
        const ids = JSON.parse(key) as string[];
        const cards = await reader.cards(kind, ids, language);
        if (active && current === version) setSnapshot({ scope: scopeKey, cards, asked: new Set(ids), failed: false });
      } catch {
        if (active && current === version) setSnapshot({ scope: scopeKey, cards: NO_NAMED_ITEM_CARDS, asked: NONE_ASKED, failed: true });
      }
    };
    void load();
    const timer = pollMs === null ? null : setInterval(() => { if (AppState.currentState === 'active') void load(); }, pollMs);
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void load(); });
    return () => { active = false; if (timer !== null) clearInterval(timer); subscription.remove(); };
  }, [scopeKey, kind, key, language, live, focused, revision, pollMs]);
  // The cards belong to the scope they were read for; another person, another
  // conversation or a disabled read shows none.
  const shown = live && snapshot.scope === scopeKey;
  const failed = shown && snapshot.failed;
  const known = (messageID: string) => (shown && snapshot.asked.has(messageID) ? true : live && !failed ? null : false);
  return { cards: shown ? snapshot.cards : NO_NAMED_ITEM_CARDS, failed, reload, known };
}
