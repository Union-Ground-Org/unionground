// An earlier access fix
// (#9300), reader slice: a form that names its template scope opens under that
// exact registry row, never another organization's row with the same key and
// version; a form from today's server (no scope) matches by key and version.
import { describe, expect, it } from "vitest";
import {
  builtInNameTemplate,
  formTemplateScopeField,
  missingTemplateScopeColumn,
  pinnedFormTemplate,
  PLATFORM_TEMPLATE_SCOPE,
  registryTemplateScope,
  templateMatchesForm,
} from "../src/lib/formTemplateScope.js";
import { templateFromDbRow } from "../src/lib/formTemplates.js";
import { loadMigrationSql, migrationFiles, stripComments } from "./helpers/migration.js";

const registryRow = (organizationId, extra = {}) => ({
  key: "custom_intake",
  version: 1,
  label_en: "Custom intake",
  label_es: "Ingreso personalizado",
  field_schema: { steps: [] },
  organization_id: organizationId,
  is_platform_seed: organizationId === null,
  ...extra,
});

describe("form template scope (#9300)", () => {
  it("names a registry row's scope from the server column, else from its organization", () => {
    expect(registryTemplateScope({ template_scope: "org-b", organization_id: "org-a" })).toBe("org-b");
    expect(registryTemplateScope({ organization_id: "org-a" })).toBe("org-a");
    expect(registryTemplateScope({ organization_id: null })).toBe(PLATFORM_TEMPLATE_SCOPE);
    expect(registryTemplateScope({ key: "grievance", version: 1 })).toBeNull();
    expect(registryTemplateScope(null)).toBeNull();
  });

  it("keeps the scope on a mapped template, and leaves a row without one as it was", () => {
    expect(templateFromDbRow(registryRow("org-a")).scope).toBe("org-a");
    expect(templateFromDbRow(registryRow(null)).scope).toBe(PLATFORM_TEMPLATE_SCOPE);
    const { organization_id: _ignored, ...unscoped } = registryRow("org-a");
    expect(templateFromDbRow(unscoped)).not.toHaveProperty("scope");
  });

  it("keeps a form from today's server in its exact shape", () => {
    expect(formTemplateScopeField({ template_scope: "org-a" })).toEqual({ templateScope: "org-a" });
    expect(formTemplateScopeField({})).toEqual({});
    expect(formTemplateScopeField({ template_scope: "" })).toEqual({});
  });

  it("opens a form under its exact template when another organization's template shares the key and version", () => {
    const ownA = registryRow("org-a");
    const historicalB = registryRow("org-b", { available_to_start: false });
    const form = { templateKey: "custom_intake", templateVersion: 1 };
    // Before #9300 the first match won: A's template for B's form (#9298).
    expect([ownA, historicalB].find((row) => templateMatchesForm(row, { ...form, templateScope: "org-b" }))).toBe(historicalB);
    expect([historicalB, ownA].find((row) => templateMatchesForm(row, { ...form, templateScope: "org-a" }))).toBe(ownA);
    expect(templateMatchesForm(templateFromDbRow(ownA), { ...form, templateScope: "org-b" })).toBe(false);
    // A template whose scope is unknown never stands in for a scoped form.
    expect(templateMatchesForm({ key: "custom_intake", version: 1 }, { ...form, templateScope: "org-b" })).toBe(false);
    // A form from today's server names no scope; its key and version are unique there.
    expect(templateMatchesForm(historicalB, form)).toBe(true);
    expect(templateMatchesForm(historicalB, { ...form, templateVersion: 2 })).toBe(false);
  });

  it("retries without the column only when the server says the column is missing", () => {
    expect(missingTemplateScopeColumn({ code: "42703", message: "column member_forms.template_scope does not exist" })).toBe(true);
    expect(missingTemplateScopeColumn({ code: "PGRST204", message: "x", details: "Could not find the 'template_scope' column" })).toBe(true);
    expect(missingTemplateScopeColumn({ code: "42703", message: "column member_forms.settings_scope does not exist" })).toBe(false);
    expect(missingTemplateScopeColumn({ code: "42501", message: "permission denied for template_scope" })).toBe(false);
    expect(missingTemplateScopeColumn(null)).toBe(false);
  });
});

// Ledger 1477 (b): the order the forms page and the demo filing copy pick a
// form's template in, pinned so a later change cannot reorder it unseen.
describe("the template a form renders under (ledger 1477)", () => {
  const unscoped = { templateKey: "grievance", templateVersion: 2 };
  const scoped = { ...unscoped, templateScope: "org-a" };
  const exactA = { key: "grievance", version: 2, organization_id: "org-a", label: "exact a" };
  const firstListed = { key: "grievance", version: 3, organization_id: "org-b", label: "first listed" };
  const secondListed = { key: "grievance", version: 3, organization_id: "org-a", label: "second listed" };
  const builtIn = { key: "grievance", label: "built in" };

  it("takes the exact filed version first", () => {
    expect(pinnedFormTemplate(unscoped, [exactA], [firstListed], () => builtIn)).toBe(exactA);
    expect(pinnedFormTemplate(scoped, [exactA], [firstListed], () => builtIn)).toBe(exactA);
  });

  it("falls back for an unscoped form to the first listed row of its key, then the built-in one", () => {
    expect(pinnedFormTemplate(unscoped, [], [firstListed, secondListed], () => builtIn)).toBe(firstListed);
    expect(pinnedFormTemplate(unscoped, [], [secondListed, firstListed], () => builtIn)).toBe(secondListed);
    expect(pinnedFormTemplate(unscoped, undefined, [], () => builtIn)).toBe(builtIn);
    expect(pinnedFormTemplate(unscoped, undefined, undefined)).toBeUndefined();
  });

  it("gives a scoped form with no exact row nothing at all, never another row of its key", () => {
    expect(pinnedFormTemplate(scoped, [], [firstListed, secondListed], () => builtIn)).toBeNull();
    expect(pinnedFormTemplate(null, [exactA], [firstListed])).toBeUndefined();
  });
});

describe("the name of a form on a shared default (#15765)", () => {
  const builtIn = (key) => (key === "grievance" ? { key, titleKey: "built in" } : undefined);

  it("comes from the built-in list for a shared default only", () => {
    expect(builtInNameTemplate({ templateKey: "grievance", templateScope: PLATFORM_TEMPLATE_SCOPE }, builtIn)).toEqual({ key: "grievance", titleKey: "built in" });
    expect(builtInNameTemplate({ templateKey: "unknown", templateScope: PLATFORM_TEMPLATE_SCOPE }, builtIn)).toBeUndefined();
    expect(builtInNameTemplate({ templateKey: "grievance", templateScope: "org-a" }, builtIn)).toBeUndefined();
    expect(builtInNameTemplate({ templateKey: "grievance" }, builtIn)).toBeUndefined();
    expect(builtInNameTemplate(null, builtIn)).toBeUndefined();
  });
});

// Since 20261221067010 an organization's versions look like 2004217. A later
// migration that numbers a new shared default from every row of its key, as
// 20261022192718 did, would put it next to one organization's own (#15765).
describe("the number of a new shared default (#15765)", () => {
  const NUMBERING = "20261221067010";
  // Every highest-version read of the registry that is not limited to the
  // shared rows, or to one organization's own.
  const unlimited = (sql) => [...stripComments(sql).matchAll(/\bmax\s*\(\s*(?:\w+\.)?version\s*\)[^;]*?\bfrom\s+(?:public\.)?form_templates\b([^;)]*)/gi)]
    .filter(([, rest]) => !/\bis_platform_seed\b|\borganization_id\s*=/i.test(rest)).map(([read]) => read);

  it("is taken from the shared rows only, in every migration from the new numbering on", () => {
    const later = migrationFiles().filter(({ name }) => name.slice(0, 14) >= NUMBERING);
    expect(later.length).toBeGreaterThan(0);
    for (const { name, sql } of later) {
      expect(unlimited(sql), `${name}: number a shared default with max(version) + 1 over is_platform_seed rows only`).toEqual([]);
    }
  });

  it("would have refused the older rule, and takes the right one", () => {
    expect(unlimited(loadMigrationSql("fmla_templates_gina_notice_seed_version")).length).toBeGreaterThan(0);
    expect(unlimited("select coalesce(max(version), 0) + 1 into n from public.form_templates where key = p_key;")).toHaveLength(1);
    expect(unlimited("select s.key, (select pg_catalog.max(m.version) + 1 from public.form_templates m where m.key = s.key and m.is_platform_seed) from seeds s;")).toEqual([]);
  });
});
