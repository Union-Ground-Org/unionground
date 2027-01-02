import type { ChannelLoadClassification, ChannelLoadFault } from './channelLoadDiagnosis';
import type { MessageFilter } from './messageInbox';
import { chartReference } from './savedPulseCharts';
import { nativeUiText, type NativeUiText } from './nativeUiCopy';
import labels from './messageInboxLabels.json';

/** A message in words, for a list, a quote or a screen reader: a chart's code says nothing there. */
export function messageWords(body: string, t: NativeUiText): string {
  return chartReference(body) ? t('Shared chart') : body;
}

export type ChannelActionOp = 'send' | 'unconfirmed' | 'unconfirmedCheck' | 'reaction' | 'vote' | 'closed';

type MessageInboxCopy = {
  title: string;
  subtitle: string;
  search: string;
  messageSteward: string;
  loadingTitle: string;
  loadingBody: string;
  loadFailedTitle: string;
  tryAgain: string;
  composerTitle: string;
  composerBody: string;
  composerClose: string;
  composerLabel: string;
  composerPlaceholder: string;
  composerEmptyError: string;
  composerSend: string;
  composerSending: string;
  composerError: string;
  filterInbox: string;
  filterMessages: string;
  scrollFilters: string;
  filters: Record<MessageFilter, string>;
  unreadThreads: string;
  unreadScope: string;
  checkingChannels: string;
  channelError: Record<ChannelLoadFault, string>;
  markReadError: string;
  pollUnavailable: string;
  inbox: string;
  newestFirst: string;
  noSearchTitle: string;
  caughtUpTitle: string;
  noTaskDiscussionsTitle: string;
  noKindTitle(filter: string): string;
  noSearchBody: string;
  noMessagesBody: string;
  showAll: string;
  privateConversation: string;
  awaitingReply: string;
  privateStaffChannel: string;
  chapterChannel: string;
  authorizedMessages: string;
  messageRemoved: string;
  sharedChart: string;
  privatePeerConversation: string;
  peerConversationEmpty: string;
  /** #11607: the general steward thread's fixed title, in this language. */
  chapterStewardThread: string;
  resultCount(count: number): string;
  filterCount(filter: MessageFilter, label: string, count: number, selected: boolean): string;
  unreadCount(count: number, capped?: boolean): string;
  channelActionError: Record<ChannelActionOp, string>;
};

export const messageInboxCopy: Record<'en' | 'es', MessageInboxCopy> = {
  en: {
    title: 'Messages',
    subtitle: 'Private conversations and campaign channels',
    search: labels.en.search,
    messageSteward: labels.en.messageSteward,
    loadingTitle: 'Messages are loading',
    loadingBody: 'Getting your conversations.',
    loadFailedTitle: 'Messages could not load',
    tryAgain: labels.en.tryAgain,
    composerTitle: 'Start a committee conversation',
    composerBody: 'You and your campaign’s committee members (and any organization-wide one) can read these messages, not only the person you write to. Your employer cannot.',
    composerClose: 'Close message composer',
    composerLabel: 'Message to the committee member',
    composerPlaceholder: 'Write your message',
    composerEmptyError: 'Write a message before starting the conversation.',
    composerSend: 'Start conversation',
    composerSending: 'Starting conversation',
    composerError: 'Your conversation could not be started securely. Try again, or refresh if a conversation already exists.',
    filterInbox: 'Filter inbox',
    filterMessages: 'Filter messages',
    scrollFilters: 'Swipe for more filters',
    filters: { all: 'All', unread: 'Unread', direct: 'Direct', channel: 'Channels', task: 'Tasks' },
    unreadThreads: 'Unread threads',
    unreadScope: 'Unread counts include private chats, committee conversations and campaign threads.',
    checkingChannels: 'Loading your campaign channels…',
    channelError: {
      authentication: 'Campaign channels didn’t load because your sign-in ended. Sign in again, then try again.',
      request: 'Campaign channels didn’t load. Try again, and use Help and support if it keeps happening.',
      schema: 'Campaign channels didn’t load because this app needs an update. Update the app and try again, or use Help and support if it keeps happening.',
      transport: 'Campaign channels didn’t load because this phone couldn’t reach Union Ground. Check your connection, then try again.',
      unknown: 'Campaign channels didn’t load. Try again.',
    },
    markReadError: 'This channel could not be marked read. Try opening it again.',
    pollUnavailable: 'This channel poll is unavailable right now.',
    inbox: 'Inbox',
    newestFirst: 'Newest activity first',
    noSearchTitle: labels.en.noSearchTitle,
    caughtUpTitle: 'You are caught up',
    noTaskDiscussionsTitle: 'No task discussions yet',
    noKindTitle: (filter) => `No ${filter.toLocaleLowerCase('en-US')} messages yet`,
    noSearchBody: 'Try another name or phrase, or return to the full inbox.',
    noMessagesBody: 'Messages will appear here when a conversation or channel has activity.',
    showAll: 'Show all messages',
    privateConversation: 'Private conversation',
    awaitingReply: 'Awaiting reply',
    privateStaffChannel: 'Private staff channel',
    chapterChannel: 'Campaign channel',
    authorizedMessages: 'Open to read the messages.',
    messageRemoved: nativeUiText('en')('Message removed.'),
    sharedChart: nativeUiText('en')('Shared chart'),
    privatePeerConversation: 'Private worker conversation',
    peerConversationEmpty: 'Accepted — write the first message.',
    chapterStewardThread: nativeUiText('en')('Campaign committee'),
    resultCount: (count) => `${count} ${count === 1 ? 'result' : 'results'}`,
    filterCount: (filter, _label, count, _selected) => {
      const unit = filter === 'direct'
        ? (count === 1 ? 'conversation' : 'conversations')
        : filter === 'channel'
          ? (count === 1 ? 'channel' : 'channels')
          : filter === 'task' ? (count === 1 ? 'task discussion' : 'task discussions') : (count === 1 ? 'item' : 'items');
      return `${count} ${unit}`;
    },
    unreadCount: (count, capped) => `${capped ? 'At least ' : ''}${count} unread ${count === 1 ? 'message' : 'messages'}`,
    channelActionError: {
      send: 'Your message could not be sent securely. Try again.',
      unconfirmed: 'We could not confirm that your message arrived. You can send it again. If it already arrived, it is not sent twice.',
      unconfirmedCheck: 'We could not confirm that your message arrived. Check this channel before you send it again.',
      reaction: 'That reaction could not be saved securely. Try again.',
      vote: 'That vote could not be saved securely. Try again.',
      closed: 'This thread is closed to new posts and replies.',
    },
  },
  es: {
    title: 'Mensajes',
    subtitle: 'Conversaciones privadas y canales de la campaña',
    search: labels.es.search,
    messageSteward: labels.es.messageSteward,
    loadingTitle: 'Cargando mensajes',
    loadingBody: 'Estamos comprobando tu autorización antes de mostrar las conversaciones.',
    loadFailedTitle: 'No se pudieron cargar los mensajes',
    tryAgain: labels.es.tryAgain,
    composerTitle: 'Iniciar una conversación con el comité',
    composerBody: 'Pueden leer estos mensajes tú y cada miembro del comité de tu campaña (y quien lo sea de toda la organización), no solo la persona a quien escribes. Tu empleador no puede.',
    composerClose: 'Cerrar el redactor de mensajes',
    composerLabel: 'Mensaje para el miembro del comité',
    composerPlaceholder: 'Escribe tu mensaje',
    composerEmptyError: 'Escribe un mensaje antes de iniciar la conversación.',
    composerSend: 'Iniciar conversación',
    composerSending: 'Iniciando conversación',
    composerError: 'No se pudo iniciar la conversación de forma segura. Inténtalo de nuevo o actualiza si ya existe una conversación.',
    filterInbox: 'Filtrar bandeja',
    filterMessages: 'Filtrar mensajes',
    scrollFilters: 'Desliza para ver más filtros',
    filters: { all: 'Todos', unread: 'No leídos', direct: 'Directos', channel: 'Canales', task: 'Tareas' },
    unreadThreads: 'Hilos sin leer',
    unreadScope: 'El recuento de no leídos incluye chats privados, conversaciones con el comité e hilos de la campaña.',
    checkingChannels: 'Comprobando tu acceso a los canales de la campaña…',
    channelError: {
      authentication: 'No se pudieron cargar los canales de la campaña porque esta sesión ya no está autorizada. Inicia sesión de nuevo y reintenta.',
      request: 'No se pudieron cargar los canales de la campaña porque el espacio de trabajo rechazó esta solicitud. Reintenta y usa Ayuda y soporte si continúa.',
      schema: 'No se pudieron cargar los canales de la campaña porque esta aplicación ya no coincide con el espacio de trabajo. Actualiza la aplicación y reintenta, o usa Ayuda y soporte si continúa.',
      transport: 'No se pudieron cargar los canales de la campaña porque este teléfono no pudo conectar con el espacio de trabajo. Revisa tu conexión y reintenta.',
      unknown: 'No se pudieron cargar los canales de la campaña de forma segura. Reintenta.',
    },
    markReadError: 'No se pudo marcar este canal como leído. Ábrelo de nuevo e inténtalo.',
    pollUnavailable: 'La encuesta de este canal no está disponible ahora.',
    inbox: 'Bandeja',
    newestFirst: 'Actividad más reciente primero',
    noSearchTitle: labels.es.noSearchTitle,
    caughtUpTitle: 'Estás al día',
    noTaskDiscussionsTitle: 'Todavía no hay conversaciones de tareas',
    noKindTitle: (filter) => `Todavía no hay mensajes de ${filter.toLocaleLowerCase('es-US')}`,
    noSearchBody: 'Prueba otro nombre o frase, o vuelve a la bandeja completa.',
    noMessagesBody: 'Los mensajes aparecerán aquí cuando haya actividad en una conversación o canal autorizado.',
    showAll: 'Mostrar todos los mensajes',
    privateConversation: 'Conversación privada',
    awaitingReply: 'Esperando respuesta',
    privateStaffChannel: 'Canal privado del personal',
    chapterChannel: 'Canal de la campaña',
    authorizedMessages: 'Abre la conversación para ver los mensajes autorizados.',
    messageRemoved: nativeUiText('es')('Message removed.'),
    sharedChart: nativeUiText('es')('Shared chart'),
    privatePeerConversation: 'Conversación privada entre trabajadores',
    peerConversationEmpty: 'Aceptada — escribe el primer mensaje.',
    chapterStewardThread: nativeUiText('es')('Campaign committee'),
    resultCount: (count) => `${count} ${count === 1 ? 'resultado' : 'resultados'}`,
    filterCount: (filter, _label, count, _selected) => {
      const unit = filter === 'direct'
        ? (count === 1 ? 'conversación' : 'conversaciones')
        : filter === 'channel'
          ? (count === 1 ? 'canal' : 'canales')
          : filter === 'task' ? (count === 1 ? 'conversación de tarea' : 'conversaciones de tareas') : (count === 1 ? 'elemento' : 'elementos');
      return `${count} ${unit}`;
    },
    unreadCount: (count, capped) => `${capped ? 'Al menos ' : ''}${count} ${count === 1 ? 'mensaje no leído' : 'mensajes no leídos'}`,
    channelActionError: {
      send: 'Tu mensaje no se pudo enviar de forma segura. Inténtalo de nuevo.',
      unconfirmed: 'No pudimos confirmar que tu mensaje llegó. Puedes enviarlo de nuevo. Si ya llegó, no se envía dos veces.',
      unconfirmedCheck: 'No pudimos confirmar que tu mensaje llegó. Revisa este canal antes de enviarlo de nuevo.',
      reaction: 'No se pudo guardar esa reacción de forma segura. Inténtalo de nuevo.',
      vote: 'No se pudo guardar ese voto de forma segura. Inténtalo de nuevo.',
      closed: 'Este hilo está cerrado a nuevas publicaciones y respuestas.',
    },
  },
};

/**
 * Worker-facing campaign-channel load copy for a classified outcome.
 * An authorized-empty result has no failure notice.
 */
export function channelLoadFailureNotice(
  copy: MessageInboxCopy,
  classification: ChannelLoadClassification | ChannelLoadFault | null,
): string | null {
  if (
    classification === 'authentication'
    || classification === 'request'
    || classification === 'schema'
    || classification === 'transport'
    || classification === 'unknown'
  ) {
    return copy.channelError[classification];
  }
  return null;
}

/**
 * REQ-UG-NATIVE-HELP-AND-SUPPORT-ENTRY-20261018: the two load faults
 * whose copy names "Help and support" are the ones a member cannot clear alone
 * (a refused request, an app that no longer matches the workspace), so the
 * inbox shows the support link under exactly those notices. Session and
 * connection faults have their own recovery and get no link.
 */
export function channelLoadNeedsSupport(loadFault: ChannelLoadFault | null): boolean {
  return loadFault === 'request' || loadFault === 'schema';
}

/**
 * Inbox notice for a chapter-channel load outcome. Send failures live on a
 * send-specific field, so the inbox never falls back to `error()`:
 * a classified load fault uses its localized copy, an unclassified load
 * failure uses the localized unknown notice, and a ready store stays quiet.
 */
export function inboxChannelLoadNotice(
  copy: MessageInboxCopy,
  loadFault: ChannelLoadFault | null,
  loadFailed = false,
): string | null {
  return channelLoadFailureNotice(copy, loadFault)
    ?? (loadFailed ? copy.channelError.unknown : null);
}

/**
 * Member-facing notice for a classified live-channel send, reaction, or vote
 * failure. Copy is keyed by the action, not by ChannelLoadClassification, so a
 * later classification member does not require a matching record here.
 */
export function channelActionNotice(copy: MessageInboxCopy, op: ChannelActionOp): string {
  return copy.channelActionError[op];
}
