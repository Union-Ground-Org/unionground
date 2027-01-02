// public.save_organization_case_type
// (migration 20261218194000) audits each case type change in
// organization_configuration_audit under the item key case_types.<action>, with
// the type's key, English and Spanish names and active state before and after.
// These rows are not organization settings, so the Configuration history and
// the Admin activity feed name them here instead of showing the raw key.

const PREFIX = "case_types.";
const ACTIONS = new Set(["add", "relabel", "retire", "restore"]);

/** "add", "relabel", "retire" or "restore" for a case type audit key, else null. */
export function caseTypeAuditAction(itemKey) {
  if (typeof itemKey !== "string" || !itemKey.startsWith(PREFIX)) return null;
  const action = itemKey.slice(PREFIX.length);
  return ACTIONS.has(action) ? action : null;
}

const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : "");

function snapshot(value) {
  if (!value || typeof value !== "object") return null;
  const key = text(value.key);
  if (!key) return null;
  return { key, labelEn: text(value.labelEn) || key, labelEs: text(value.labelEs) || text(value.labelEn) || key };
}

/**
 * One line naming a case type change for the Configuration history: what was
 * done, the type's key and its names (old and new for a rename). A row whose
 * values cannot be read says only that a case type changed.
 */
export function caseTypeAuditSentence(entry, t, lang) {
  const action = caseTypeAuditAction(entry?.key);
  const before = snapshot(entry?.previousValue);
  const after = snapshot(entry?.newValue);
  const name = (type) => (lang === "es" ? type.labelEs : type.labelEn);
  if (action === "relabel" && before && after) {
    return t("admin.config.caseTypeRenamed", {
      key: after.key, fromEn: before.labelEn, fromEs: before.labelEs, toEn: after.labelEn, toEs: after.labelEs,
    });
  }
  const type = after ?? before;
  if (action && action !== "relabel" && type) {
    const words = { add: "admin.config.caseTypeAdded", retire: "admin.config.caseTypeRetired", restore: "admin.config.caseTypeRestored" };
    return t(words[action], { key: type.key, name: name(type) });
  }
  return t("admin.config.caseTypeChanged");
}

const ACTIVITY_KEYS = { add: "admin.actionCaseTypeAdded", relabel: "admin.actionCaseTypeRenamed", retire: "admin.actionCaseTypeRetired", restore: "admin.actionCaseTypeRestored" };

/**
 * The Admin activity feed's sentence for a case type row, as a key and its
 * values, or null for any other setting. Since migration 20261218235000 the
 * row carries the type's names (`detail.caseType`), in the reader's language;
 * a row without them says only what happened to a case type.
 */
export function caseTypeActivity(detail, lang) {
  const action = caseTypeAuditAction(detail?.item);
  if (!action) return null;
  const type = detail?.caseType && typeof detail.caseType === "object" ? detail.caseType : {};
  const named = (en, es) => (lang === "es" ? text(es) || text(en) : text(en) || text(es));
  const name = named(type.labelEn, type.labelEs) || text(type.key);
  if (action === "relabel") {
    // A rename may change only one language's name (save_organization_case_type
    // records it when either differs). Show the names that changed: the
    // reader's language first, else the other one; never "X to X".
    const pairs = [[text(type.fromLabelEn), text(type.labelEn)], [text(type.fromLabelEs), text(type.labelEs)]];
    const ordered = lang === "es" ? [pairs[1], pairs[0]] : pairs;
    const changed = ordered.find(([from, to]) => from && to && from !== to);
    return changed ? { key: "admin.actionCaseTypeRenamedNamed", vars: { from: changed[0], to: changed[1] } } : { key: ACTIVITY_KEYS.relabel, vars: {} };
  }
  return name ? { key: `${ACTIVITY_KEYS[action]}Named`, vars: { type: name } } : { key: ACTIVITY_KEYS[action], vars: {} };
}
