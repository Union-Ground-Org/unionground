// ULP filing deadline helpers.
//
// The server computes the deadline (incident date + organization window) and
// returns it as an ISO date. Compare that day with today in the flag's
// stored zone, which can differ from the case's current clock.
// Without a zone this browser can read there is no count.
// Old app thresholds (load-member-home.ts:354/362): warn at <= 30 days,
// critical at <= 7 days; the organization's limits arrive with each summary.

import { memberUlpFields } from "./memberFilingSource.js";
import { addDays, isTimeZone } from "./zoneTime.js";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Whose clock counts a member's filing date: the one stored with the
// date. It is the winning flag's own when the server names it, else the case's
// (member_cases.time_zone, the case's group on the day its dates were set). A
// person in two groups never chooses it, and neither does their browser or
// phone. Null when none is stored or this browser cannot read it: never Eastern
// or UTC instead, because either can be a day off.
/** @param {"ulp" | "safety"} kind @returns {string | null} */
export function filingTimeZone(item, kind) {
  const zone = item?.[`${kind}TimeZone`] || item?.timeZone || item?.time_zone;
  return isTimeZone(zone) ? zone : null;
}

// The zones of the two winning dates, once the summary names them.
/** @returns {{ ulpTimeZone?: string, safetyTimeZone?: string }} */
function filingZones(row) {
  return Object.fromEntries(["ulpTimeZone", "safetyTimeZone"]
    .filter((key) => typeof row?.[key] === "string" && row[key]).map((key) => [key, row[key]]));
}

// The pinned member case summary fields for lane L4: every case carries
// ulpDeadline (ISO date or null) and retaliationFlagged (boolean). A case the
// summary does not mention has no open or confirmed flag.
export function mergeCaseUlpSummary(cases, summary) {
  const rows = Array.isArray(summary) ? summary : [];
  const byCase = new Map();
  for (const row of rows) {
    if (row && typeof row.caseId === "string") byCase.set(row.caseId, row);
  }
  return (Array.isArray(cases) ? cases : []).map((given) => {
    const row = byCase.get(given?.id);
    // A dismissed incident is absent from the next answer, as are retired clocks.
    const { ulpTimeZone: _ulpZone, safetyTimeZone: _safetyZone, safetyReferralNeeded: _referral, ...item } = given ?? {};
    // ulpSource is the provenance
    // record of the law behind the reported deadline, or null (organization
    // window). An unreadable record withholds that date for a retry.
    const filing = memberUlpFields(row);
    return {
      ...item,
      ...filing,
      ulpUnavailable: filing.ulpSourceUnavailable,
      retaliationFlagged: row?.retaliationFlagged === true,
      stewardNotified: row?.stewardNotified === true,
      ulpWarningDays: Number.isInteger(row?.ulpWarningDays) ? row.ulpWarningDays : 30,
      ulpCriticalDays: Number.isInteger(row?.ulpCriticalDays) ? row.ulpCriticalDays : 7,
      // Present only for a case with a safety or health retaliation flag.
      safetyFiling: caseSafetyFiling(row),
      ...(row?.safetyReferralNeeded === true ? { safetyReferralNeeded: true } : {}),
      ...filingZones(row),
    };
  });
}

// Where a safety or health retaliation complaint is filed: osha_11c (federal
// OSHA, private sector), ma_dls (Massachusetts DLS, public sector) or unknown.
const SAFETY_ROUTES = ["osha_11c", "ma_dls", "unknown"];

export function safetyRoute(value) {
  return SAFETY_ROUTES.includes(value) ? value : "unknown";
}

// Both offices count the 30 days from the day the employer told the
// worker. A date is one to show only beside that day (`toldOn`), when it is the
// 30th calendar day after it, and with a known office. Two dates that do not
// agree leave no way to tell which is wrong, so neither makes an estimate. A server that does not send the day yet counted its date from the
// incident, so that date is never read. The server sends a date still ahead in
// `safetyDeadline` and one behind in `safetyDateBehind`.
const SAFETY_FILING_DAYS = 30;
/** @typedef {{ office: "osha_11c" | "ma_dls" | "unknown", toldOn: string | null, date: string | null }} SafetyFiling */
/** @returns {SafetyFiling} */
function filingOf(source, route) {
  // Counted for one office while the organization has another now: neither is sure.
  const office = source.safetyReason === "agency_changed" ? "unknown"
    : [source.safetyAgency, route].map(safetyRoute).find((value) => value !== "unknown") ?? "unknown";
  const toldOn = realDay(source.toldOn);
  const date = realDay(source.safetyDeadline) ?? realDay(source.safetyDateBehind);
  const counted = toldOn !== null && office !== "unknown" && date === addDays(toldOn, SAFETY_FILING_DAYS);
  return { office, toldOn, date: counted ? date : null };
}

function realDay(value) {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return null;
  const at = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(value) ? value : null;
}

// Null for a case without an open safety flag. The server names a flag without
// a date by the route "unknown".
/** @param {Record<string, any> | null | undefined} row @returns {SafetyFiling | null} */
function caseSafetyFiling(row) {
  const flagged = Boolean(row) && (typeof row.safetyDeadline === "string" || row.safetyRoute === "unknown" || typeof row.safetyReason === "string");
  return flagged ? filingOf(row, row.safetyRoute) : null;
}

// One flag as staff read it; `route` is the office of the case's organization.
export function flagSafetyFiling(flag, route) {
  return flag?.protectedActivityCategory === "safety_health" || typeof flag?.safetyDeadline === "string" ? filingOf(flag, route) : null;
}

export function safetyText(t, locale, filing, state, { staff = false } = {}) {
  return t(`caseworkUlp.${staff ? "safetyStaff" : "safetyMember"}.${state}`, {
    office: filing.office === "unknown" ? "" : t(`caseworkUlp.safetyOffice.${filing.office}`), date: formatUlpDate(filing.date, locale), told: formatUlpDate(filing.toldOn, locale),
  }).replaceAll(" a el ", " al "); // Spanish joins "a" and the office's own "el".
}

export function ulpDaysLabel(t, days, { staff = false } = {}) {
  if (days == null) return "";
  if (days < 0) return t(staff ? "caseworkUlp.staffPassed" : "caseworkUlp.passed");
  if (days === 0) return t("caseworkUlp.dueToday");
  if (days === 1) return t("caseworkUlp.dayLeft");
  return t("caseworkUlp.daysLeft", { count: days });
}

// Render an ISO date as a calendar date in the viewer's locale without letting
// the time zone shift it by a day.
export function formatUlpDate(isoDate, locale) {
  const match = typeof isoDate === "string" ? ISO_DATE.exec(isoDate) : null;
  if (!match) return "";
  const value = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }).format(value);
}
