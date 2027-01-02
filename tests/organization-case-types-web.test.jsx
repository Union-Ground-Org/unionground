// REQ-UG-CASE-TYPES-ARE-ONE-FIXED-LIST-OF-SIX-20261122 (#9496): the
// website offers the organization's own active case types (from
// organization_case_types, #11967) and names a case's type with the
// organization's label in the reader's language. Before this slice every form
// offered the fixed six and an organization's own type showed as its raw key.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CaseDetailsFields } from "../src/features/caseIntake/CaseDetailsFields.jsx";
import { LanguageProvider, organizationTranslator } from "../src/lib/LanguageContext.jsx";
import { caseRowLine } from "../src/lib/caseRowLine.js";
import { CASE_EXPORT_COLUMNS, serializeCaseCsv } from "../src/lib/caseExport.js";
import {
  BASE_STARTER_CASE_TYPES,
  STARTER_CASE_TYPES,
  caseTypeChoices,
  caseTypeLabel,
  normalizeCaseTypeCatalog,
} from "../src/lib/caseTypes.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

afterEach(cleanup);

// A teachers' local: two of its own types, one starter renamed, one retired.
const ROWS = [
  { type_key: "Other", label_en: "Other", label_es: "Otro", active: true },
  { type_key: "Transfer", label_en: "Transfer", label_es: "Traslado", active: true },
  { type_key: "Evaluation", label_en: "Evaluation", label_es: "Evaluación", active: true },
  { type_key: "Pay", label_en: "Wages", label_es: "Sueldos", active: true },
  { type_key: "Telework", label_en: "Telework", label_es: "Teletrabajo", active: false },
];
const catalog = normalizeCaseTypeCatalog(ROWS);

describe("the organization's case-type catalog", () => {
  it("keeps the starters first in their seeded order, then the organization's own types by name", () => {
    expect(catalog.map((row) => row.key)).toEqual(["Telework", "Pay", "Other", "Evaluation", "Transfer"]);
    expect(catalog.find((row) => row.key === "Telework").active).toBe(false);
  });

  it("drops blank and repeated keys, fills a missing label, and is null when nothing usable came back", () => {
    const rows = normalizeCaseTypeCatalog([
      { type_key: "  Evaluation ", label_en: " Evaluation ", label_es: "" },
      { type_key: "Evaluation", label_en: "Duplicate", label_es: "Duplicado" },
      { type_key: " ", label_en: "Blank" },
      { type_key: "Hiring hall", label_en: "", label_es: "" },
    ]);
    expect(rows).toEqual([
      { key: "Evaluation", labelEn: "Evaluation", labelEs: "Evaluation", active: true },
      { key: "Hiring hall", labelEn: "Hiring hall", labelEs: "Hiring hall", active: true },
    ]);
    expect(normalizeCaseTypeCatalog([])).toBeNull();
    expect(normalizeCaseTypeCatalog(null)).toBeNull();
    expect(normalizeCaseTypeCatalog([{ type_key: "" }])).toBeNull();
  });

  it("keeps one identity while the catalog is unchanged, so the translator does not change on every refresh", () => {
    const again = normalizeCaseTypeCatalog(structuredClone(ROWS));
    expect(again).toBe(normalizeCaseTypeCatalog(structuredClone(ROWS)));
    const renamed = normalizeCaseTypeCatalog(ROWS.map((row) => (row.type_key === "Pay" ? { ...row, label_en: "Salary" } : row)));
    expect(renamed).not.toBe(again);
    expect(renamed.find((row) => row.key === "Pay").labelEn).toBe("Salary");
    expect(normalizeCaseTypeCatalog(structuredClone(ROWS))).not.toBe(renamed);
  });

  it("offers the active types to pick, every type to filter by, and keeps a saved retired type", () => {
    expect(caseTypeChoices(catalog)).toEqual(["Pay", "Other", "Evaluation", "Transfer"]);
    expect(caseTypeChoices(catalog, { includeInactive: true })).toEqual(["Telework", "Pay", "Other", "Evaluation", "Transfer"]);
    expect(caseTypeChoices(catalog, { keep: "Telework" })).toEqual(["Pay", "Other", "Evaluation", "Transfer", "Telework"]);
    expect(caseTypeChoices(catalog, { keep: "Pay" })).toEqual(["Pay", "Other", "Evaluation", "Transfer"]);
    expect(caseTypeChoices(null)).toEqual([...BASE_STARTER_CASE_TYPES]);
    expect(caseTypeChoices(null, { shutOffAndLegalThreatEnabled: true })).toEqual([...STARTER_CASE_TYPES]);
    expect(caseTypeChoices([], { keep: "grievance" })).toEqual([...BASE_STARTER_CASE_TYPES, "grievance"]);
  });

  it.each([
    ["en", "Evaluation", "Wages", "Telework", "Discipline"],
    ["es", "Evaluación", "Sueldos", "Teletrabajo", "Disciplina"],
  ])("names a type the way the organization does in the reader's language (%s)", (lang, own, renamed, retired, starter) => {
    const t = organizationTranslator(lang, null, catalog);
    expect(caseTypeLabel("Evaluation", t)).toBe(own);
    expect(caseTypeLabel(" Pay ", t)).toBe(renamed);
    expect(caseTypeLabel("Telework", t)).toBe(retired);
    // A starter the catalog does not list keeps the product's translation;
    // any other unknown key shows as stored, never machine-translated.
    expect(caseTypeLabel("Discipline", t)).toBe(starter);
    expect(caseTypeLabel("Jurisdiction dispute", t)).toBe("Jurisdiction dispute");
    expect(caseTypeLabel(null, t)).toBe("");
    expect(caseRowLine({ caseType: "Evaluation", step: "Step 2" }, t)).toBe(`${own} · ${lang === "es" ? "Paso 2" : "Step 2"}`);
  });

  it("keeps the starter translations before the catalog loads", () => {
    expect(caseTypeLabel("Pay", organizationTranslator("es", null))).toBe("Salario");
    expect(caseTypeLabel("Evaluation", organizationTranslator("es", null))).toBe("Evaluation");
    expect(caseTypeLabel("Pay", (key) => key)).toBe("cases.typePay");
    expect(caseTypeLabel("Pay", null)).toBe("Pay");
  });
});

describe("opening a case offers the organization's active types", () => {
  it.each([
    ["en", "Issue type", ["Wages", "Other", "Evaluation", "Transfer"]],
    ["es", "Tipo de asunto", ["Sueldos", "Otro", "Evaluación", "Traslado"]],
  ])("in the intake form (%s)", (lang, label, names) => {
    render(<LanguageProvider lang={lang} caseTypes={catalog}><form><CaseDetailsFields /></form></LanguageProvider>);
    const picker = screen.getByRole("combobox", { name: label });
    const options = within(picker).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(names);
    expect(options.map((option) => option.value)).toEqual(["Pay", "Other", "Evaluation", "Transfer"]);
    expect(picker.textContent).not.toMatch(/Telework|Teletrabajo|Discipline/);
  });

  it.each([
    ["en", "Issue type", "Your organization has no issue types to choose from yet. Ask an Admin to add one, then open the issue."],
    ["es", "Tipo de asunto", "Tu organización todavía no tiene tipos de asunto para elegir. Pide a cualquier Administrador/a que agregue uno y luego abre el asunto."],
  ])("says why the picker is empty when every type is retired (%s, ledger 1173)", (lang, label, message) => {
    const retired = normalizeCaseTypeCatalog(ROWS.map((row) => ({ ...row, active: false })));
    render(<LanguageProvider lang={lang} caseTypes={retired}><form><CaseDetailsFields grouped /></form></LanguageProvider>);
    const picker = screen.getByRole("combobox", { name: label });
    expect(within(picker).queryAllByRole("option")).toHaveLength(0);
    expect(picker).toBeRequired();
    expect(picker).toHaveAccessibleDescription(message);
    expect(screen.getByText(SPOKEN)).toHaveTextContent(message);
  });

  it("adds no message while the organization has types to choose", () => {
    render(<LanguageProvider lang="en" caseTypes={catalog}><form><CaseDetailsFields /></form></LanguageProvider>);
    expect(screen.getByRole("combobox", { name: "Issue type" })).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByText(SPOKEN)).toBeNull();
  });

  it("offers the starter six while the catalog has not loaded and the shut-off switch is held", () => {
    render(<LanguageProvider lang="en"><form><CaseDetailsFields /></form></LanguageProvider>);
    const options = within(screen.getByRole("combobox", { name: "Issue type" })).getAllByRole("option");
    expect(options.map((option) => option.value)).toEqual([...BASE_STARTER_CASE_TYPES]);
    expect(screen.queryByText(SPOKEN)).toBeNull();
  });

  // Ledger 1172: when the catalog read failed, the starter six stand in for a
  // list that did not load, and the picker says so in place.
  it.each([
    ["en", "Your organization's list of issue types didn't load, so the standard types are shown."],
    ["es", "No se cargó la lista de tipos de asunto de tu organización, así que se muestran los tipos estándar."],
  ])("says the organization's list did not load when its read failed (%s)", (lang, sentence) => {
    render(<LanguageProvider lang={lang} caseTypesUnavailable><form><CaseDetailsFields /></form></LanguageProvider>);
    const picker = screen.getByRole("combobox", { name: lang === "en" ? "Issue type" : "Tipo de asunto" });
    expect(within(picker).getAllByRole("option").map((option) => option.value)).toEqual([...BASE_STARTER_CASE_TYPES]);
    const note = screen.getByText(SPOKEN);
    expect(note).toHaveTextContent(sentence);
    expect(picker).toHaveAttribute("aria-describedby", note.id);
  });

  it("does not say so once the organization's list is there", () => {
    render(<LanguageProvider lang="en" caseTypes={catalog} caseTypesUnavailable><form><CaseDetailsFields /></form></LanguageProvider>);
    expect(screen.queryByText(SPOKEN)).toBeNull();
  });

  // The member data's flag is proven by running the loader
  // (tests/member-boot-budget.test.js); App's one wiring line stays pinned.
  it("hands the member data's flag to the language provider", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("src/App.jsx", "utf8")).toContain("caseTypesUnavailable={data.organizationCaseTypesUnavailable === true}");
  });
});

describe("the case CSV names each type the organization's way", () => {
  it.each([
    ["en", "Reference,Worker,Title,Issue type,Due,Status", ["GR-1,Ana Ruiz,Classroom visit,Evaluation,", "GR-2,Ben Cho,Late pay,Wages,", "GR-3,Cy Ode,Remote days,Telework,"]],
    ["es", "Referencia,Trabajador,Título,Tipo de asunto,Vence,Estado", ["GR-1,Ana Ruiz,Classroom visit,Evaluación,", "GR-2,Ben Cho,Late pay,Sueldos,", "GR-3,Cy Ode,Remote days,Teletrabajo,"]],
  ])("in the reader's language (%s)", (lang, header, starts) => {
    const rows = [
      { reference: "GR-1", memberName: "Ana Ruiz", title: "Classroom visit", caseType: "Evaluation", step: "", deadline: "", status: "" },
      { reference: "GR-2", memberName: "Ben Cho", title: "Late pay", caseType: "Pay", step: "", deadline: "", status: "" },
      { reference: "GR-3", memberName: "Cy Ode", title: "Remote days", caseType: "Telework", step: "", deadline: "", status: "" },
    ];
    const lines = serializeCaseCsv(rows, CASE_EXPORT_COLUMNS, organizationTranslator(lang, null, catalog)).split("\r\n");
    expect(lines[0]).toBe(header);
    starts.forEach((start, index) => expect(lines[index + 1].startsWith(start)).toBe(true));
  });
});
