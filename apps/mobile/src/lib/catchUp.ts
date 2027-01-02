// Catch up in Messages (record #13572, part 1):
// the unread conversations one card at a time,
// newest first, each with Keep unread and Mark as read. Keep unread writes
// nothing and moves on; Mark as read writes, and only a write that succeeds
// moves on, so a failed one leaves the card, the count and the badge as they
// were and the screen says why. The screen ends on "All caught up".
//
// The Unread filter's steward conversations, private chats and channels.
// Each participant marks a private chat independently (#13650).
import type { DemoChannel } from '../data/demoChannels';
import { newestShownPost } from './channelContent';
import { compareCodeUnits } from './compareText';
import type { MessageInboxItem } from './messageInbox';
import type { MessagesTileCount } from './messagesHomeTiles';

export type CatchUpKind = MessageInboxItem['kind'];

function newestPostTime(channel: DemoChannel): number {
  const at = newestShownPost(channel)?.createdAt;
  const time = at ? Date.parse(at) : Number.NaN;
  return Number.isFinite(time) ? time : 0;
}

/**
 * One channel card per space (#13728). The read cursor belongs to the
 * space (mark_chapter_space_read), so marking one thread read marks every
 * thread in it; a card per thread would let one card's Mark as read undo
 * another's Keep unread. The card takes the space's name, the newest thread's
 * latest post, and the unread posts of every thread in the space. Its id is
 * the space's (`space:<id>`), so the card keeps its place when a newer post
 * lands in another thread of the space (#13728); the thread the store
 * writes through is kept apart (catchUpWriteTargets). Channels with no space
 * (the demo store) stay one card each.
 */
export function channelsBySpace(channels: readonly DemoChannel[], language: 'en' | 'es' = 'en'): DemoChannel[] {
  const groups = new Map<string, DemoChannel[]>();
  for (const channel of channels) {
    const space = channel.spaceID ?? `channel:${channel.id}`;
    groups.set(space, [...(groups.get(space) ?? []), channel]);
  }
  return [...groups.values()].map((group) => {
    const [first] = group;
    if (!first) throw new Error('empty channel group');
    if (group.length === 1 && !first.spaceName) return first;
    const unreadFirst = [...group].sort((left, right) => Number(right.unread > 0) - Number(left.unread > 0) || newestPostTime(right) - newestPostTime(left));
    const lead = unreadFirst[0] ?? first;
    const name = (language === 'es' ? lead.spaceNameEs ?? lead.spaceName : lead.spaceName) ?? lead.name;
    return {
      ...lead,
      id: spaceCardID(lead.spaceID ?? lead.id),
      name: bareSpaceName(name),
      nameEs: null,
      unread: group.reduce((sum, channel) => sum + Math.max(0, channel.unread), 0),
      ...(group.some((channel) => channel.unreadCapped) ? { unreadCapped: true } : {}),
    };
  });
}

/** A space may be stored as "#safety"; a screen that writes the # itself takes the name without it. */
export function bareSpaceName(name: string): string {
  return name.replace(/^#\s*/u, '');
}

function spaceCardID(space: string): string {
  return `space:${space}`;
}

/**
 * The thread the store's markRead writes through for each channel card: the
 * space's newest unread thread, which changes as posts arrive, while the
 * card's id stays the space's.
 */
export function catchUpWriteTargets(channels: readonly DemoChannel[]): ReadonlyMap<string, string> {
  const targets = new Map<string, string>();
  const bySpace = new Map<string, DemoChannel[]>();
  for (const channel of channels) {
    if (!channel.spaceID) continue;
    bySpace.set(channel.spaceID, [...(bySpace.get(channel.spaceID) ?? []), channel]);
  }
  for (const [space, group] of bySpace) {
    const lead = [...group].sort((left, right) => Number(right.unread > 0) - Number(left.unread > 0) || newestPostTime(right) - newestPostTime(left))[0];
    if (lead) targets.set(spaceCardID(space), lead.id);
  }
  return targets;
}

/** The conversation kinds Catch up shows today. */
export const CATCH_UP_KINDS: readonly CatchUpKind[] = ['direct', 'channel'];

/** The cards to catch up on: unread, of a shown kind, newest first. */
export function catchUpQueue(items: readonly MessageInboxItem[], kinds: readonly CatchUpKind[] = CATCH_UP_KINDS): MessageInboxItem[] {
  return items
    .filter((item) => item.unread > 0 && kinds.includes(item.kind))
    .sort((left, right) => right.timestamp - left.timestamp || compareCodeUnits(left.key, right.key));
}

/**
 * The inputs the Catch up tile's count is read from. Exported for the tests.
 * The count is the number of cards Catch up would open with: unread steward
 * conversations, private chats and unread channels (record #13572, src/lib/catchUp.ts).
 */
export type CatchUpTileInputs = {
  conversationsReady: boolean;
  conversationsFailed: boolean;
  channelStatus: 'idle' | 'loading' | 'ready' | 'error';
  /** Whether the channels' older unread posts are counted yet (#13728). */
  hydration?: 'pending' | 'complete' | 'failed';
  cards: number;
};

/** A dash, never a zero, when either half could not be read (standards 3.3). */
export function catchUpTileCount({ conversationsReady, conversationsFailed, channelStatus, hydration = 'complete', cards }: CatchUpTileInputs): MessagesTileCount {
  if (conversationsFailed || channelStatus === 'error' || hydration === 'failed') return 'failed';
  if (!conversationsReady || channelStatus === 'idle' || channelStatus === 'loading' || hydration === 'pending') return 'loading';
  return cards;
}

export type CatchUpState = {
  readonly queue: readonly MessageInboxItem[];
  /** Cards already decided; the next card is queue[position]. */
  readonly position: number;
  /** The key of the card whose Mark as read is on its way, or null. */
  readonly pending: string | null;
  /** The key of the card whose last Mark as read failed, or null. */
  readonly failed: string | null;
  readonly kept: number;
  readonly read: number;
  /**
   * A Mark as read failed and then its conversation left the stack (a space
   * the server refused is evicted): the failure is still said, without the
   * card's content, until the next choice (#13728).
   */
  readonly lostFailure?: boolean;
};

export function startCatchUp(items: readonly MessageInboxItem[], kinds: readonly CatchUpKind[] = CATCH_UP_KINDS): CatchUpState {
  return { queue: catchUpQueue(items, kinds), position: 0, pending: null, failed: null, kept: 0, read: 0 };
}

/**
 * How reconciling treats channel cards:
 * - 'reconcile': a complete reading; every card follows it.
 * - 'counts-uncertain': the channels were read, but their older unread posts
 *   are being recounted or could not be counted (#13728 third final). The
 *   reading still decides which spaces the person may read and what they
 *   show: a card whose space is gone leaves the stack. Only its unread count
 *   is unsure, so the card keeps the higher count and is never dropped for
 *   reading as none.
 * - 'keep': the channels are not read at all (loading again, or failed); the
 *   cards stay as they are, and the screen shows a session check's cards
 *   without content.
 */
export type ChannelReconcile = 'reconcile' | 'counts-uncertain' | 'keep';

/**
 * Bring the cards still to come up to date with what the person can read now
 * (#13728): their order and the decisions already made stay as they
 * were, but each undecided card shows its conversation as it is now (a
 * removed message no longer shows), and a card whose conversation is gone,
 * refused or already read elsewhere leaves the stack. A card whose Mark as
 * read is on its way stays until its answer.
 */
export function reconcileCatchUp(
  state: CatchUpState, items: readonly MessageInboxItem[], kinds: readonly CatchUpKind[] = CATCH_UP_KINDS, channels: ChannelReconcile = 'reconcile',
  directReady = true, peersReady = true,
): CatchUpState {
  const now = new Map(catchUpQueue(items, kinds).map((item) => [item.key, item]));
  // Every conversation the person may read now, unread or not.
  const readable = new Map(items.filter((item) => kinds.includes(item.kind)).map((item) => [item.key, item]));
  const decided = state.queue.slice(0, state.position);
  const ahead = state.queue.slice(state.position).flatMap((card) => {
    // The steward pager and private chat list settle independently.
    if (card.kind === 'direct' && (card.peer ? !peersReady : !directReady)) return [card];
    // While the channels are loading or recounting, their cards stay as they
    // are; steward conversations are brought up to date on every reading.
    if (card.kind === 'channel' && channels === 'keep') return [card];
    const current = card.kind === 'channel' && channels === 'counts-uncertain'
      ? uncertainCount(card, readable.get(card.key))
      : now.get(card.key);
    if (current) return [current];
    // A card whose Mark as read is on its way stays until its answer, but
    // keeps only its key: its conversation has left what the person may read,
    // so none of its content shows (#13728).
    return card.key === state.pending ? [concealed(card)] : [];
  });
  // Items are rebuilt on every render; compare what a card shows, not identity.
  const shown = (card: MessageInboxItem | undefined) => (card
    ? JSON.stringify([card.key, card.title, card.accessibilityTitle, card.preview, card.unread, card.unreadCapped, card.timestamp])
    : '');
  const unchanged = ahead.length === state.queue.length - state.position
    && ahead.every((card, index) => shown(card) === shown(state.queue[state.position + index]));
  if (unchanged) return state;
  const failedStays = Boolean(state.failed && ahead.some((card) => card.key === state.failed));
  return {
    ...state,
    queue: [...decided, ...ahead],
    failed: failedStays ? state.failed : null,
    ...(state.failed && !failedStays ? { lostFailure: true } : {}),
  };
}

/** A channel card drawn from a reading whose unread counts are unsure: its content as it is now, the higher count. */
function uncertainCount(card: MessageInboxItem, current: MessageInboxItem | undefined): MessageInboxItem | undefined {
  if (!current) return undefined;
  if (current.unread >= card.unread) return current;
  return { ...current, unread: card.unread, ...(card.unreadCapped ? { unreadCapped: true } : {}) };
}

/** A card with its content taken out: what is left is its place in the stack. */
export function concealed(card: MessageInboxItem): MessageInboxItem {
  return { ...card, title: '', accessibilityTitle: '', preview: '', meta: '', initials: null, concealed: true };
}

export function currentCard(state: CatchUpState): MessageInboxItem | null {
  return state.queue[state.position] ?? null;
}

/** Cards not yet decided, the current one included. */
export function cardsLeft(state: CatchUpState): number {
  return Math.max(0, state.queue.length - state.position);
}

export function isCaughtUp(state: CatchUpState): boolean {
  return cardsLeft(state) === 0;
}

function advance(state: CatchUpState, change: Partial<Pick<CatchUpState, 'kept' | 'read'>>): CatchUpState {
  return { ...state, ...change, position: state.position + 1, pending: null, failed: null, lostFailure: false };
}

/** Keep unread: nothing is written; the next card shows. Refused while a write is on its way. */
export function keepUnread(state: CatchUpState): CatchUpState {
  if (state.pending || isCaughtUp(state)) return state;
  return advance(state, { kept: state.kept + 1 });
}

/** Mark as read was pressed for the current card. */
export function markReadStarted(state: CatchUpState): CatchUpState {
  const card = currentCard(state);
  if (!card || state.pending) return state;
  return { ...state, pending: card.key, failed: null, lostFailure: false };
}

/** The write for `key` succeeded: the next card shows. */
export function markReadSucceeded(state: CatchUpState, key: string): CatchUpState {
  if (state.pending !== key || currentCard(state)?.key !== key) return state;
  return advance(state, { read: state.read + 1 });
}

/** The write for `key` failed: the card stays, nothing is counted, and the screen says why. */
export function markReadFailed(state: CatchUpState, key: string): CatchUpState {
  if (state.pending !== key) return state;
  return { ...state, pending: null, failed: key };
}

export type CatchUpCopy = {
  loadFailed: string;
  retry: string;
  directIncomplete: string;
  moreTitle: string;
  title: string;
  intro: string;
  left: (count: number) => string;
  unread: (count: number) => string;
  keepUnread: string;
  markRead: string;
  marking: string;
  card: (sender: string, time: string, unread: string, preview: string) => string;
  /** Said when the channels could not load, so the cards are direct conversations only. */
  channelsLeftOut: string;
  peerFailure: string;
  retryPeers: string;
  /** Said when the channels' older unread posts could not be counted, so a channel may be missing. */
  countIncomplete: string;
  /** Said when a Mark as read failed and its conversation is no longer available. */
  failedGone: string;
  /** A channel card whose content cannot be shown now: the read was refused, or the channels are being checked again. */
  hiddenTitle: string;
  hiddenBody: string;
  /** Why Mark as read waits on a channel card. */
  waitingForChannels: string;
  failed: string;
  doneTitle: string;
  /**
   * The end screen's title when the channels could not be read: only
   * a complete read ends on "All caught up".
   * The 1,000-conversation limit keeps its own title (moreTitle).
   */
  incompleteTitle: string;
  /**
   * The end screen's line. `incomplete` when a notice on the same screen says
   * unread conversations may remain (more than the stack holds, channels left
   * out or not all counted): it then never says nothing unread is waiting.
   */
  doneBody: (read: number, kept: number, incomplete?: boolean) => string;
  back: string;
  signInTitle: string;
  signInBody: string;
  /** What a screen reader says for the Catch up tile's count on Messages. */
  tileCount: (count: number) => string;
};

export const CATCH_UP_COPY: Readonly<Record<'en' | 'es', CatchUpCopy>> = {
  en: {
    loadFailed: 'Unread conversations could not be loaded. Try again.',
    retry: 'Try again',
    directIncomplete: 'Some unread conversations are not shown here. Return to Messages to continue.',
    moreTitle: 'More conversations to catch up on',
    title: 'Catch up',
    intro: 'Your unread conversations, newest first. Keep one unread to come back to it, or mark it as read.',
    left: (count) => `${count} left`,
    unread: (count) => (count === 1 ? '1 unread message' : `${count} unread messages`),
    keepUnread: 'Keep unread',
    markRead: 'Mark as read',
    marking: 'Marking as read…',
    card: (sender, time, unread, preview) => (time ? `${sender}, ${time}, ${unread}. ${preview}` : `${sender}, ${unread}. ${preview}`),
    peerFailure: 'Private chats could not load.',
    retryPeers: 'Retry',
    channelsLeftOut: 'Channels could not be loaded, so Catch up shows your direct conversations only. Open Messages to try again.',
    countIncomplete: 'Older unread channel posts could not be counted, so a channel may be missing here. Open Messages to try again.',
    failedGone: 'The last conversation could not be marked as read here. It has since left Catch up, because it was read somewhere else or is no longer available to you.',
    hiddenTitle: 'Channel not shown',
    hiddenBody: 'This channel cannot be shown right now. It shows again once your channels have loaded.',
    waitingForChannels: 'Waiting for your channels to load',
    failed: 'This conversation could not be marked as read, so it is still unread. Check your connection and try again.',
    doneTitle: 'All caught up',
    incompleteTitle: 'Some conversations couldn’t load',
    doneBody: (_read, kept, incomplete = false) => {
      if (kept === 0) return incomplete ? 'Nothing else unread can be shown here right now.' : 'Nothing unread is waiting.';
      return kept === 1 ? 'You kept 1 conversation unread to come back to.' : `You kept ${kept} conversations unread to come back to.`;
    },
    back: 'Back to Messages',
    signInTitle: 'Sign in to catch up',
    signInBody: 'Catch up shows the conversations waiting for you.',
    tileCount: (count) => (count === 1 ? '1 unread conversation' : `${count} unread conversations`),
  },
  es: {
    loadFailed: 'No se pudieron cargar las conversaciones no leídas. Inténtalo de nuevo.',
    retry: 'Intentar de nuevo',
    directIncomplete: 'Algunas conversaciones no leídas no se muestran aquí. Vuelve a Mensajes para continuar.',
    moreTitle: 'Quedan más conversaciones por revisar',
    title: 'Ponerse al día',
    intro: 'Tus conversaciones sin leer, de la más reciente a la más antigua. Deja una sin leer para volver a ella, o márcala como leída.',
    left: (count) => (count === 1 ? 'Queda 1' : `Quedan ${count}`),
    unread: (count) => (count === 1 ? '1 mensaje sin leer' : `${count} mensajes sin leer`),
    keepUnread: 'Dejar sin leer',
    markRead: 'Marcar como leída',
    marking: 'Marcando como leída…',
    card: (sender, time, unread, preview) => (time ? `${sender}, ${time}, ${unread}. ${preview}` : `${sender}, ${unread}. ${preview}`),
    peerFailure: 'No se pudieron cargar los chats privados.',
    retryPeers: 'Reintentar',
    channelsLeftOut: 'No se pudieron cargar los canales, así que Ponerse al día muestra solo tus conversaciones directas. Abre Mensajes para intentarlo de nuevo.',
    countIncomplete: 'No se pudieron contar las publicaciones antiguas sin leer de los canales, así que puede faltar un canal aquí. Abre Mensajes para intentarlo de nuevo.',
    failedGone: 'No se pudo marcar como leída aquí la última conversación. Desde entonces salió de Ponerse al día, porque se leyó en otro lugar o ya no está disponible para ti.',
    hiddenTitle: 'Canal no mostrado',
    hiddenBody: 'Este canal no se puede mostrar ahora. Volverá a aparecer cuando se carguen tus canales.',
    waitingForChannels: 'Esperando a que se carguen tus canales',
    failed: 'No se pudo marcar esta conversación como leída, así que sigue sin leer. Revisa tu conexión e inténtalo de nuevo.',
    doneTitle: 'Todo al día',
    incompleteTitle: 'No se pudieron cargar algunas conversaciones',
    doneBody: (_read, kept, incomplete = false) => {
      if (kept === 0) return incomplete ? 'No se puede mostrar nada más sin leer aquí por ahora.' : 'No queda nada sin leer.';
      return kept === 1 ? 'Dejaste 1 conversación sin leer para volver a ella.' : `Dejaste ${kept} conversaciones sin leer para volver a ellas.`;
    },
    back: 'Volver a Mensajes',
    signInTitle: 'Inicia sesión para ponerte al día',
    signInBody: 'Ponerse al día muestra las conversaciones que te esperan.',
    tileCount: (count) => (count === 1 ? '1 conversación sin leer' : `${count} conversaciones sin leer`),
  },
};
