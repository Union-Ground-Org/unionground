// The two member notices about an unfair labor practice filing date
// (casework.ulp.member_warning and casework.ulp.member_urgent). The stored date
// can be counted from the day the case was opened, so the real deadline can be
// earlier, or over. Whatever the database wrote, the reader is told to check the
// date now. Shared by the website and the phone apps.
/** @type {{ en: [string, string], es: [string, string] }} */
export const FILING_DATE_NOTICE = {
  en: ["Check your filing date now", "The date in the issue is an estimate and the actual deadline may be earlier."],
  es: ["Revisa ahora tu fecha de presentación", "La fecha en el asunto es una estimación y el plazo real puede vencer antes."],
};

// The words private.notification_copy stored until. Rows already sent keep them.
export const FILING_DATE_WARNING_BEFORE = [
  ["A legal filing deadline on your case is approaching", "Open your case to see the date, and talk with your steward before it passes."],
  ["Se acerca un plazo legal de presentación en tu caso", "Abre tu caso para ver la fecha y habla con tu representante antes de que venza."],
];
export const FILING_DATE_URGENT_BEFORE = [
  ["A legal filing deadline on your case is days away", "Contact your steward now. Open your case to see the date."],
  ["Faltan pocos días para un plazo legal en tu caso", "Comunícate con tu representante ahora. Abre tu caso para ver la fecha."],
];
const STORED = [...Object.values(FILING_DATE_NOTICE), ...FILING_DATE_WARNING_BEFORE, ...FILING_DATE_URGENT_BEFORE];

/** The title and body for the reader, or null when this is not one of those notices exactly as stored. */
export function filingDateNotice(kind, title, body, lang) {
  if (kind !== "deadlines" || !STORED.some((pair) => pair[0] === title && pair[1] === body)) return null;
  const [shownTitle, shownBody] = FILING_DATE_NOTICE[lang === "es" ? "es" : "en"];
  return { title: shownTitle, body: shownBody };
}
