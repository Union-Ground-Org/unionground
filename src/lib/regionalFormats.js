import { dateTimeFormatCore, localeFor, TWELVE_HOUR_CLOCK } from "./i18n/format.js";

/** @typedef {{ country: string, dateOrder: 'MDY' | 'DMY' | 'YMD', clock: 'h12' | 'h23' }} RegionalFormatPreferences */

/** @param {string} lang @param {RegionalFormatPreferences | null} regionalFormats */
export function regionalLocaleFor(lang, regionalFormats = null) {
  if (regionalFormats && /^[A-Z]{2}$/u.test(regionalFormats.country) && regionalFormats.country !== "US") {
    return `${lang === "es" ? "es" : "en"}-${regionalFormats.country}`;
  }
  return localeFor(lang);
}

/**
 * @param {string} lang
 * @param {Intl.DateTimeFormatOptions} options
 * @param {RegionalFormatPreferences | null} regionalFormats
 * @returns {Pick<Intl.DateTimeFormat, "format">}
 */
export function regionalDateTimeFormat(lang, options, regionalFormats = null) {
  if (!regionalFormats) return dateTimeFormatCore(lang, options);
  const hourCycle = regionalFormats.clock === "h23" ? "h23" : TWELVE_HOUR_CLOCK;
  const formatter = new Intl.DateTimeFormat(regionalLocaleFor(lang, regionalFormats), { ...options, hourCycle });
  const dateOrder = regionalFormats.dateOrder;
  // Preserve the pre-existing Spanish locale for the default US profile.
  if (lang === "es" && regionalFormats.country === "US" && dateOrder === "MDY") return formatter;
  const order = { MDY: ["month", "day", "year"], DMY: ["day", "month", "year"], YMD: ["year", "month", "day"] }[dateOrder];
  if (!order) return formatter;
  return {
    format(value) {
      const localized = formatter.formatToParts(value);
      const fields = localized.filter((part) => order.includes(part.type));
      const byType = new Map(fields.map((part) => [part.type, part.value]));
      const visibleOrder = order.filter((type) => byType.has(type));
      if (fields.length < 2 || fields.every((part, index) => part.type === visibleOrder[index])) return formatter.format(value);
      const ordered = visibleOrder.map((type) => byType.get(type));
      const first = localized.indexOf(fields[0]);
      const last = localized.indexOf(fields.at(-1));
      // Replace the date together with its punctuation. Keep the localized
      // weekday, clock and zone label outside the date.
      const textualMonth = /\p{L}/u.test(byType.get("month") ?? "");
      const date = textualMonth
        ? dateOrder === "MDY" && ordered.length === 3 ? `${ordered[0]} ${ordered[1]}, ${ordered[2]}` : ordered.join(" ")
        : ordered.join(dateOrder === "YMD" ? "-" : "/");
      return [...localized.slice(0, first), { value: date }, ...localized.slice(last + 1)].map((part) => part.value).join("");
    },
  };
}

/** @param {string} lang @param {RegionalFormatPreferences | null} regionalFormats */
export function numberFormat(lang, regionalFormats = null) {
  return new Intl.NumberFormat(regionalLocaleFor(lang, regionalFormats));
}

export const regionalDatePattern = (order) => ({
  MDY: "MM/DD/YYYY", DMY: "DD/MM/YYYY", YMD: "YYYY-MM-DD",
}[order] ?? "MM/DD/YYYY");
