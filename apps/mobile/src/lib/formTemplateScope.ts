// 
// (#9300), reader slice. Mirrors src/lib/formTemplateScope.js. A form names its
// template by key and version, and today's server keeps that pair unique. A
// later database slice gives each organization its own version numbers; then
// two readable registry rows can share a key and version, and only the
// template's scope tells them apart: the authoring organization's id, or
// "platform" for a row with no organization, exactly as the planned column
// form_templates.template_scope = coalesce(organization_id::text, 'platform').
// A form row that carries template_scope matches only the registry row of the
// same scope; one without it (today's server) matches by key and version.

export const PLATFORM_TEMPLATE_SCOPE = 'platform';

type ScopeRow = Record<string, unknown>;
type ReadError = { code?: unknown; message?: unknown; details?: unknown; hint?: unknown } | null | undefined;

function scopeText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

// Ledger 1527 (#9300): whether a form names its template scope. Such a form
// opens only under its exact template (templateMatchesForm); when that row
// is not readable it shows as unavailable, never under another template of
// the same key, which may be another organization's schema. A form without
// a scope (every form today, and legacy forms) keeps the key fallback.
export function formIsScoped(form: { templateScope?: unknown } | null | undefined): boolean {
  return scopeText(form?.templateScope) !== null;
}

// The scope of a registry row; null when it carries neither the scope nor its
// organization, so it cannot be told apart.
export function registryTemplateScope(row: ScopeRow): string | null {
  const named = scopeText(row.template_scope);
  if (named) return named;
  if (!Object.hasOwn(row, 'organization_id')) return null;
  return scopeText(row.organization_id) ?? PLATFORM_TEMPLATE_SCOPE;
}

// `{ templateScope }` when the form row names its scope, else nothing, so a
// form read from today's server keeps its exact shape.
export function formTemplateScopeField(row: ScopeRow): { templateScope?: string } {
  const scope = scopeText(row.template_scope);
  return scope ? { templateScope: scope } : {};
}

// The exact template a form was filed under: the same key and version, and,
// when the form names its scope, the same scope. A template whose scope is
// unknown never stands in for a scoped form.
export function templateMatchesForm(
  template: { key: string; version: number; scope?: string | null },
  form: { templateKey: string; templateVersion: number | null; templateScope?: string },
): boolean {
  if (template.key !== form.templateKey || template.version !== form.templateVersion) return false;
  const scope = scopeText(form.templateScope);
  return scope === null || scopeText(template.scope) === scope;
}

// The version a person reads. An organization's own numbering (#9300) puts a
// fixed code behind the version, 3004217 for version 3, so that no two
// organizations share a number; the code means nothing to a reader.
export function shownTemplateVersion(version: number): number {
  return version >= 1_000_000 ? Math.floor(version / 1_000_000) : version;
}

// A saved form's name in a list: its exact template's (the organization's own
// first), as templateForForm picks it. A form that names its scope takes no
// other name; an unscoped one falls back to the startable template of its key.
export function savedFormName(
  form: { templateKey: string; templateVersion: number | null; templateScope?: string },
  templates: readonly { key: string; version: number; scope?: string | null; label: string; ownedByOrganization?: boolean }[],
  startable: readonly { key: string; label: string }[] = templates,
): string | undefined {
  const exact = templates.filter((template) => templateMatchesForm(template, form));
  return (exact.find((template) => template.ownedByOrganization) ?? exact[0])?.label
    ?? (formIsScoped(form) ? undefined : startable.find((template) => template.key === form.templateKey)?.label);
}

// A server without the column answers 42703 or PGRST204 naming it.
export function missingTemplateScopeColumn(error: unknown): boolean {
  const value = error as ReadError;
  if (!value || !['42703', 'PGRST204'].includes(String(value.code ?? ''))) return false;
  return /\btemplate_scope\b/.test([value.message, value.details, value.hint].map((part) => String(part ?? '')).join(' '));
}

export type ReadResult = { data: unknown; error: unknown };

// One read with template_scope added, and the same read without it when the
// server does not have the column yet.
export async function readWithTemplateScope(columns: string, read: (columns: string) => PromiseLike<ReadResult>): Promise<ReadResult> {
  const first: ReadResult = await read(`${columns},template_scope`);
  if (!missingTemplateScopeColumn(first.error)) return first;
  const second: ReadResult = await read(columns);
  return second;
}
