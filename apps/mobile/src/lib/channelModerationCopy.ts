// Removing and reporting a channel post, and who may post in a channel
// (#15919, #15863, #16430). The exact wording
// in English and Spanish, matching the website.

import type { NativeLanguage } from './nativeUiCopy';
import { dateTimeFormatCore } from '../../../../src/lib/i18n/format.js';
import { normalizeQaRemovalReason, QA_REMOVAL_REASON_LIMIT } from '../../../../src/features/qa/removal.js';
import { businessRpcProvenance } from '../services/businessWriters';
import { readsAsLostConnection } from './fetchNoAnswer';

export const REPORT_CATEGORIES = ['insult_or_threat', 'private_information', 'something_else'] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const CASE_REMOVAL_REASONS = ['address_or_phone', 'health_information', 'another_persons_name'] as const;
export type CaseRemovalReason = (typeof CASE_REMOVAL_REASONS)[number];

export const STAFF_REMOVAL = 'staff_removed' as const;
export const REMOVAL_REASON_LIMIT: number = QA_REMOVAL_REASON_LIMIT;

export type ChannelPostRemovalInfo = {
  as?: 'author' | 'staff' | string;
  code: string;
  reason: string | null;
};

export type ChannelTitleRemovalInfo = {
  code: string;
  reason: string | null;
};

export type ChannelSpacePostingRule = {
  mode: 'members' | 'staff_only' | 'read_only' | string;
  refusal: string | null;
  maySet: boolean;
  removedTitles?: Record<string, ChannelTitleRemovalInfo>;
};

export const channelModerationMessages = {
  en: {
    removeOwn: 'Remove my post',
    removeOwnAsk: 'Remove your post? The words cannot be brought back.',
    remove: 'Remove post',
    removeTitle: 'Remove this post?',
    removeHelp: 'The words cannot be brought back. The person who wrote it will read your reason. Do not repeat the words in it.',
    reason: 'Reason',
    reasonRequired: 'Write a reason of up to {limit} characters.',
    reasonLimit: 'Up to {limit} characters. {count} of {limit} used.',
    noteLimit: 'Up to {limit} characters. {count} of {limit} used.',
    noteInvalid: 'Keep your note to {limit} characters or fewer, with no control characters.',
    caseHelp: 'This conversation belongs to an issue. Only private information can be removed here, and it cannot be brought back.',
    caseReason: 'What does the post give away?',
    caseReasonRequired: 'Choose what the post gives away.',
    'code.address_or_phone': 'Address or phone number',
    'code.health_information': 'Health information',
    'code.another_persons_name': "Another person's name",
    withTitle: 'Also remove the title of this topic',
    cancel: 'Cancel',
    tryAgain: 'Try again',
    working: 'Working on it…',
    removedNotice: 'The post was removed.',
    removed: 'This post was removed',
    removedReason: 'Reason: {reason}',
    'topicTitle.remove': 'Remove title',
    'topicTitle.ask': 'Remove the title of this topic?',
    'topicTitle.help': 'The words cannot be brought back. The posts stay. The person who started the topic will read your reason. Do not repeat the words in it.',
    'topicTitle.caseReason': 'What does the title give away?',
    'topicTitle.caseReasonRequired': 'Choose what the title gives away.',
    'topicTitle.removed': 'The title was removed.',
    report: 'Report',
    reported: 'You reported this post',
    reportTitle: 'Report this post',
    reportWhat: 'What is wrong with it?',
    reportWhatRequired: 'Choose what is wrong with the post.',
    'category.insult_or_threat': 'Insult or threat',
    'category.private_information': 'Private information',
    'category.something_else': 'Something else',
    reportNote: 'Anything to add? (optional)',
    reportReaders: "Your campaign's staff read this post, also those who are not in this channel. Your name is not shown.",
    reportReadersCase: 'This conversation belongs to an issue. Only staff who are in this channel or may read the issue read this post. Your name is not shown.',
    reportSend: 'Send report',
    reportSent: "Report sent. Your campaign's staff will look at it, and you will be told.",
    reportWaits: 'Report sent. Nobody on the staff can read it yet. It waits for the next person who can, and you will be told.',
    reportAlready: 'You already reported this post. Staff have not answered yet.',
    'list.title': 'Reported posts',
    'list.open': 'Reported posts ({count})',
    'list.help': 'Read each post and decide whether it stays. Nobody is shown who reported it.',
    'list.empty': 'No reported posts.',
    'list.loading': 'Loading reported posts…',
    'list.failed': 'Reported posts could not be loaded.',
    'list.retry': 'Try again',
    'list.place': '{channel}, {chapter}',
    'list.topic': 'Topic: {title}',
    'list.author': 'Written by {name}',
    'list.case': 'Belongs to an issue',
    'list.day': 'Reported {day}',
    'list.keep': 'Leave the post',
    'list.kept': 'The post stays. Whoever reported it is told.',
    'posting.archived': 'This channel is archived. You can read it, but nobody can post in it.',
    'posting.rechecked': 'Your posting permission was checked again. No reminder was sent. Check the channel rule before trying again.',
    'posting.leftDuringCheck': 'You left this channel before the reminder was sent. No reminder was sent. Your words are still here.',
    'posting.checking': 'Checking whether you can post in this channel…',
    'posting.unconfirmed': 'We could not confirm whether you can post in this channel. Try again.',
    'posting.readOnly': 'This channel is read only. Nobody can post in it now.',
    'posting.closed': 'This topic is closed. You can read it, but nobody can reply in it.',
    'posting.nowhere': 'No channel takes new topics from you now.',
    'posting.staffOnly': "Only the campaign's staff can post in this channel.",
    'refused.alreadyRemoved': 'This post was already removed.',
    'refused.titleAlreadyRemoved': 'This title was already removed.',
    'refused.staffPostStays': "You wrote this post in a staff role, so it stays as the union's record. Another person on your campaign's staff can remove it.",
    'refused.caseStaffOnly': 'This conversation belongs to an issue. Only staff can remove private information here.',
    'refused.caseReason': 'Only private information can be removed from an issue conversation. Choose what the post gives away.',
    'refused.reasonRequired': 'Write a reason first.',
    'refused.category': 'Choose what is wrong with the post.',
    'refused.reportLimit': 'You sent 20 reports today. You can report again tomorrow.',
    'refused.notPermitted': 'You can no longer do this here. Your role or your access may have changed.',
    'refused.unconfirmed': 'The connection dropped, so we could not confirm this. What you wrote is still here. Try again.',
    'refused.failed': 'That did not work. What you wrote is still here. Try again.',
    'refused.sharedDemoPracticeOnly': 'Practice only. The demo did not keep this.',
  },
  es: {
    removeOwn: 'Eliminar mi publicación',
    removeOwnAsk: '¿Eliminar tu publicación? Las palabras no se pueden recuperar.',
    remove: 'Eliminar publicación',
    removeTitle: '¿Eliminar esta publicación?',
    removeHelp: 'Las palabras no se pueden recuperar. La persona que la escribió leerá tu motivo. No repitas en él las palabras.',
    reason: 'Motivo',
    reasonRequired: 'Escribe un motivo de hasta {limit} caracteres.',
    reasonLimit: 'Hasta {limit} caracteres. {count} de {limit} usados.',
    noteLimit: 'Hasta {limit} caracteres. {count} de {limit} usados.',
    noteInvalid: 'Mantén tu nota en {limit} caracteres o menos, sin caracteres de control.',
    caseHelp: 'Esta conversación pertenece a un asunto. Aquí solo se puede eliminar información privada, y no se puede recuperar.',
    caseReason: '¿Qué revela la publicación?',
    caseReasonRequired: 'Elige qué revela la publicación.',
    'code.address_or_phone': 'Dirección o número de teléfono',
    'code.health_information': 'Información de salud',
    'code.another_persons_name': 'El nombre de otra persona',
    withTitle: 'Eliminar también el título de este tema',
    cancel: 'Cancelar',
    tryAgain: 'Reintentar',
    working: 'En curso…',
    removedNotice: 'La publicación fue eliminada.',
    removed: 'Esta publicación fue eliminada',
    removedReason: 'Motivo: {reason}',
    'topicTitle.remove': 'Eliminar título',
    'topicTitle.ask': '¿Eliminar el título de este tema?',
    'topicTitle.help': 'Las palabras no se pueden recuperar. Las publicaciones se quedan. La persona que inició el tema leerá tu motivo. No repitas en él las palabras.',
    'topicTitle.caseReason': '¿Qué revela el título?',
    'topicTitle.caseReasonRequired': 'Elige qué revela el título.',
    'topicTitle.removed': 'El título fue eliminado.',
    report: 'Denunciar',
    reported: 'Denunciaste esta publicación',
    reportTitle: 'Denunciar esta publicación',
    reportWhat: '¿Qué tiene de malo?',
    reportWhatRequired: 'Elige qué tiene de malo la publicación.',
    'category.insult_or_threat': 'Insulto o amenaza',
    'category.private_information': 'Información privada',
    'category.something_else': 'Otra cosa',
    reportNote: '¿Quieres añadir algo? (opcional)',
    reportReaders: 'El personal de tu campaña lee esta publicación, también quienes no están en este canal. Tu nombre no se muestra.',
    reportReadersCase: 'Esta conversación pertenece a un asunto. Solo lee esta publicación el personal que está en este canal o que puede leer el asunto. Tu nombre no se muestra.',
    reportSend: 'Enviar denuncia',
    reportSent: 'Denuncia enviada. El personal de tu campaña la revisará y te avisaremos.',
    reportWaits: 'Denuncia enviada. Todavía nadie del personal puede leerla. Espera a la próxima persona que pueda, y te avisaremos.',
    reportAlready: 'Ya denunciaste esta publicación. El personal aún no ha respondido.',
    'list.title': 'Publicaciones denunciadas',
    'list.open': 'Publicaciones denunciadas ({count})',
    'list.help': 'Lee cada publicación y decide si se queda. A nadie se le muestra quién la denunció.',
    'list.empty': 'No hay publicaciones denunciadas.',
    'list.loading': 'Cargando publicaciones denunciadas…',
    'list.failed': 'No se pudieron cargar las publicaciones denunciadas.',
    'list.retry': 'Reintentar',
    'list.place': '{channel}, {chapter}',
    'list.topic': 'Tema: {title}',
    'list.author': 'Escrita por {name}',
    'list.case': 'Pertenece a un asunto',
    'list.day': 'Denunciada el {day}',
    'list.keep': 'Dejar la publicación',
    'list.kept': 'La publicación se queda. Se avisa a quien la denunció.',
    'posting.archived': 'Este canal está archivado. Puedes leerlo, pero nadie puede publicar en él.',
    'posting.rechecked': 'Se volvió a comprobar si puedes publicar. No se envió el recordatorio. Revisa la regla del canal antes de volver a intentarlo.',
    'posting.leftDuringCheck': 'Saliste de este canal antes de que se enviara el recordatorio. No se envió el recordatorio. Tus palabras siguen aquí.',
    'posting.checking': 'Comprobando si puedes publicar en este canal…',
    'posting.unconfirmed': 'No pudimos confirmar si puedes publicar en este canal. Vuelve a intentarlo.',
    'posting.readOnly': 'Este canal es de solo lectura. Ahora nadie puede publicar en él.',
    'posting.closed': 'Este tema está cerrado. Puedes leerlo, pero nadie puede responder en él.',
    'posting.nowhere': 'Ahora ningún canal acepta temas nuevos tuyos.',
    'posting.staffOnly': 'Solo el personal de la campaña puede publicar en este canal.',
    'refused.alreadyRemoved': 'Esta publicación ya se eliminó.',
    'refused.titleAlreadyRemoved': 'Este título ya fue eliminado.',
    'refused.staffPostStays': 'Escribiste esta publicación en un rol de personal, así que queda como registro del sindicato. Otra persona del personal de tu campaña puede eliminarla.',
    'refused.caseStaffOnly': 'Esta conversación pertenece a un asunto. Aquí solo el personal puede eliminar información privada.',
    'refused.caseReason': 'De la conversación de un asunto solo se puede eliminar información privada. Elige qué revela la publicación.',
    'refused.reasonRequired': 'Primero escribe un motivo.',
    'refused.category': 'Elige qué tiene de malo la publicación.',
    'refused.reportLimit': 'Hoy enviaste 20 denuncias. Mañana puedes volver a denunciar.',
    'refused.notPermitted': 'Ya no puedes hacer esto aquí. Es posible que tu rol o tu acceso hayan cambiado.',
    'refused.unconfirmed': 'Se perdió la conexión y no pudimos confirmarlo. Lo que escribiste sigue aquí. Inténtalo de nuevo.',
    'refused.failed': 'No funcionó. Lo que escribiste sigue aquí. Inténtalo de nuevo.',
    'refused.sharedDemoPracticeOnly': 'Solo para practicar. La demostración no guardó esto.',
  },
} as const;

export type ChannelModerationCopyKey = keyof typeof channelModerationMessages.en;

export function channelModerationText(
  language: NativeLanguage,
  key: ChannelModerationCopyKey,
  vars?: Record<string, string | number>,
): string {
  const table = channelModerationMessages[language] ?? channelModerationMessages.en;
  const raw = table[key] ?? channelModerationMessages.en[key];
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/gu, (_match, name: string) => (
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : `{${name}}`
  ));
}

/**
 * Formats a YYYY-MM-DD calendar day returned by `list_chapter_post_reports`
 * without shifting by the device's clock (a date-only value stays that day).
 */
export function formatReportCalendarDay(day: string, language: NativeLanguage): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(day.trim());
  if (!match) return day;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  if (Number.isNaN(date.getTime())) return day;
  return dateTimeFormatCore(language, {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

const HINT_KEYS: Readonly<Record<string, ChannelModerationCopyKey>> = {
  'channel-post-removed': 'refused.alreadyRemoved',
  'channel-title-removed': 'refused.titleAlreadyRemoved',
  'channel-staff-post-stays': 'refused.staffPostStays',
  'channel-case-staff-only': 'refused.caseStaffOnly',
  'channel-case-reason': 'refused.caseReason',
  'channel-reason-required': 'refused.reasonRequired',
  'channel-report-category': 'refused.category',
  'channel-report-limit': 'refused.reportLimit',
  'channel-archived': 'posting.archived',
  'channel-read-only': 'posting.readOnly',
  'channel-staff-only': 'posting.staffOnly',
  'channel-topic-closed': 'posting.closed',
  'shared-demo-practice-only': 'refused.sharedDemoPracticeOnly',
};

const POSTING_HINTS = new Set(['channel-archived', 'channel-read-only', 'channel-staff-only', 'channel-topic-closed']);
// A reply sent in the same moment as the post's removal: the post is already
// gone, so the composer says that instead of the general failure (#16428).
const SEND_HINTS = new Set([...POSTING_HINTS, 'channel-post-removed']);

export function validateRemovalReason(input: string): { ok: true; value: string } | { ok: false } {
  const checked = normalizeQaRemovalReason(input) as { ok: boolean; value?: string };
  return checked.ok && typeof checked.value === 'string' ? { ok: true, value: checked.value } : { ok: false };
}

export function validateOptionalReportNote(input: string): { ok: true; value: string | null } | { ok: false } {
  if (!input.trim()) return { ok: true, value: null };
  return validateRemovalReason(input);
}

function errorFields(error: unknown): { code?: string; hint?: string; message?: string; name?: string; status?: number } {
  if (!error || typeof error !== 'object') return {};
  const obj = error as Record<string, unknown>;
  const nested = obj.error && typeof obj.error === 'object' ? obj.error as Record<string, unknown> : null;
  const cause = obj.cause && typeof obj.cause === 'object' ? obj.cause as Record<string, unknown> : null;
  const code = typeof obj.code === 'string' ? obj.code : typeof nested?.code === 'string' ? nested.code : typeof cause?.code === 'string' ? cause.code : undefined;
  const hint = typeof obj.hint === 'string' ? obj.hint : typeof nested?.hint === 'string' ? nested.hint : typeof cause?.hint === 'string' ? cause.hint : undefined;
  const message = typeof obj.message === 'string' ? obj.message : typeof nested?.message === 'string' ? nested.message : typeof cause?.message === 'string' ? cause.message : undefined;
  const name = typeof obj.name === 'string' ? obj.name : undefined;
  const status = typeof obj.status === 'number' ? obj.status : typeof nested?.status === 'number' ? nested.status : undefined;
  return { code, hint, message, name, status };
}

/** Whether the error came from a lost connection, timeout, or gateway reply whose write is not confirmed. */
export function isUnconfirmedChannelModerationError(error: unknown): boolean {
  const provenance = businessRpcProvenance(error);
  const { code, message, name, status } = errorFields(error);
  const httpStatus = provenance?.httpStatus ?? status;
  if (httpStatus === 502 || httpStatus === 503 || httpStatus === 504) return true;
  if (httpStatus === 0 && !code) return true;
  if (name === 'AbortError') return true;
  if (error instanceof TypeError) return true;
  if (!code && typeof message === 'string' && readsAsLostConnection(message)) return true;
  return false;
}

/** The copy key that says why a removal, a report, or a keep was refused or unconfirmed. */
export function channelModerationRefusalKey(error: unknown): ChannelModerationCopyKey {
  if (isUnconfirmedChannelModerationError(error)) return 'refused.unconfirmed';
  const { code, hint } = errorFields(error);
  if (hint && Object.prototype.hasOwnProperty.call(HINT_KEYS, hint)) return HINT_KEYS[hint]!;
  if (code === '42501') return 'refused.notPermitted';
  return 'refused.failed';
}

/** Why the reader may not post in this channel now; null when they may. */
export function channelPostingRefusalKey(rule: ChannelSpacePostingRule | null | undefined): ChannelModerationCopyKey | null {
  const refusal = rule?.refusal;
  return refusal && Object.prototype.hasOwnProperty.call(HINT_KEYS, refusal) ? HINT_KEYS[refusal]! : null;
}

/** The copy key for a server send refusal the composer can name; null for any other error. */
export function channelPostingErrorKey(error: unknown): ChannelModerationCopyKey | null {
  const { hint } = errorFields(error);
  return hint && SEND_HINTS.has(hint) ? HINT_KEYS[hint]! : null;
}
