import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { regionalDateTimeFormat } from "../../lib/regionalFormats.js";
import { formatZoneInstant, groupTimeZone, zoneLabel } from "../../lib/zoneTime.js";
import { memberSupportCopyT } from "../../lib/i18n/memberSupportCopy.js";

function copyRows(model, actor, kind) {
  if (model?.memberCopyAvailable !== true || model.state !== "ready" || model.staff !== false
    || model.supportAccess?.mode !== "member" || actor?.selectedHat !== "member"
    || !actor.userId || !actor.selectedOrganizationId || actor.membershipStatus !== "active"
    || model.viewerUserId !== actor.userId || model.memberUserId !== actor.userId
    || model.organizationId !== actor.selectedOrganizationId
    || !model.organizationName?.trim() || !model.memberDisplayName?.trim()) return null;
  const own = (row) => row.id && row.memberUserId === actor.userId;
  if (kind === "rights") return model.emergencyChecklists.filter((row) => own(row) && row.notes.trim());
  if (kind === "hr") return model.hrContacts.filter((row) => own(row) && row.writtenByMe === true);
  return null;
}

/** @returns {{ button: string, name: string, title: string, detail: string, control: string, failure: string, reason: string } | null} */
export function supportCopyAction(model, actor, kind, language) {
  const rows = copyRows(model, actor, kind);
  if (!rows) return null;
  const t = (key) => memberSupportCopyT(language, key);
  const button = t("button");
  const title = t(`${kind}.title`);
  return {
    button, name: `${button}: ${title}`, title,
    detail: t(`${kind}.detail`), control: t("control"), failure: t("failure"),
    reason: rows.length ? "" : t(`${kind}.empty`),
  };
}

function required(value) {
  if (!value) throw new Error("Incomplete copy");
  return value;
}

// Only the fresh workspace goes into the document, never a form, label match,
// alert, contact directory or the checklist UI's missing-owner fallback.
/**
 * PDF layout loads only when a copy is made, not with the app shell.
 * @param {import("../../lib/regionalFormats.js").RegionalFormatPreferences | null} regionalFormats
 * @returns {Promise<Uint8Array>}
 */
export async function supportCopyPdf(model, actor, kind, language, timeZone, regionalFormats = null, now = new Date()) {
  const rows = copyRows(model, actor, kind);
  required(rows?.length);
  const lang = language === "es" ? "es" : "en";
  const t = (key, vars) => memberSupportCopyT(lang, key, vars);
  const zone = groupTimeZone(timeZone);
  const format = (options) => regionalDateTimeFormat(lang, { timeZone: zone, ...options }, regionalFormats)
    .format(now).replace(/[\u202F\u00A0]/gu, " ");
  const date = format({ year: "numeric", month: "short", day: "numeric" });
  const time = format({ hour: "numeric", minute: "2-digit" }); // zone-labelled
  const byline = t("made", { name: model.memberDisplayName, date, time, zone: zoneLabel(now, zone) });
  const stamp = (row) => kind === "rights" ? row.updatedAt : row.occurredAt;
  const entries = rows.sort((a, b) => Date.parse(stamp(a)) - Date.parse(stamp(b))).map((row) => {
    const when = required(formatZoneInstant(stamp(row), lang, zone, regionalFormats));
    if (kind === "rights") return [
      t(`scenarios.${row.scenario}`), `${t("updated")}: ${when}`, row.notes,
    ];
    return [
      `${when} · ${t(`channels.${row.channel}`)}`,
      `${t("purpose")}: ${required(row.purpose)}`,
      `${t("outcome")}: ${t(`dispositions.${row.disposition}`)}`,
      ...(row.note ? [`${t("note")}: ${row.note}`] : []),
      ...(row.followUpOn ? [`${t("followUp")}: ${required(formatCalendarDay(row.followUpOn, lang))}`] : []),
    ];
  });
  const { renderTextPdf } = await import("../../lib/pdfPages.js");
  return renderTextPdf({ title: t(`${kind}.title`), heading: model.organizationName, byline, entries, lang });
}
