import type { DisplaySpec } from './displaySettings';
import type { MessageInboxItem } from './messageInbox';
import { isChannelPostUnread } from './messagingShared';
import type { MemberConversation } from '../models/member';

// REQ-UNIONGROUND-MESSAGES-HOME-SECTIONS-WITH-NEWEST-FIRST-SWITCH-20261209
// (#13571, "C. Sections to start, with Newest first as a switch"). The three
// workflows (To-do inbox; People, Spaces, Work; Workstream Threads), their
// first-visit sheet and the Account setting are retired. Messages opens in
// sections (Unread, Mentions, Direct messages, Channels, each with a count),
// and Newest first is the one other layout. A stored workflow from before, or
// any other value, reads as Sections.
export const messageLayoutDefault = 'sections' as const;
export const messageLayoutKeys = [messageLayoutDefault, 'newest'] as const;
export type MessageLayout = (typeof messageLayoutKeys)[number];

export function normalizeMessageLayout(value: string | null | undefined): MessageLayout {
  return messageLayoutKeys.includes(value as MessageLayout) ? value as MessageLayout : messageLayoutDefault;
}

// REQ-UNIONGROUND-MESSAGES-LAYOUT-IN-DISPLAY-SHEET-20261209 (#13639): the
// layout is chosen only in the shared Display sheet (standards 3.5, W7 and
// W9), opened from the Display button beside the Messages title. Messages has
// one grouping and one order of its own, no done items and no row details to
// choose, so the sheet shows only View (one choice is not drawn, W1).
export const messageDisplaySpec: DisplaySpec<MessageLayout, 'inbox', 'inbox', never> = {
  views: messageLayoutKeys,
  groupings: ['inbox'],
  orderings: ['inbox'],
  properties: [],
  hasDone: false,
  defaults: { view: messageLayoutDefault, grouping: 'inbox', ordering: 'inbox', showDone: true, properties: [] },
};

export type MessageSectionKey = 'unread' | 'mentions' | 'direct' | 'channels';
export const messageSectionKeys: readonly MessageSectionKey[] = ['unread', 'mentions', 'direct', 'channels'];
export type MessageSection = { key: MessageSectionKey; items: MessageInboxItem[] };

/**
 * Each conversation sits in one section. A channel with an unread mention goes
 * to Mentions (only channels with an unread mention, once read it returns to
 * Channels), other unread conversations to Unread, and the rest to Direct
 * messages or Channels; the sections show in the fixed order Unread, Mentions,
 * Direct messages, Channels. The person's steward conversation leads whichever
 * section holds it. `mentionedAt` maps a channel to the times the person was
 * mentioned in it; a mention counts only when it is newer than the channel's
 * read marker, so a mention read long ago never pulls the channel back into
 * Mentions for a newer post that does not mention them (#13639; #13604).
 * It is null while mentions are unknown (off, loading
 * or failed): nothing is guessed. A section with nothing in it is left out
 * (W1); the screen still shows a section that failed to load, with its retry.
 */
/**
 * Shared unread-mention rule (#13639, #13762): a channel belongs in Mentions
 * only while it still has unread posts and at least one recorded mention is
 * newer than the channel's read marker, so read channels and later unrelated
 * unread posts never pull an older mention back into Mentions.
 */
export function hasUnreadChannelMention(
  item: MessageInboxItem,
  mentionedAt: ReadonlyMap<string, readonly string[]> | null,
): boolean {
  return item.kind === 'channel'
    && item.unread > 0
    && (mentionedAt?.get(item.id) ?? []).some((createdAt) => isChannelPostUnread({ createdAt }, item.readCursor ?? null));
}

export function buildMessageSections(
  items: readonly MessageInboxItem[],
  { mentionedAt, stewardConversationID }: { mentionedAt: ReadonlyMap<string, readonly string[]> | null; stewardConversationID: string | null },
): MessageSection[] {
  const byKey: Record<MessageSectionKey, MessageInboxItem[]> = { unread: [], mentions: [], direct: [], channels: [] };
  for (const item of items) {
    if (hasUnreadChannelMention(item, mentionedAt)) byKey.mentions.push(item);
    else if (item.unread > 0) byKey.unread.push(item);
    else if (item.kind === 'direct') byKey.direct.push(item);
    else byKey.channels.push(item);
  }
  const stewardFirst = (list: MessageInboxItem[]) => {
    const index = stewardConversationID ? list.findIndex((item) => item.kind === 'direct' && !item.peer && item.id === stewardConversationID) : -1;
    return index > 0 ? [list[index]!, ...list.slice(0, index), ...list.slice(index + 1)] : list;
  };
  return messageSectionKeys
    .map((key) => ({ key, items: key === 'unread' || key === 'direct' ? stewardFirst(byKey[key]) : byKey[key] }))
    .filter((section) => section.items.length > 0);
}

// The general steward actions (no selection: the urgent-help action on My
// union, the Messages steward row) reuse only the general thread; a thread
// opened from a selected steward's card coexists with it and is never picked
// there. With a steward selected (REQ-UG-MEMBER-FIND-MY-STEWARD-HOME-ENTRY-20260922)
// the only acceptable answer is the thread bound to THAT steward.
// #15989: the answer stays inside the union the member has open, because only
// that union's Stewards read the conversation (useStewardUnions). `prefers`
// names one recorded there; `allows` one that may belong there.
export type OpenUnionConversations = {
  prefers: (conversation: MemberConversation) => boolean;
  allows: (conversation: MemberConversation) => boolean;
};

export function findNativeStewardConversation(
  conversations: readonly MemberConversation[],
  stewardUserId?: string | null,
  opens?: OpenUnionConversations,
): MemberConversation | null {
  const rows = conversations.filter((conversation) => (stewardUserId != null && stewardUserId !== ''
    ? conversation.stewardUserId === stewardUserId
    : conversation.counterpartRole === 'steward' && conversation.stewardUserId == null));
  if (!opens) return rows[0] ?? null;
  return rows.find(opens.prefers) ?? rows.find(opens.allows) ?? null;
}

export type NativeStewardContactRoute =
  | { kind: 'conversation'; conversationID: string }
  | { kind: 'start' };

// Where the Contact control on a steward card goes. A selected steward with no
// bound conversation yet gets a first-message composer bound to that steward
// (start_member_steward_conversation); it must not fall through to whatever
// steward thread happens to exist, nor to the generic Messages composer.
export function nativeStewardContactRoute(
  conversations: readonly MemberConversation[],
  stewardUserID?: string | null,
  opens?: OpenUnionConversations,
): NativeStewardContactRoute {
  const conversation = findNativeStewardConversation(conversations, stewardUserID, opens);
  return conversation ? { kind: 'conversation', conversationID: conversation.id } : { kind: 'start' };
}

type MessagesHomeCopy = {
  /** The layouts, named in the Display sheet's View section (#13639). */
  layouts: Record<MessageLayout, string>;
  sections: Record<MessageSectionKey, string>;
  sectionCount: (title: string, count: number) => string;
  expandSection: (title: string) => string;
  collapseSection: (title: string) => string;
  sectionFailed: Record<MessageSectionKey, string>;
  retry: string;
  /** The first Direct messages row for a member with no steward conversation yet. */
  stewardStartTitle: string;
  stewardStartHint: string;
  allMentions: string;
  briefing: {
    title: string;
    expand: string;
    collapse: string;
    body: string;
    changed: string;
    needsYou: string;
    waiting: string;
    delivery: string;
    changedValue(count: number): string;
    needsYouValue(count: number): string;
    waitingValue(count: number): string;
    deliveryValue: string;
  };
};

export const messagesHomeCopy: Record<'en' | 'es', MessagesHomeCopy> = {
  en: {
    layouts: { sections: 'Sections', newest: 'Newest first' },
    sections: { unread: 'Unread', mentions: 'Mentions', direct: 'Direct messages', channels: 'Channels' },
    sectionCount: (title, count) => `${title}, ${count}`,
    expandSection: (title) => `Show ${title}`,
    collapseSection: (title) => `Hide ${title}`,
    sectionFailed: {
      unread: 'Unread conversations could not load.',
      mentions: 'Your mentions could not load.',
      direct: 'Direct messages could not load.',
      channels: 'Channels could not load.',
    },
    retry: 'Retry',
    stewardStartTitle: 'The committee',
    stewardStartHint: 'Write your first message to the committee',
    allMentions: 'All your mentions',
    briefing: {
      title: 'Guide briefing', expand: 'Expand Guide briefing', collapse: 'Collapse Guide briefing',
      body: 'Built from the messages on this screen. Open a message before acting on it.',
      changed: 'What changed', needsYou: 'What needs you', waiting: 'Waiting on others', delivery: 'Delivery problems',
      changedValue: (count) => `${count} inbox ${count === 1 ? 'item is' : 'items are'} in this view.`,
      needsYouValue: (count) => `${count} unread items need review.`,
      waitingValue: (count) => `${count} read direct threads may be waiting on others.`,
      deliveryValue: 'Delivery status isn’t shown in this inbox.',
    },
  },
  es: {
    layouts: { sections: 'Secciones', newest: 'Lo más reciente primero' },
    sections: { unread: 'Sin leer', mentions: 'Menciones', direct: 'Mensajes directos', channels: 'Canales' },
    sectionCount: (title, count) => `${title}, ${count}`,
    expandSection: (title) => `Mostrar ${title}`,
    collapseSection: (title) => `Ocultar ${title}`,
    sectionFailed: {
      unread: 'No se pudieron cargar las conversaciones sin leer.',
      mentions: 'No se pudieron cargar tus menciones.',
      direct: 'No se pudieron cargar los mensajes directos.',
      channels: 'No se pudieron cargar los canales.',
    },
    retry: 'Reintentar',
    stewardStartTitle: 'El comité',
    stewardStartHint: 'Escribe tu primer mensaje al comité',
    allMentions: 'Todas tus menciones',
    briefing: {
      title: 'Resumen de la Guía', expand: 'Expandir resumen de la Guía', collapse: 'Contraer resumen de la Guía',
      body: 'Creado con metadatos de mensajes autorizados en esta pantalla. Abre la fuente antes de actuar.',
      changed: 'Qué cambió', needsYou: 'Qué necesita tu atención', waiting: 'En espera de otras personas', delivery: 'Problemas de entrega',
      changedValue: (count) => `Hay ${count} elementos autorizados disponibles en esta vista de la bandeja.`,
      needsYouValue: (count) => `${count} elementos sin leer necesitan revisión.`,
      waitingValue: (count) => `${count} hilos directos leídos pueden estar esperando a otras personas.`,
      deliveryValue: 'Los metadatos del estado de entrega no están disponibles en esta bandeja.',
    },
  },
};
