// Apart from src/lib/preparedAnnouncement.js, which the phone apps bundle.
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";

/** What to say beside the form; `used` is the answer of preparedAnnouncementUsed. */
export function preparedAnnouncementUsedText(t, lang, used, timeZone) {
  if (used.state === "event_cancelled") return t("steward.draftEventCancelled");
  const when = formatGroupMoment(used.resolvedAt, lang, timeZone);
  if (!when || !["published", "dismissed"].includes(used.state)) return t("steward.draftGone");
  const published = used.state === "published";
  if (used.resolvedByYou) return t(published ? "steward.draftPublishedByYou" : "steward.draftDismissedByYou", { when });
  if (used.resolvedBy) return t(published ? "steward.draftPublishedBy" : "steward.draftDismissedBy", { name: used.resolvedBy, when });
  return t(published ? "steward.draftPublishedAt" : "steward.draftDismissedAt", { when });
}
