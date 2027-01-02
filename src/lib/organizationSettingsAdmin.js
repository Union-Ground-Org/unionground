// Admin-page logic for the grouped "Feature switches & limits" page
// (REQ-UG-FEATURE-SWITCHES-AND-LIMITS-PAGE-20261001). Pure helpers so the
// component, the SAMPLE demo desk and the tests share one set of rules. The
// database (private.setting_value_valid) stays the authority; validValue()
// mirrors it so the page can explain a bad value before the round trip.
import { CASE_TYPE_CATALOG_RESOURCE, normalizeCaseTypeCatalog } from "./caseTypes.js";
import { customNavLinkSettingValid } from "./customNavLinks.js";
import { formatCount } from "./formatCount.js";
import { DEFAULT_MANAGEMENT_CATEGORIES, MANAGEMENT_CATEGORY_KEY, managementCategoryMessageKey } from "./configurableThresholds.js";
import { DEFAULT_SUGGESTED_QUESTIONS, SUGGESTED_QUESTION_LIST_KEYS, isDefaultSuggestedQuestionList } from "../features/compass/suggestedQuestions.js";

export const SETTING_CATEGORIES = Object.freeze([
  "general", "security", "engagement_voice", "guidance_onboarding", "home",
  "casework", "intelligence", "automation", "messaging", "governance",
  "integrations", "ai_assistant", "notifications", "data_retention",
  "analytics", "labels",
]);

export const TEXT_LIST_MAX_ITEMS = 50;
export const TEXT_LIST_ITEM_MAX = 80;

// Switches and limits the inert database still registers for
// features that Union Ground leaves out (passkey, PIN and SSO sign-in, dues
// and its reminder job, the civic watchlist, release time, the public union
// forms catalog, ULP deadlines, grievance procedures, the
// membership card's Google Wallet pass). The admin page never offers them: a
// control for a feature the product does not have would only mislead.
export const LEFT_OUT_SETTING_KEYS = Object.freeze(new Set([
  "features.passkey_enrollment",
  "features.home.passkey_nudge",
  "features.security.member_pin_restricted_sessions",
  "features.security.member_pin_signin",
  "features.security.sso",
  "features.civic.watchlist",
  "features.dues.enabled",
  "features.release_time.tracker",
  "features.release_time.period_report",
  "features.public_pages.catalog_fillable_forms_public",
  "limits.security.member_pin_lockout_attempts",
  "limits.security.member_pin_lockout_minutes",
  "features.notifications.dues_reminders",
  "limits.notifications.dues_reminder_days_past_due",
  "features.casework.ulp_deadline",
  "features.casework.starter_procedure_template",
  "features.integrations.google_wallet_pass",
]));

export function isLeftOutSetting(item) {
  const key = String(item?.key ?? "");
  return LEFT_OUT_SETTING_KEYS.has(key) || key.startsWith("casework.ulp.") || key.startsWith("limits.casework.ulp_");
}

export function settingCategory(item) {
  if (SETTING_CATEGORIES.includes(item?.category)) return item.category;
  return String(item?.key ?? "").startsWith("security.") || item?.key === "features.mfa_recovery_code_enrollment"
    ? "security"
    : "general";
}

// A setting that only acts beside a switch, by the switch it acts beside. The
// admin list leaves a switch out while it is held for its release day
// (docs/contracts/staged-feature-releases.md), so a row listed here leaves with
// it. Only the list changes: the row's own value and every server read of it
// stay as they are. Restricted PIN sessions is never held itself, because held
// it would read off and lift the restriction from live PIN sessions, and only
// a boolean can be held (BUG-UG-HELD-MEMBER-PIN-STILL-SHOWS-20261112).
// The SCIM invitations a day limit is read by private.scim_reconcile_user. A
// SCIM request reaches it only after public.scim_authenticate lets it through;
// public.set_scim_group_role also calls it, with no token hash, and that call
// cannot create an invitation. So the limit acts only beside directory sync
// (#9037).
export const SETTING_LISTED_WITH = Object.freeze({
  "features.security.member_pin_restricted_sessions": "features.security.member_pin_signin",
  "limits.security.member_pin_lockout_attempts": "features.security.member_pin_signin",
  "limits.security.member_pin_lockout_minutes": "features.security.member_pin_signin",
  "limits.integrations.scim_invitations_per_day": "features.integrations.scim",
});

// The rows the page lists: every row the server listed, less a row whose
// companion switch the server left out.
export function listedSettings(settings) {
  const rows = Array.isArray(settings) ? settings : [];
  const keys = new Set(rows.map((item) => item?.key));
  return rows.filter((item) => !Object.hasOwn(SETTING_LISTED_WITH, item?.key) || keys.has(SETTING_LISTED_WITH[item.key]));
}

// A text list whose every entry must come from a fixed set of values.
export function isChoiceList(item) {
  return item?.kind === "text_list" && Array.isArray(item.allowedValues) && item.allowedValues.length > 0;
}

export function isEnum(item) {
  return item?.kind === "text" && Array.isArray(item.allowedValues) && item.allowedValues.length > 0;
}

// Catalogue copy keyed by setting key, falling back to the database English.
function catalogueOr(t, key, fallback) {
  const value = t(key);
  return typeof value === "string" && value !== key ? value : fallback;
}

export function settingLabel(t, item) {
  return catalogueOr(t, `settings.def.${item.key}.label`, item.label || item.key);
}

export function settingDescription(t, item) {
  return catalogueOr(t, `settings.def.${item.key}.description`, item.description || "");
}

export function enumOptionLabel(t, item, option) {
  return catalogueOr(t, `settings.def.${item.key}.option.${option}`, option);
}

export function categoryLabel(t, category) {
  return catalogueOr(t, `settings.category.${category}`, category.replaceAll("_", " "));
}

function normalizedText(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase();
}

export function groupSettings(settings, { t, query = "", category = "", changedOnly = false } = {}) {
  const needle = normalizedText(query).trim();
  const groups = new Map(SETTING_CATEGORIES.map((name) => [name, []]));
  for (const item of Array.isArray(settings) ? settings : []) {
    if (!item || typeof item.key !== "string" || isLeftOutSetting(item)) continue;
    const group = settingCategory(item);
    if (category && group !== category) continue;
    if (changedOnly && !item.overridden) continue;
    if (needle) {
      const haystack = normalizedText([
        item.key, item.label, item.description,
        t ? settingLabel(t, item) : "", t ? settingDescription(t, item) : "",
        t ? categoryLabel(t, group) : group,
      ].join(" "));
      if (!haystack.includes(needle)) continue;
    }
    groups.get(group).push(item);
  }
  return [...groups.entries()].filter(([, items]) => items.length > 0).map(([name, items]) => ({ category: name, items }));
}

export function validValue(item, value) {
  if (!item) return false;
  switch (item.kind) {
    case "boolean":
      return typeof value === "boolean";
    case "integer":
      return Number.isSafeInteger(value)
        && (item.minimum == null || value >= item.minimum)
        && (item.maximum == null || value <= item.maximum);
    case "text":
      return typeof value === "string"
        && value.length <= 240
        && !/\p{Cc}/u.test(value)
        && (!Array.isArray(item.allowedValues) || item.allowedValues.includes(value))
        // REQ-UG-CUSTOM-NAV-LINKS-20261001: https:// addresses and short
        // labels only, as organization_setting_values_custom_nav_links checks.
        && customNavLinkSettingValid(item.key, value);
    case "text_list": {
      if (!Array.isArray(value)) return false;
      const max = Math.min(item.maximum ?? TEXT_LIST_MAX_ITEMS, TEXT_LIST_MAX_ITEMS);
      if (value.length < (item.minimum ?? 0) || value.length > max) return false;
      const seen = new Set();
      for (const entry of value) {
        if (typeof entry !== "string" || entry.length < 1 || [...entry].length > TEXT_LIST_ITEM_MAX) return false;
        if (entry !== entry.trim() || /[\p{Cc}<>]/u.test(entry)) return false;
        if (Array.isArray(item.allowedValues) && !item.allowedValues.includes(entry)) return false;
        const folded = entry.toLowerCase();
        if (seen.has(folded)) return false;
        seen.add(folded);
      }
      return true;
    }
    default:
      return false;
  }
}

// One text-list item per line: trimmed, blank lines dropped, case-insensitive
// duplicates folded to their first spelling.
export function parseTextList(text) {
  const seen = new Set();
  const items = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const entry = line.trim().replace(/\s+/gu, " ");
    if (!entry) continue;
    const folded = entry.toLowerCase();
    if (seen.has(folded)) continue;
    seen.add(folded);
    items.push(entry);
  }
  return items;
}

export function draftFromValue(item, value) {
  if (item?.kind === "boolean") return value === true;
  if (item?.kind === "text_list") return Array.isArray(value) ? value.join("\n") : "";
  if (value == null) return "";
  return String(value);
}

export function valueFromDraft(item, draft) {
  if (item?.kind === "boolean") return draft === true;
  if (item?.kind === "integer") {
    const text = String(draft ?? "").trim();
    return /^-?\d+$/.test(text) ? Number(text) : Number.NaN;
  }
  if (item?.kind === "text_list") return parseTextList(draft);
  return String(draft ?? "");
}

export function sameValue(left, right) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function sameList(left, right) {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

// A list left exactly at the product's built-in default reads in the
// reader's language, as Compass and Casework show it; a list an organization
// entered, even one that differs only in order or one entry, stays as typed.
function builtInListLabels(t, item, value) {
  if (item?.key === MANAGEMENT_CATEGORY_KEY && sameList(value, DEFAULT_MANAGEMENT_CATEGORIES)) {
    return value.map((category) => {
      const key = managementCategoryMessageKey(category);
      const label = t(key);
      return label && label !== key ? label : category;
    });
  }
  const role = Object.keys(SUGGESTED_QUESTION_LIST_KEYS).find((name) => SUGGESTED_QUESTION_LIST_KEYS[name] === item?.key);
  if (role && isDefaultSuggestedQuestionList(value, role)) {
    return DEFAULT_SUGGESTED_QUESTIONS[role].map((question, index) => {
      const key = `compass.suggested.${role}.${index + 1}`;
      const label = t(key);
      return label && label !== key ? label : question;
    });
  }
  return null;
}

// The entries of a list setting as the reader sees them.
export function settingListLabels(t, item, value) {
  if (!Array.isArray(value)) return [];
  if (!isChoiceList(item)) return builtInListLabels(t, item, value) ?? value;
  return value.map((entry) => enumOptionLabel(t, item, String(entry)));
}

// Whole numbers read with the reader's separators,
// "20,000" and "100–100,000", never "20000".
export function formatSettingValue(t, item, value, lang = "en") {
  if (value == null) return "—";
  if (item?.kind === "boolean" || typeof value === "boolean") return value ? t("admin.config.on") : t("admin.config.off");
  if (Array.isArray(value)) {
    if (!isChoiceList(item)) return settingListLabels(t, item, value).join(", ");
    return value.length ? settingListLabels(t, item, value).join(", ") : "—";
  }
  if (isEnum(item)) return enumOptionLabel(t, item, String(value));
  if (item?.kind === "integer" && Number.isInteger(value)) return formatCount(value, lang);
  return String(value);
}

// A default list longer than this is named by its
// count on the row's facts line; the entries themselves sit one click away.
export const DEFAULT_LIST_SHOWN_IN_FULL = 3;

export function defaultListCounted(item) {
  return Array.isArray(item?.defaultValue) && item.defaultValue.length > DEFAULT_LIST_SHOWN_IN_FULL;
}

export function defaultFactText(t, item, lang = "en") {
  if (defaultListCounted(item)) return t("admin.config.defaultCount", { count: formatCount(item.defaultValue.length, lang) });
  // A blank default (an unset link label or address) printed a bare
  // "Default:"; leave the line out instead.
  const value = formatSettingValue(t, item, item?.defaultValue, lang);
  return value.trim() ? t("admin.config.default", { value }) : "";
}

export function boundsText(t, item, lang = "en") {
  if (item?.kind === "integer") {
    const number = (value) => formatCount(value, lang);
    if (item.minimum != null && item.maximum != null) return t("admin.config.range", { min: number(item.minimum), max: number(item.maximum) });
    if (item.minimum != null) return t("admin.config.min", { min: number(item.minimum) });
    if (item.maximum != null) return t("admin.config.max", { max: number(item.maximum) });
  }
  if (item?.kind === "text_list") {
    return t("admin.config.listBounds", {
      min: item.minimum ?? 0,
      max: Math.min(item.maximum ?? TEXT_LIST_MAX_ITEMS, TEXT_LIST_MAX_ITEMS),
      chars: TEXT_LIST_ITEM_MAX,
    });
  }
  return "";
}

// Keeps the signed-in session's member-safe configuration current after an
// admin save or reset: the switches map, plus the legacy member field the
// recovery-code screen still reads.
export function organizationConfigurationWithSetting(configuration, key, value) {
  const base = configuration ?? {};
  const next = { ...base };
  if (base.switches && typeof base.switches === "object" && Object.hasOwn(base.switches, key)) {
    next.switches = { ...base.switches, [key]: value };
  }
  if (key === "features.mfa_recovery_code_enrollment") next.recoveryCodeEnrollmentEnabled = value === true;
  return next;
}

// The member-safe switches map recomputed from an admin settings array, for
// the SAMPLE desk and for keeping the signed-in session current after a save.
export function memberSwitchesFromSettings(settings) {
  const switches = {};
  for (const item of Array.isArray(settings) ? settings : []) {
    if (item?.memberVisible === true && typeof item.key === "string") switches[item.key] = item.value;
  }
  return switches;
}

// The member session loader's cached read of the member-safe organization
// configuration (get_member_organization_configuration), labels included.
export const MEMBER_ORGANIZATION_CONFIGURATION_RESOURCE = "rpc:get_member_organization_configuration";

// The admin plane's label save. The page follows the saved name at once, and
// the cached configuration read is dropped, so the next page load fetches the
// saved name instead of rebuilding the shell from the copy read before the
// save (REQ-UG-WORKLOAD-CATEGORY-LABELS-VISIBILITY-ORDER-20261103).
// A save that answers after the session or scope changed
// leaves both alone.
export function liveOrganizationLabelApi({ save, guardRef, loaderRef, setData }) {
  return {
    updateOrganizationLabel: async (key, value) => {
      const operation = guardRef.current.captureOperation();
      const result = await save(key, value);
      if (!operation.isCurrent()) return undefined;
      loaderRef.current?.invalidateResources([MEMBER_ORGANIZATION_CONFIGURATION_RESOURCE]);
      setData((current) => {
        if (!current) return current;
        const labelOverrides = { ...(current.organizationConfiguration?.labelOverrides ?? {}) };
        if (result?.removed || result?.value == null) delete labelOverrides[key];
        else labelOverrides[key] = result.value;
        return {
          ...current,
          organizationConfiguration: {
            ...(current.organizationConfiguration ?? {}),
            labelOverrides,
          },
        };
      });
      return result;
    },
  };
}

// The admin plane's
// case type save. The session's catalog takes the list the server answers
// with, so pickers and labels follow at once, and the cached catalog read is
// dropped so the next loader pass reads it fresh. A save that answers after
// the session or scope changed leaves both alone.
export function liveOrganizationCaseTypesApi({ save, guardRef, loaderRef, setData }) {
  return {
    saveOrganizationCaseType: async (action, key, labelEn = null, labelEs = null) => {
      const operation = guardRef.current.captureOperation();
      const result = await save(action, key, labelEn, labelEs);
      if (!operation.isCurrent()) return undefined;
      loaderRef.current?.invalidateResources([CASE_TYPE_CATALOG_RESOURCE]);
      const catalog = normalizeCaseTypeCatalog(result?.caseTypes);
      if (catalog) setData((current) => (current ? { ...current, organizationCaseTypes: catalog, organizationCaseTypesUnavailable: false } : current));
      return result;
    },
  };
}
