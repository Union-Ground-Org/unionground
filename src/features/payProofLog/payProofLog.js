// Shared domain constants, validation and formatting for the Pay and proof
// evidence log.
// Imported by both web (src/features/payProofLog/) and native (apps/mobile/).

import { languageFromTag } from "../../lib/languages.js";
import { caseTypeChoices } from "../../lib/caseTypes.js";
import { groupTimeZone, zoneDay } from "../../lib/zoneTime.js";
import { provesRefusal } from "../../lib/memberApiError.js";

const PAY_PROOF_LOG_SWITCH = "features.rights.pay_and_proof_log";

export const PAY_PROOF_ENTRY_KINDS = Object.freeze([
  "hours",
  "pay_offer",
  "pay_stub",
  "photo",
  "witness",
  "incident",
  "other",
]);

// Only structured pay records identify a topic. Let the member choose for
// other evidence; never classify private titles, notes or attachments.
export function filingCategoryForEntryKind(kind) {
  return kind === "hours" || kind === "pay_offer" || kind === "pay_stub" ? "wages" : null;
}

// The types the "open a new case" picker offers: the organization's active
// case types (the starters until its catalog loads). "Account shut off" and
// "Legal threat" stay hidden while features.cases.shut_off_and_legal_threat is
// off or held.
/**
 * @param {ReadonlyArray<{ key: string, labelEn: string, labelEs: string, active: boolean }> | null | undefined} catalog
 * @param {boolean} [shutOffAndLegalThreatEnabled]
 * @returns {string[]}
 */
export function payProofCaseTypeChoices(catalog, shutOffAndLegalThreatEnabled = false) {
  return caseTypeChoices(catalog, { shutOffAndLegalThreatEnabled: shutOffAndLegalThreatEnabled === true });
}

// The type a new case starts on, and the type actually sent: a draft type the
// picker no longer offers (retired, or held again) falls back to Pay, or to
// the first offered type when the organization has retired Pay.
/**
 * @param {readonly string[]} choices
 * @param {string} [draftType]
 * @returns {string}
 */
export function payProofCaseType(choices, draftType = "") {
  if (draftType && choices.includes(draftType)) return draftType;
  return choices.includes("Pay") ? "Pay" : (choices[0] ?? "Pay");
}

export { CASE_READABLE_AUDIENCE_ROLES, formatCaseReadableAudienceList } from "../../lib/i18n/caseReadableAudience.js";

export const PAY_PROOF_LIMITS = Object.freeze({
  titleMin: 1,
  titleMax: 200,
  notesMax: 4000,
  facilityMax: 200,
  roleMax: 120,
  agencyMax: 160,
  witnessNameMax: 160,
  witnessContactMax: 200,
  hoursMin: 0.01,
  hoursMax: 24,
  rateCentsMin: 1,
  rateCentsMax: 10_000_000,
  maxFilesPerEntry: 10,
  maxFileBytes: 10 * 1024 * 1024,
});

function hasSingleLineControl(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function hasMultilineControl(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if ((code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) return true;
  }
  return false;
}
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const TIME_HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/u;
const CURRENCY_CODE = /^[A-Z]{3}$/u;

export function payProofLogEnabled(configuration) {
  return configuration?.switches?.[PAY_PROOF_LOG_SWITCH] === true;
}

function isValidCalendarDay(value) {
  if (typeof value !== "string" || !ISO_DATE.test(value.trim())) return false;
  const [year, month, day] = value.trim().split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

function nextCalendarDay(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  const y = String(next.getUTCFullYear()).padStart(4, "0");
  const m = String(next.getUTCMonth() + 1).padStart(2, "0");
  const d = String(next.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function localCalendarDay(instant, timeZone) {
  return zoneDay(instant, groupTimeZone(timeZone));
}

function parseHourlyRateToCents(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim().replace(/^\$/u, "").replace(/,/gu, "");
  if (!/^\d+(?:\.\d{1,2})?$/u.test(text)) return null;
  const [dollars, frac = ""] = text.split(".");
  const cents = Number(dollars) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents < PAY_PROOF_LIMITS.rateCentsMin || cents > PAY_PROOF_LIMITS.rateCentsMax) {
    return null;
  }
  return cents;
}

export function formatHourlyRateCents(rateCents, currency = "USD", lang = "en") {
  if (!Number.isInteger(rateCents) || rateCents < 1) return "";
  const amount = rateCents / 100;
  const code = typeof currency === "string" && CURRENCY_CODE.test(currency.toUpperCase()) ? currency.toUpperCase() : "USD";
  const locale = `${languageFromTag(lang)}-US`;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency: code }).format(amount);
  } catch { // swallow-ok: fallback formatting if currency code is unsupported in a minimal runtime
    return `${code} ${amount.toFixed(2)}`;
  }
}

function parseHoursWorked(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const text = String(raw).trim();
  if (!/^\d+(?:\.\d{1,2})?$/u.test(text)) return NaN;
  const value = Number(text);
  if (!Number.isFinite(value) || value < PAY_PROOF_LIMITS.hoursMin || value > PAY_PROOF_LIMITS.hoursMax) return NaN;
  return Math.round(value * 100) / 100;
}

/**
 * Validate a member's draft before submission. Returns `{ ok, errors, payload }`
 * where `errors` maps field names to translation key tokens so every screen
 * names which field was refused and why in plain words.
 *
 * @param {Record<string, unknown>} draft
 * @param {{ resolveZonedDateTime?: (localValue: string) => string | null, timeZone?: string | null, now?: Date }} [options]
 */
export function validateEvidenceLogDraft(draft, { resolveZonedDateTime = undefined, timeZone = null, now = new Date() } = {}) {
  const errors = {};
  const todayLocal = localCalendarDay(now, timeZone);
  const kind = String(draft?.entryKind ?? "").trim();
  if (!PAY_PROOF_ENTRY_KINDS.includes(kind)) {
    errors.entryKind = "invalidKind";
  }

  const title = String(draft?.title ?? "").trim();
  if (!title) {
    errors.title = "titleRequired";
  } else if (title.length > PAY_PROOF_LIMITS.titleMax || hasSingleLineControl(title)) {
    errors.title = "titleTooLong";
  }

  const notesRaw = String(draft?.notes ?? "").trim();
  if (notesRaw.length > PAY_PROOF_LIMITS.notesMax || hasMultilineControl(notesRaw)) {
    errors.notes = "notesTooLong";
  }

  let hoursWorked = null;
  let workDate = null;
  if (kind === "hours") {
    const parsedHours = parseHoursWorked(draft?.hoursWorked);
    if (Number.isNaN(parsedHours)) {
      errors.hoursWorked = "hoursInvalid";
    } else if (parsedHours !== null) {
      hoursWorked = parsedHours;
    }
    const workDateRaw = String(draft?.workDate ?? "").trim();
    if (workDateRaw) {
      if (!isValidCalendarDay(workDateRaw)) errors.workDate = "dateInvalid";
      else if (todayLocal && workDateRaw > todayLocal) errors.workDate = "dateInFuture";
      else workDate = workDateRaw;
    }
  }

  let payOfferFacility = null;
  let payOfferShiftDate = null;
  let payOfferShiftStart = null;
  let payOfferShiftEnd = null;
  let payOfferRole = null;
  let payOfferRateCents = null;
  let payOfferCurrency = null;
  let payOfferAgency = null;

  if (kind === "pay_offer") {
    const facility = String(draft?.payOfferFacility ?? "").trim();
    if (!facility) errors.payOfferFacility = "facilityRequired";
    else if (facility.length > PAY_PROOF_LIMITS.facilityMax || hasSingleLineControl(facility)) {
      errors.payOfferFacility = "facilityTooLong";
    } else payOfferFacility = facility;

    const shiftDate = String(draft?.payOfferShiftDate ?? "").trim();
    if (!shiftDate) errors.payOfferShiftDate = "shiftDateRequired";
    else if (!isValidCalendarDay(shiftDate)) errors.payOfferShiftDate = "dateInvalid";
    else payOfferShiftDate = shiftDate;

    const startTime = String(draft?.payOfferShiftStartTime ?? "").trim();
    const endTime = String(draft?.payOfferShiftEndTime ?? "").trim();
    if (startTime && !TIME_HH_MM.test(startTime)) {
      errors.payOfferShiftStartTime = "timeInvalid";
    }
    if (endTime && !TIME_HH_MM.test(endTime)) {
      errors.payOfferShiftEndTime = "timeInvalid";
    }
    if (!errors.payOfferShiftDate && !errors.payOfferShiftStartTime && !errors.payOfferShiftEndTime && payOfferShiftDate) {
      if (startTime && typeof resolveZonedDateTime === "function") {
        payOfferShiftStart = resolveZonedDateTime(`${payOfferShiftDate}T${startTime}`);
        if (!payOfferShiftStart) errors.payOfferShiftStartTime = "timeInvalid";
      }
      if (endTime && typeof resolveZonedDateTime === "function") {
        if (startTime && endTime === startTime) {
          errors.payOfferShiftEndTime = "shiftEndBeforeStart";
        } else {
          let resolvedEnd = resolveZonedDateTime(`${payOfferShiftDate}T${endTime}`);
          if (payOfferShiftStart && resolvedEnd && new Date(resolvedEnd).getTime() <= new Date(payOfferShiftStart).getTime()) {
            // Overnight shift (for example 19:00 to 07:00) ends on the following calendar day.
            resolvedEnd = resolveZonedDateTime(`${nextCalendarDay(payOfferShiftDate)}T${endTime}`);
          }
          if (!resolvedEnd) {
            errors.payOfferShiftEndTime = "timeInvalid";
          } else if (payOfferShiftStart && new Date(resolvedEnd).getTime() <= new Date(payOfferShiftStart).getTime()) {
            errors.payOfferShiftEndTime = "shiftEndBeforeStart";
          } else {
            payOfferShiftEnd = resolvedEnd;
          }
        }
      }
    }

    const role = String(draft?.payOfferRole ?? "").trim();
    if (!role) errors.payOfferRole = "roleRequired";
    else if (role.length > PAY_PROOF_LIMITS.roleMax || hasSingleLineControl(role)) {
      errors.payOfferRole = "roleTooLong";
    } else payOfferRole = role;

    const rateCents = parseHourlyRateToCents(draft?.payOfferRate);
    if (rateCents === null) errors.payOfferRate = "rateInvalid";
    else payOfferRateCents = rateCents;

    const currency = String(draft?.payOfferCurrency ?? "USD").trim().toUpperCase() || "USD";
    if (!CURRENCY_CODE.test(currency)) errors.payOfferCurrency = "currencyInvalid";
    else payOfferCurrency = currency;

    const agency = String(draft?.payOfferAgency ?? "").trim();
    if (!agency) errors.payOfferAgency = "agencyRequired";
    else if (agency.length > PAY_PROOF_LIMITS.agencyMax || hasSingleLineControl(agency)) {
      errors.payOfferAgency = "agencyTooLong";
    } else payOfferAgency = agency;
  }

  let witnessName = null;
  let witnessContact = null;
  if (kind === "witness") {
    const wName = String(draft?.witnessName ?? "").trim();
    if (wName.length > PAY_PROOF_LIMITS.witnessNameMax || hasSingleLineControl(wName)) {
      errors.witnessName = "witnessNameTooLong";
    } else if (wName) witnessName = wName;

    const wContact = String(draft?.witnessContact ?? "").trim();
    if (wContact.length > PAY_PROOF_LIMITS.witnessContactMax || hasSingleLineControl(wContact)) {
      errors.witnessContact = "witnessContactTooLong";
    } else if (wContact) witnessContact = wContact;
  }

  let occurredAt = null;
  if (draft?.occurredAt) {
    const occDay = localCalendarDay(draft.occurredAt, timeZone);
    if (!occDay) errors.occurredAt = "dateInvalid";
    else if (todayLocal && occDay > todayLocal) errors.occurredAt = "dateInFuture";
    else occurredAt = draft.occurredAt;
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors, payload: null };
  }

  return {
    ok: true,
    errors: {},
    payload: {
      p_entry_kind: kind,
      p_title: title,
      p_notes: notesRaw || null,
      p_occurred_at: occurredAt,
      p_hours_worked: hoursWorked,
      p_work_date: workDate,
      p_pay_offer_facility: payOfferFacility,
      p_pay_offer_shift_date: payOfferShiftDate,
      p_pay_offer_shift_start: payOfferShiftStart,
      p_pay_offer_shift_end: payOfferShiftEnd,
      p_pay_offer_role: payOfferRole,
      p_pay_offer_rate_cents: payOfferRateCents,
      p_pay_offer_currency: payOfferCurrency,
      p_pay_offer_agency: payOfferAgency,
      p_witness_name: witnessName,
      p_witness_contact: witnessContact,
    },
  };
}

// A new entry carries a request key that belongs to exactly its words,
// so an entry sent again after a lost answer is stored once. Other words take
// their own key, and words that come back find theirs again. The draft keeps the
// tries that were not confirmed, beside what was typed, until an entry is saved.
/** @type {Readonly<{ requests: string }>} */
export const NO_ENTRY_REQUEST = Object.freeze({ requests: "" });

/** @param {{ requests: string }} draft
 * @returns {Record<string, { key: string }>} */
const triesOf = (draft) => (draft.requests ? JSON.parse(draft.requests) : {});
/** @param {Record<string, { key: string }>} tries
 * @returns {string} */
const requestsOf = (tries) => (Object.keys(tries).length ? JSON.stringify(tries) : "");

/** The key for these words, and the tries the draft then remembers.
 * @param {{ requests: string }} draft
 * @param {unknown} payload
 * @param {() => string} newKey */
export function entryRequest(draft, payload, newKey) {
  const words = JSON.stringify(payload), tries = triesOf(draft), known = tries[words];
  const requests = requestsOf(known ? tries : { ...tries, [words]: { key: newKey() } });
  return { again: Boolean(known), words, requestKey: triesOf({ requests })[words].key, requests };
}

// Keys whose words also went out without them and may be stored: no later key
// can find that entry. Kept here and not in the form, because the answer can
// come after the person edited the words or left the page. A draft lives no
// longer than this page either.
const keylessTries = new Set();

/** What a failed try leaves behind. `safe` says that sending the same words
 * again cannot store a second entry; `check` that an earlier try of them went
 * without its key and may be stored. A key whose entry was deleted since, or
 * holds other words, is spent.
 * @param {{ requests: string }} sent
 * @param {string} words
 * @param {any} error */
export function entryTryFailed(sent, words, error) {
  const tries = triesOf(sent), check = keylessTries.has(tries[words]?.key);
  if (/^(?:entry unavailable|request key already used)/.test(String(error?.message ?? ""))) delete tries[words];
  return { safe: error?.withoutKey === false && !check, check, requests: requestsOf(tries) };
}

/** A database without the key answers PGRST202, having stored nothing; the
 * entry then goes without one. `withoutKey` says that sending it again could
 * store a second entry.
 * @template {{ error: { code?: string, message?: string } | null, status?: number }} R
 * @param {(sent: Record<string, unknown>) => PromiseLike<R>} call
 * @param {Record<string, unknown>} payload
 * @param {string | null} requestKey
 * @returns {Promise<R & { withoutKey: boolean }>} */
export async function sendEntryOnce(call, payload, requestKey) {
  /** @param {Record<string, unknown>} sent
   * @param {boolean} withoutKey */
  const send = async (sent, withoutKey) => {
    try { return { ...await call(sent), withoutKey }; } catch (error) { throw Object.assign(error, { withoutKey }); }
  };
  if (!requestKey) return send(payload, true);
  const keyed = await send({ ...payload, p_request_key: requestKey }, false);
  if (keyed.error?.code !== "PGRST202") return keyed;
  const earlier = keylessTries.has(requestKey);
  keylessTries.add(requestKey);
  const plain = await send(payload, true);
  // Saved, or refused for certain: this try leaves nothing open. An earlier one may.
  const settled = !plain.error || (provesRefusal(plain.error.code) && plain.status !== 0 && !(plain.status >= 500));
  if (settled && !earlier) keylessTries.delete(requestKey);
  return plain;
}
