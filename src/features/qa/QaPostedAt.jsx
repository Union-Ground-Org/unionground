import { useLang } from "../../lib/LanguageContext.jsx";
import { usePersonTimeZone } from "../../lib/groupTimeZones.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";

// One date line for the question list, its detail, replies and the officer
// queue. Use the shell's reader clock and regional preferences, not the
// browser's zone. Missing legacy timestamps never become a made-up date.
export function QaPostedAt({ value, lang = "en" }) {
  const timeZone = usePersonTimeZone();
  const { regionalFormats } = useLang();
  const text = formatGroupMoment(value, lang, timeZone, regionalFormats);
  return text ? <time className="qa-posted-at" dateTime={value}>{text}</time> : null;
}
