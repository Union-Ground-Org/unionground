// Case history stores app-authored steps ("Step 2", "Intake"), timestamps,
// closed vocabularies, and structured assessment values beside staff-authored
// prose. Render the structured ones as localized copy. Leave prose verbatim.
// Steps are named by the one shared rule in caseStepName.js.

import { formatCaseworkOutcome } from "./caseworkApi.js";
import { localeFor } from "./i18n/format.js";
import { formatGroupMoment } from "./i18n/zonedDates.js";
import { catalogue } from "./i18n.js";
import { caseStepLabel, historyStepLabel } from "./caseStepName.js";
import { managementCategoryMessageKey } from "./configurableThresholds.js";
import "./i18n/features/caseNotesStrings.js";

export { caseStepLabel };

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DEPTH = 3;
const FACTOR_ORDER = Object.freeze(["facts", "documentation", "timeliness", "contract_support", "witnesses"]);
const DATE_FIELDS = new Set(["deadline", "incident_date"]);
const ENUM_FIELDS = new Set(["status", "filing_status", "kind", "band", "severity", "recurrence", "target_kind"]);
// An alert's kind and severity have their words where alerts are written.
const ALERT_WORDS = Object.freeze({ kind: "caseMacros.alert", severity: "caseMacros.severity" });
const ACTOR_REFERENCE_FIELDS = new Set([
  "acknowledged_by", "analyzed_by", "completed_by", "created_by", "decided_by",
  "granted_by", "requested_by", "restricted_by", "reviewed_by", "revoked_by", "transitioned_by",
]);

export function isHistoryIdentifierField(key) {
  return /(?:^|_)ids?$/i.test(key) || /[a-z0-9]Ids?$/.test(key) || ACTOR_REFERENCE_FIELDS.has(key);
}

function catalogueValue(key, t) {
  return Object.hasOwn(catalogue.en, key) ? t(key) : "";
}

function joinReadable(parts, lang) {
  const items = parts.filter((part) => part != null && part !== "");
  if (items.length === 0) return "";
  return new Intl.ListFormat(localeFor(lang), { style: "long", type: "conjunction" }).format(items);
}

function formatDateOnly(value, lang) {
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(localeFor(lang), { dateStyle: "medium" }).format(date);
}

function isTimestampKey(key) {
  return key === "deadline" || key.endsWith("_at");
}

function isPlainObject(item) {
  return item !== null && typeof item === "object" && !Array.isArray(item);
}

function orderedKeys(item, preferred) {
  const preferredSet = new Set(preferred);
  return [
    ...preferred.filter((key) => Object.hasOwn(item, key)),
    ...Object.keys(item).filter((key) => !preferredSet.has(key)),
  ];
}

export function historyFieldLabel(key, t) {
  const known = `caseHistory.field.${key}`;
  return t(Object.hasOwn(catalogue.en, known) ? known : "caseHistory.structured");
}

function formatPair(label, value, t) {
  return t("caseHistory.value.pair", { label, value });
}

function formatList(item, context) {
  const parts = item.map((entry) => {
    if (context.key === "recommendations" && typeof entry === "string") {
      return catalogueValue(`caseHistory.value.recommendation.${entry}`, context.t) || entry;
    }
    return formatHistoryValue(entry, { ...context, depth: context.depth + 1 });
  });
  return joinReadable(parts, context.lang) || context.t("caseHistory.none");
}

function formatObject(item, context) {
  if (context.depth >= MAX_DEPTH) return context.t("caseHistory.structured");
  const inputs = context.key === "inputs";
  const allKeys = inputs ? orderedKeys(item, FACTOR_ORDER) : Object.keys(item);
  const visibleKeys = allKeys.filter((key) => !isHistoryIdentifierField(key));
  if (allKeys.length > 0 && visibleKeys.length === 0) return context.t("caseHistory.structured");
  const parts = visibleKeys.map((key) => {
    const factor = inputs ? catalogueValue(`caseHistory.value.factor.${key}`, context.t) : "";
    const label = factor || historyFieldLabel(key, context.t);
    return formatPair(label, formatHistoryValue(item[key], { ...context, key, depth: context.depth + 1 }), context.t);
  });
  return joinReadable(parts, context.lang) || context.t("caseHistory.none");
}

// The moment on the given group clock with its zone named; without one, the
// default group clock.
export function formatHistoryTimestamp(value, lang, timeZone) {
  const date = new Date(value || "");
  const text = formatGroupMoment(date, lang, timeZone);
  return text ? { dateTime: date.toISOString(), text } : null;
}

export function formatHistoryValue(item, context) {
  const { key = "", t, lang } = context;
  const depth = context.depth ?? 0;
  if (item == null || item === "") return key === "outcome" ? "" : t("caseHistory.unset");
  if (key === "step" || key === "from_step" || key === "to_step") return historyStepLabel(item, t, context.stepNames, context.at);
  if (DATE_FIELDS.has(key) && typeof item === "string" && DATE_ONLY.test(item)) {
    return formatDateOnly(item, lang) || String(item);
  }
  if (isTimestampKey(key) && (typeof item === "string" || item instanceof Date)) {
    const formatted = formatGroupMoment(item, lang, context.timeZone);
    if (formatted) return formatted;
  }
  if (typeof item === "boolean") return t(item ? "caseHistory.yes" : "caseHistory.no");
  if (typeof item === "number") return Number.isFinite(item) ? new Intl.NumberFormat(localeFor(lang)).format(item) : t("caseHistory.unset");
  if (Array.isArray(item)) return depth >= MAX_DEPTH ? t("caseHistory.structured") : formatList(item, { ...context, depth });
  if (isPlainObject(item)) return formatObject(item, { ...context, depth });
  if (key === "outcome") {
    return item === "procedure_migration" ? t("caseNotes.procedureMigration") : formatCaseworkOutcome(item, t);
  }
  if (key === "kind" && item === "procedure") return t("caseNotes.kind.procedure");
  if (key === "category") return catalogueValue(managementCategoryMessageKey(item), t) || String(item);
  if (ENUM_FIELDS.has(key)) {
    const named = catalogueValue(`caseHistory.value.${key}.${String(item)}`, t) || (ALERT_WORDS[key] ? catalogueValue(`${ALERT_WORDS[key]}.${String(item)}`, t) : "");
    if (named) return named;
  }
  if (key === "recurrence") return catalogueValue(`personalReminders.repeat.${item}`, t) || String(item);
  return String(item);
}
