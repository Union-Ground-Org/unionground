// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, web reads of
// localized records, slice 3 (Forms): a form template's text, the filing
// PDF's copy and the Admin template list take the reader's language from the
// shared list through the one rule in bilingualContent.js. English and
// Spanish read as before; blank or whitespace Spanish shows the English. The
// stub third language exists only inside this test.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminFormTemplateEditor } from "../src/components/AdminFormTemplateEditor.jsx";
import { renderFormFilingPdf } from "../src/lib/formFilingPdf.js";
import { templateFromDbRow } from "../src/lib/formTemplates.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(() => {
  cleanup();
  vi.doUnmock("../src/lib/languages.js");
  vi.resetModules();
});

const row = (labelEs, stepEs) => ({
  key: "grievance", version: 2, label_en: "Workplace issue report", label_es: labelEs,
  blurb_en: "Report a contract violation.", blurb_es: "Reporta una violación del contrato.", icon: "⚖", points: 25,
  active: true, sort: 1,
  field_schema: { steps: [{ title: { en: "The issue", es: stepEs }, fields: [{ key: "summary", type: "text", label: { en: "Issue summary", es: "Resumen del asunto" } }] }] },
});

describe("form template text", () => {
  it("reads English and Spanish as before", () => {
    const english = templateFromDbRow(row("Reporte de asunto laboral", "El asunto"), "en");
    expect([english.titleKey, english.steps[0].titleKey, english.steps[0].fields[0].labelKey]).toEqual(["Workplace issue report", "The issue", "Issue summary"]);
    const spanish = templateFromDbRow(row("Reporte de asunto laboral", "El asunto"), "es");
    expect([spanish.titleKey, spanish.steps[0].titleKey, spanish.steps[0].fields[0].labelKey]).toEqual(["Reporte de asunto laboral", "El asunto", "Resumen del asunto"]);
  });

  it("shows the English to a Spanish reader when the Spanish is blank, and to a reader of an unshipped language", () => {
    for (const blank of ["", "   ", null, undefined]) {
      const spanish = templateFromDbRow(row(blank, blank), "es");
      expect([spanish.titleKey, spanish.steps[0].titleKey]).toEqual(["Workplace issue report", "The issue"]);
    }
    expect(templateFromDbRow(row("Reporte de asunto laboral", "El asunto"), "fr").titleKey).toBe("Workplace issue report");
  });

  it("reads a further shipped language's own text, never the Spanish", async () => {
    vi.resetModules();
    vi.doMock("../src/lib/languages.js", async (importOriginal) => {
      const real = await importOriginal();
      const languages = Object.freeze([...real.SHIPPED_LANGUAGES, "xx"]);
      return { ...real, SHIPPED_LANGUAGES: languages, isShippedLanguage: (code) => real.isShippedLanguage(code, languages) };
    });
    const { templateFromDbRow: stubbed } = await import("../src/lib/formTemplates.js");
    const template = stubbed({ ...row("Reporte de asunto laboral", "El asunto"), field_schema: { steps: [{ title: { en: "The issue", es: "El asunto", xx: "Stub issue" }, fields: [] }] } }, "xx");
    expect(template.steps[0].titleKey).toBe("Stub issue");
    expect(template.titleKey).toBe("Workplace issue report");
  });
});

describe("filing PDF copy", () => {
  const textOf = (bytes) => new TextDecoder("windows-1252").decode(bytes);
  const payload = (labelEs) => ({
    form: { id: "f2010001-1111-4111-8111-111111111111", template_key: "grievance", template_version: 2, status: "approved", answers: { summary: "Short staffing" } },
    template: { label_en: "Workplace issue report", label_es: labelEs, field_schema: { steps: [{ title: { en: "The issue", es: "El asunto" }, fields: [{ key: "summary", type: "text", label: { en: "Issue summary", es: "   " } }] }] } },
    signatures: [], cosigners: [], attachments: [],
    approval: { approvedBy: "steward-1", approvedAt: "2026-08-12T15:00:00.000Z", reviewerName: "Alex Steward", note: "", artifactDigest: "abc" },
  });

  it("prints the Spanish copy for Spanish and the English copy for any language outside the list", () => {
    expect(textOf(renderFormFilingPdf(payload("Reporte de asunto laboral"), "es"))).toContain("Copia oficial de presentación de Union Ground");
    const french = textOf(renderFormFilingPdf(payload("Reporte de asunto laboral"), "fr"));
    expect(french).toContain("Workplace issue report");
    expect(french).not.toContain("Copia oficial");
    expect(Buffer.from(renderFormFilingPdf(payload("Reporte de asunto laboral"), "fr")).equals(Buffer.from(renderFormFilingPdf(payload("Reporte de asunto laboral"), "en")))).toBe(true);
  });

  it("prints English where the Spanish is blank or whitespace", () => {
    const pdf = textOf(renderFormFilingPdf(payload(""), "es"));
    expect(pdf).toContain("Workplace issue report");
    expect(pdf).toContain("Issue summary");
    expect(pdf).toContain("El asunto");
  });
});

describe("Admin form template list", () => {
  const api = (rows) => ({
    loadFormTemplates: vi.fn().mockResolvedValue(rows),
    upsertFormTemplate: vi.fn(), deactivateFormTemplate: vi.fn(), reactivateFormTemplate: vi.fn(),
  });
  const show = (lang, rows) => render(<LanguageProvider lang={lang}><AdminFormTemplateEditor api={api(rows)} demo={false} /></LanguageProvider>);

  it("names and describes each template in the reader's language", async () => {
    show("es", [row("Reporte de asunto laboral", "El asunto")]);
    expect(await screen.findByRole("heading", { name: "Reporte de asunto laboral" })).toBeInTheDocument();
    expect(screen.getByText("Reporta una violación del contrato.")).toBeInTheDocument();
  });

  it("describes a template in English when its Spanish description is blank", async () => {
    show("es", [{ ...row("Reporte de asunto laboral", "El asunto"), blurb_es: "  " }]);
    expect(await screen.findByRole("heading", { name: "Reporte de asunto laboral" })).toBeInTheDocument();
    expect(screen.getByText("Report a contract violation.")).toBeInTheDocument();
  });
});
