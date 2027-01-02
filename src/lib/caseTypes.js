// Each organization keeps its own case types in organization_case_types
// (stable key, English and Spanish label, active flag). The website
// reads that catalog with the member app, offers the organization's active
// types when a case is opened or a procedure is set up, and names a case's
// type with the organization's label in the reader's language.
//
// STARTER_CASE_TYPES is the one copy of the starter keys the database seeds
// for every organization (private.default_organization_case_types). The
// website and the phone import it from here; tests/case-type-list-one-copy
// fails on any other copy. It is used only until the catalog has loaded.
//
// "Account shut off" and "Legal threat" join the starter set behind the held
// switch features.cases.shut_off_and_legal_threat. While that switch is off
// (including while held), neither type is offered in pickers, and Pulse keeps
// its six base starter buckets (BASE_STARTER_CASE_TYPES).
export const SHUT_OFF_AND_LEGAL_THREAT_SWITCH = "features.cases.shut_off_and_legal_threat";
export const SHUT_OFF_AND_LEGAL_THREAT_CASE_TYPES = Object.freeze(["Account shut off", "Legal threat"]);
const SHUT_OFF_SET = new Set(SHUT_OFF_AND_LEGAL_THREAT_CASE_TYPES);

export const STARTER_CASE_TYPES = Object.freeze(["Discipline", "Scheduling", "Telework", "Safety", "Pay", "Other", "Account shut off", "Legal threat"]);
export const BASE_STARTER_CASE_TYPES = Object.freeze(STARTER_CASE_TYPES.filter((key) => !SHUT_OFF_SET.has(key)));
const STARTER_SET = new Set(STARTER_CASE_TYPES);

const STARTER_I18N_KEYS = Object.freeze({
  Discipline: "cases.typeDiscipline",
  Scheduling: "cases.typeScheduling",
  Telework: "cases.typeTelework",
  Safety: "cases.typeSafety",
  Pay: "cases.typePay",
  Other: "cases.typeOther",
  "Account shut off": "cases.typeAccountShutOff",
  "Legal threat": "cases.typeLegalThreat",
  // Not a type anyone picks: the server stores it on a case that a Steward
  // opens from a submitted form (open_case_from_form).
  Grievance: "cases.typeGrievance",
});

// Older callers build the translation key from the stored type verbatim.
// Resolve only known starter types; custom labels must stay verbatim.
export function caseTypeTranslationKey(type) {
  return Object.hasOwn(STARTER_I18N_KEYS, type) ? STARTER_I18N_KEYS[type] : null;
}

export function isShutOffOrLegalThreatCaseType(value) {
  return SHUT_OFF_SET.has(text(value == null ? "" : String(value)));
}

export const CASE_TYPE_CATALOG_RESOURCE = "table:organization_case_types";
export const CASE_TYPE_CATALOG_COLUMNS = "type_key,label_en,label_es,active";

const text = (value) => (typeof value === "string" ? value.trim() : "");
// A type key as the server stores it: public.save_organization_case_type
// trims ordinary spaces only (btrim), so a key sent with another blank at
// either end is listed, looked up and kept exactly as stored.
const storedKey = (value) => (typeof value === "string" ? value.replace(/^ +| +$/gu, "") : "");

// The member app calls this on every loader pass. The translator and the
// language context depend on the result, so an unchanged catalog keeps its
// identity; a new array on each pass gave every screen a new t and re-ran each
// effect keyed on it.
let lastCatalog = null;
let lastContentKey = "";

// The catalog rows the member can read, starters first in the seeded order,
// then the organization's own types by English label. Null when nothing
// usable came back, so callers keep the starter list.
export function normalizeCaseTypeCatalog(rows) {
  const catalog = buildCaseTypeCatalog(rows);
  if (!catalog) return null;
  const contentKey = JSON.stringify(catalog);
  if (contentKey !== lastContentKey) {
    lastContentKey = contentKey;
    lastCatalog = catalog;
  }
  return lastCatalog;
}

function buildCaseTypeCatalog(rows) {
  if (!Array.isArray(rows)) return null;
  const seen = new Set();
  const catalog = [];
  for (const row of rows) {
    const key = storedKey(row?.type_key);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const labelEn = text(row.label_en) || key;
    catalog.push(Object.freeze({ key, labelEn, labelEs: text(row.label_es) || labelEn, active: row.active !== false }));
  }
  if (catalog.length === 0) return null;
  const starterOrder = (key) => (STARTER_SET.has(key) ? STARTER_CASE_TYPES.indexOf(key) : STARTER_CASE_TYPES.length);
  catalog.sort((a, b) => starterOrder(a.key) - starterOrder(b.key) || a.labelEn.localeCompare(b.labelEn, "en"));
  return Object.freeze(catalog);
}

// One fresh read of that catalog, for a part that must not go on without it.
export async function loadCaseTypeCatalog(client) {
  const { data, error } = await client.from("organization_case_types").select(CASE_TYPE_CATALOG_COLUMNS);
  if (error || !Array.isArray(data)) throw error ?? new Error("case types unavailable");
  return normalizeCaseTypeCatalog(data);
}

// The keys a picker offers: the organization's active types (every type when
// a filter must still find cases of a retired one), or the starters before
// the catalog loads. `keep` is a saved value that stays selectable even when
// its type has been retired. While `shutOffAndLegalThreatEnabled` is false
// (held or turned off), "Account shut off" and "Legal threat" stay hidden.
export function caseTypeChoices(catalog, { includeInactive = false, keep = "", shutOffAndLegalThreatEnabled = false } = {}) {
  const allowed = (key) => shutOffAndLegalThreatEnabled || !SHUT_OFF_SET.has(key);
  const keys = Array.isArray(catalog) && catalog.length > 0
    ? catalog.filter((row) => (includeInactive || row.active) && allowed(row.key)).map((row) => row.key)
    : [...(shutOffAndLegalThreatEnabled ? STARTER_CASE_TYPES : BASE_STARTER_CASE_TYPES)];
  const saved = storedKey(keep);
  return saved && !keys.includes(saved) ? [...keys, saved] : keys;
}

// The catalog's row for a stored type, or null while the list lacks it.
export function caseTypeRow(value, catalog) {
  const type = storedKey(value == null ? "" : String(value));
  return Array.isArray(catalog) ? catalog.find((entry) => entry.key === type) ?? null : null;
}

// The organization's label in the reader's language. `t` is the translator
// from LanguageContext, which carries the reader's language and the loaded
// catalog; without a catalog row a starter key takes the product's own
// translation and any other key shows as stored. Nothing is machine-translated.
export function caseTypeLabel(value, t) {
  const type = storedKey(value == null ? "" : String(value));
  if (!type.trim()) return "";
  const row = caseTypeRow(type, t?.caseTypes);
  if (row) return t.lang === "es" ? row.labelEs : row.labelEn;
  const i18nKey = caseTypeTranslationKey(type);
  return i18nKey && typeof t === "function" ? t(i18nKey) : type;
}
