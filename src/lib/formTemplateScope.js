// A form names its template by key and version. Since migration
// 20261221067010 each organization numbers its own templates from its own
// history, with a code behind the number (shownTemplateVersion below), and the
// primary key keeps (key, version) unique across organizations. The server also
// says whose template it is: public.template_scope(member_forms), read as the
// column template_scope, is the authoring organization's id, or "platform" for
// a shared default (a row with no organization). Nothing is stored for it.
//
// A form row that carries template_scope matches only the registry row of the
// same scope; a form row without it (a server before that migration) matches
// by key and version alone. The native app keeps the same rules in
// apps/mobile/src/lib/formTemplateScope.ts.

export const PLATFORM_TEMPLATE_SCOPE = "platform";

const scopeText = (value) => (typeof value === "string" && value !== "" ? value : null);

// The scope of a registry row or of a template mapped from one (templateFromDbRow
// keeps it as `scope`); null when the row carries neither the scope nor its
// organization, so it cannot be told apart.
export function registryTemplateScope(row) {
  if (!row || typeof row !== "object") return null;
  const named = scopeText(row.scope) ?? scopeText(row.template_scope);
  if (named) return named;
  if (!Object.hasOwn(row, "organization_id")) return null;
  return scopeText(row.organization_id) ?? PLATFORM_TEMPLATE_SCOPE;
}

// The scope a form row names, or null on a server that does not send it.
export function formTemplateScope(row) {
  return scopeText(row?.template_scope);
}

// `{ templateScope }` when the form row names its scope, else nothing, so a
// form read from today's server keeps its exact shape.
export function formTemplateScopeField(row) {
  const scope = formTemplateScope(row);
  return scope ? { templateScope: scope } : {};
}

// The version a person reads. An organization's own numbering puts a
// fixed code behind the version, 3004217 for version 3, so that no two
// organizations share a number; the code means nothing to a reader.
export function shownTemplateVersion(version) {
  return Number.isInteger(version) && version >= 1_000_000 ? Math.floor(version / 1_000_000) : version;
}

// The exact template a form was filed under: the same key and version, and,
// when the form names its scope, the same scope. A template whose scope is
// unknown never stands in for a scoped form.
export function templateMatchesForm(template, form) {
  if (!template || !form) return false;
  if (template.key !== form.templateKey || template.version !== form.templateVersion) return false;
  const scope = scopeText(form.templateScope);
  return scope === null || registryTemplateScope(template) === scope;
}

// Whether a form names its template scope. Such a form
// opens only under its exact template (templateMatchesForm); when that row
// is not readable it shows as unavailable, never under another template of
// the same key, which may be another organization's schema. A form without
// a scope (every form today, and legacy forms) keeps the key fallback.
export function formIsScoped(form) {
  return scopeText(form?.templateScope) !== null;
}

// Ledger 1477 (b): the template a form renders under. Its exact filed version
// first (templateMatchesForm). A scoped form gets nothing else. An unscoped
// form falls back to the FIRST listed template of its key, then to the
// built-in one: the listed order decides, so "first row wins" is the rule.
export function pinnedFormTemplate(form, versions, templates, builtInByKey = () => undefined) {
  if (!form) return undefined;
  return (versions || []).find((template) => templateMatchesForm(template, form))
    || (formIsScoped(form) ? null
      : (templates || []).find((template) => template.key === form.templateKey) || builtInByKey(form.templateKey));
}

// The built-in template that names a form filed under a shared default whose
// row was not read: a list can still say which form it is. For the
// name only; the form still opens under its exact template or not at all. An
// organization's own template has no built-in twin, so it gets nothing.
export function builtInNameTemplate(form, builtInByKey) {
  return scopeText(form?.templateScope) === PLATFORM_TEMPLATE_SCOPE ? builtInByKey(form.templateKey) : undefined;
}

// Ledger 1477 (a): the servers (database clients) already found to lack the
// column. Every forms read used to ask for it on every page and be refused
// each time; once refused, a client's later reads skip it until the page
// reloads, so a migration that adds it is picked up on the next load.
const clientsWithoutTemplateScope = new WeakSet();

export function templateScopeKnownAbsent(client) {
  return Boolean(client) && typeof client === "object" && clientsWithoutTemplateScope.has(client);
}

export function rememberTemplateScopeAbsent(client) {
  if (client && typeof client === "object") clientsWithoutTemplateScope.add(client);
}

// A server without the column answers 42703 or PGRST204 naming it; the read
// then runs once without it.
export function missingTemplateScopeColumn(error) {
  return ["42703", "PGRST204"].includes(error?.code)
    && /\btemplate_scope\b/.test([error?.message, error?.details, error?.hint].join(" "));
}
