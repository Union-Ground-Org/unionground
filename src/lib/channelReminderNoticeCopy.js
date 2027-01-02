import { readNoticeValues } from "./setbackNoticeCopy.js";

// A reminder for a channel's staff was due and did not go out. Its
// author gets one notice (private.dispatch_due_here_reminders) with the
// channel's name and what stopped it, never the reminder's note. The website
// and the phones read the same texts; an app that does not know a key shows
// the stored words as they are.
export const channelReminderNotices = new Map([
  // The channel is read only.
  ["reminder.here.not_sent", {
    kind: "messages",
    en: ["Your reminder in {value} was not sent", "The channel takes no posts right now, so its staff were not reminded. Tell them another way if it cannot wait."],
    es: ["Tu recordatorio en {value} no se envió", "El canal no acepta publicaciones en este momento, así que no se le recordó a su equipo. Avísales de otra forma si no puede esperar."],
  }],
  ["reminder.here.not_sent.archived", {
    kind: "messages",
    en: ["Your reminder in {value} was not sent", "The channel was archived, so its staff were not reminded. Tell them another way if it cannot wait."],
    es: ["Tu recordatorio en {value} no se envió", "El canal se archivó, así que no se le recordó a su equipo. Avísales de otra forma si no puede esperar."],
  }],
]);

/**
 * A stored notice of this kind in the reader's language, with the channel's
 * name as stored; null for any other row or a text that matches neither edition.
 * @param {{kind: string, title: string, body: string}} row
 * @param {string | null | undefined} copyKey
 * @param {"en" | "es"} language
 * @returns {{title: string, body: string} | null}
 */
export function presentChannelReminderNotice(row, copyKey, language) {
  const notice = copyKey ? channelReminderNotices.get(copyKey) : undefined;
  if (!notice || row.kind !== notice.kind) return null;
  for (const [title, body] of [notice.en, notice.es]) {
    const channel = row.body === body ? readNoticeValues(title, row.title)?.[0] : undefined;
    if (channel) return { title: notice[language][0].replace("{value}", () => channel), body: notice[language][1] };
  }
  return null;
}
