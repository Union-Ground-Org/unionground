// Filing windows for unpaid wages (agency and court), labor retaliation, and
// fair employment across federal law, all 50 states, and DC.
//
// Uses the case/group IANA time zone (src/lib/zoneTime.js) for day counts and
// reuses the label and date formatting helpers of src/lib/ulpDeadline.js. Any
// period marked null / not_verified stays null and renders as "Check with the
// agency"; nothing is guessed.

import { rpcRefusalKey } from "./rpcErrorText.js";
import { formatUlpDate, ulpDaysLabel } from "./ulpDeadline.js";
import { groupTimeZone, zoneDay } from "./zoneTime.js";

const DAY_MS = 86_400_000;
function utcDayNumber(year, monthIndex, day) {
  return Math.round(Date.UTC(year, monthIndex, day) / DAY_MS);
}

export const WAGE_CLAIM_DEADLINES_SWITCH = "features.cases.wage_claim_deadlines";

export const FILING_RULE_KINDS = Object.freeze([
  "wage_agency",
  "wage_court",
  "labor_retaliation",
  "fair_employment",
]);

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const US_STATE_CODE = /^[A-Z]{2}$/;

export function wageClaimDeadlinesEnabled(configuration) {
  return configuration?.switches?.[WAGE_CLAIM_DEADLINES_SWITCH] === true;
}

// The label casework_upsert_wage_filing_deadlines_for_case gives the statutory
// windows it adds to a case ("NJ filing window: Labor retaliation").
function isFilingWindowDeadline(deadline) {
  return deadline?.kind === "filing" && /^(?:Federal|[A-Z]{2}) filing window: /.test(deadline?.label ?? "");
}

// Union Ground waived this window by itself: its reminder is gone and marked
// expired. A person's own waiver, or Keep waived, clears that mark.
export function waivedByUnionGround(deadline) {
  return deadline?.status === "waived" && isFilingWindowDeadline(deadline) && !deadline.reminder_at && deadline.reminder_disposition === "expired";
}

// Why a schedule was refused, as a catalogue key; the server changes nothing
// when it refuses.
export function filingScheduleFailureKey(error) {
  const code = String(error?.code ?? "");
  if (code === "55000") return "caseworkDeadlines.filingWindows.remindersOff";
  if (code === "P0002") return "caseworkDeadlines.filingWindows.remindersCaseGone";
  return rpcRefusalKey(error, "caseworkDeadlines.filingWindows.remindersFailed");
}

// Mirrors private.casework_filing_window_kinds(text) in Postgres so web,
// mobile, and server agree on which case types and shared wage log entries
// receive federal and state filing windows.
export function matchingFilingRuleKinds(kind, { retaliationFlagged = false, shared = true } = {}) {
  const out = new Set();
  if (shared !== false) {
    const normalized = String(kind ?? "").trim().toLowerCase();
    if (normalized) {
      const isRetaliationKind =
        normalized === "retaliation"
        || normalized === "represalia"
        || normalized === "represalias"
        || normalized === "account shut off"
        || normalized === "account_shut_off"
        || normalized === "deactivation"
        || normalized === "cuenta desactivada"
        || normalized === "legal threat"
        || normalized === "legal_threat"
        || normalized === "amenaza legal"
        || normalized.includes("retaliat")
        || normalized.includes("represal")
        || normalized.includes("shut off")
        || normalized.includes("shut_off")
        || normalized.includes("deactivat")
        || normalized.includes("desactiv")
        || normalized.includes("legal threat")
        || normalized.includes("legal_threat")
        || normalized.includes("amenaza legal");

      const isWageKind =
        normalized === "pay"
        || normalized === "wage"
        || normalized === "wages"
        || normalized === "unpaid_wage"
        || normalized === "unpaid wages"
        || normalized === "pay_offer"
        || normalized === "pay_discrepancy"
        || normalized === "deduction"
        || normalized === "overtime"
        || normalized === "salario"
        || normalized === "salarios"
        || normalized === "pago"
        || normalized.includes("wage")
        || normalized.includes("pay")
        || normalized.includes("salario");

      if (isRetaliationKind) {
        out.add("labor_retaliation");
        out.add("fair_employment");
        out.add("wage_agency");
        out.add("wage_court");
      } else if (isWageKind) {
        out.add("wage_agency");
        out.add("wage_court");
      }
    }
  }
  if (retaliationFlagged) {
    out.add("labor_retaliation");
    out.add("fair_employment");
  }
  return ["labor_retaliation", "wage_agency", "wage_court", "fair_employment"].filter((k) => out.has(k));
}

// Mirrors PostgreSQL date + make_interval(days/months/years => value), clamping
// month/year additions to the last day of shorter months (e.g. Aug 31 + 6m -> Feb 28/29).
export function addCalendarPeriod(isoDate, period) {
  const match = typeof isoDate === "string" ? ISO_DATE.exec(isoDate) : null;
  if (!match || !period || !Number.isInteger(period.value) || period.value < 1) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);

  if (period.unit === "day") {
    const dt = new Date(Date.UTC(year, monthIndex, day + period.value));
    return dt.toISOString().slice(0, 10); // utc-day: pure civil date built at UTC midnight, not an instant's day
  }
  if (period.unit === "month") {
    const first = new Date(Date.UTC(year, monthIndex + period.value, 1));
    const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    first.setUTCDate(Math.min(day, lastDay));
    return first.toISOString().slice(0, 10); // utc-day: pure civil date built at UTC midnight, not an instant's day
  }
  if (period.unit === "year") {
    const first = new Date(Date.UTC(year + period.value, monthIndex, 1));
    const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    first.setUTCDate(Math.min(day, lastDay));
    return first.toISOString().slice(0, 10); // utc-day: pure civil date built at UTC midnight, not an instant's day
  }
  return null;
}

export { formatFilingPeriod } from "./i18n/filingPeriod.js";

export function normalizeStateCode(value) {
  if (typeof value !== "string") return null;
  const clean = value.trim().toUpperCase();
  if (!US_STATE_CODE.test(clean) || clean === "US") return null;
  return clean;
}

export function stateOptionsFromJurisdictions(jurisdictions) {
  if (!Array.isArray(jurisdictions)) return [];
  return jurisdictions
    .filter((row) => row?.country === "US" && typeof row.subdivision === "string" && US_STATE_CODE.test(row.subdivision))
    .map((row) => ({ code: row.subdivision, name: row.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

// Pure local resolver over data/reference/labor-rights/filing-jurisdictions.json
// for previews, tests, and shared wage log entries when paired with server state.
export function resolveLocalFilingWindows({
  jurisdictions,
  kind,
  incidentOn,
  state = null,
  retaliationFlagged = false,
  shared = true,
}) {
  const kinds = matchingFilingRuleKinds(kind, { retaliationFlagged, shared });
  if (!kinds.length || !Array.isArray(jurisdictions)) return [];
  const stateCode = normalizeStateCode(state);
  const targets = [
    jurisdictions.find((row) => row?.country === "US" && row?.subdivision === null),
    ...(stateCode ? [jurisdictions.find((row) => row?.country === "US" && row?.subdivision === stateCode)] : []),
  ].filter(Boolean);

  const out = [];
  for (const place of targets) {
    const jurisdiction = place.subdivision ?? "US";
    for (const ruleKind of kinds) {
      const rule = place.rules?.find((candidate) => candidate.kind === ruleKind);
      if (!rule) continue;
      const verificationStatus = rule.verification_status ?? (rule.period ? "verified" : "not_verified");
      const isVerified = verificationStatus === "verified" && rule.provenance?.capture?.method !== "authored";
      const period = isVerified ? (rule.period ?? null) : null;
      const extendedPeriod = isVerified ? (rule.extended_period ?? rule.willful_period ?? null) : null;
      const extendedPeriodKind = extendedPeriod
        ? (rule.extended_period_kind ?? (ruleKind === "fair_employment" ? "deferral_agency" : "willful"))
        : null;
      out.push({
        jurisdiction,
        jurisdictionName: place.name,
        ruleKind,
        periodValue: period?.value ?? null,
        periodUnit: period?.unit ?? null,
        extendedPeriodValue: extendedPeriod?.value ?? null,
        extendedPeriodUnit: extendedPeriod?.unit ?? null,
        extendedPeriodKind,
        deadline: period && incidentOn ? addCalendarPeriod(incidentOn, period) : null,
        extendedDeadline: extendedPeriod && incidentOn ? addCalendarPeriod(incidentOn, extendedPeriod) : null,
        agencyName: rule.agency ?? null,
        statute: rule.statute ?? null,
        verificationStatus: isVerified ? "verified" : (verificationStatus === "verified" ? "not_verified" : verificationStatus),
        en: rule.en,
        es: rule.es,
        provenance: rule.provenance ?? null,
      });
    }
  }
  return out;
}

export function filingWindowDaysLeft(deadline, now = new Date(), timeZone = null) {
  const match = typeof deadline === "string" ? ISO_DATE.exec(deadline) : null;
  if (!match) return null;
  const todayIso = zoneDay(now, groupTimeZone(timeZone));
  const todayMatch = ISO_DATE.exec(todayIso ?? "");
  if (!todayMatch) return null;
  const due = utcDayNumber(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = utcDayNumber(Number(todayMatch[1]), Number(todayMatch[2]) - 1, Number(todayMatch[3]));
  return due - today;
}

export function filingWindowSeverity(deadline, { warningDays = 30, criticalDays = 7 } = {}, now = new Date(), timeZone = null) {
  const days = filingWindowDaysLeft(deadline, now, timeZone);
  if (days == null) return null;
  const warning = Number.isInteger(warningDays) && warningDays > 0 ? warningDays : 30;
  const critical = Math.min(Number.isInteger(criticalDays) && criticalDays > 0 ? criticalDays : 7, warning);
  if (days < 0) return "passed";
  if (days <= critical) return "critical";
  if (days <= warning) return "warning";
  return "scheduled";
}

export function filingWindowDaysLabel(t, days, options) {
  return ulpDaysLabel(t, days, options);
}

export function formatFilingDate(isoDate, locale) {
  return formatUlpDate(isoDate, locale);
}
