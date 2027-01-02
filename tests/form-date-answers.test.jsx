// BUG-UNIONGROUND-FORM-DATE-ANSWERS-SHOWN-RAW-20261125 (seed walk 33b): a
// steward opening a submitted form read the shift date as 2026-09-17, the
// stored value. Every website place that shows a submitted form's answers now
// writes a date answer the way the product writes dates, in the language on
// screen; a stored value that is not a date still shows as stored. Fictional
// people and forms only.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FormAnswerReview } from "../src/components/FormAnswerReview.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { formatCalendarDay } from "../src/lib/i18n/zonedDates.js";
import { renderFormFilingPdf } from "../src/lib/formFilingPdf.js";
import { StewardView } from "../src/views/StewardView.jsx";

const STORED = "2026-09-17";
const LANGS = [["en", "Sep 17, 2026"], ["es", null]];
const written = (lang) => formatCalendarDay(STORED, lang);

describe("submitted form date answers read as dates (seed walk 33b)", () => {
  it.each(LANGS)("the shared answer review writes a date answer as a date (%s)", (lang, english) => {
    const template = { steps: [{ fields: [
      { key: "shift_date", type: "date", labelKey: "Shift date" },
      { key: "other_date", type: "date", labelKey: "Other date" },
      { key: "note", type: "text", labelKey: "Note" },
    ] }] };
    render(<LanguageProvider lang={lang}>
      <FormAnswerReview template={template} answers={{ shift_date: STORED, other_date: "around noon", note: "2026-09-17 shift" }} t={(key) => key} lead={false} />
    </LanguageProvider>);
    if (english) expect(written(lang)).toBe(english);
    expect(written(lang)).not.toBe("");
    expect(screen.getByText(written(lang))).toBeInTheDocument();
    // A date answer that is not a date, and a text answer, show as stored.
    expect(screen.getByText("around noon")).toBeInTheDocument();
    expect(screen.getByText("2026-09-17 shift")).toBeInTheDocument();
    expect(screen.queryByText(STORED)).not.toBeInTheDocument();
  });

  it.each(LANGS)("the steward's Forms review writes a date answer as a date (%s)", async (lang) => {
    const form = {
      id: "form-overtime-1", userId: "member-lena", memberName: "Lena Ortiz", memberInitials: "LO", title: "Grievance",
      status: "submitted", templateKey: "grievance",
      answers: { incident_date: STORED, summary: "Held over past the end of shift." },
      createdAt: "2026-09-18T12:00:00Z", submittedAt: "2026-09-18T12:00:00Z", updatedAt: "2026-09-18T12:00:00Z",
    };
    const desk = {
      queue: [], threads: [], formsInbox: [form], formsTotal: 1, broadcasts: [], caseload: [],
      kpis: { openRequests: 0, membersCovered: 12, awaitingReply: 0, broadcasts30d: 0 },
    };
    const api = { loadDesk: vi.fn().mockResolvedValue(desk) };
    render(<LanguageProvider lang={lang}>
      <StewardView data={{ member: { id: "steward-1" }, events: [] }} api={api} onNotice={vi.fn()} />
    </LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /Lena Ortiz/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(written(lang))).toBeInTheDocument();
    expect(within(dialog).queryByText(STORED)).not.toBeInTheDocument();
    expect(within(dialog).getByText("Held over past the end of shift.")).toBeInTheDocument();
  });

  it.each(LANGS)("the filing PDF prints a date answer as a date (%s)", (lang) => {
    const payload = {
      form: { id: "f2010001-2222-4222-8222-222222222222", template_key: "overtime_holdover", template_version: 1, status: "approved",
        answers: { shift_date: STORED, return_date: "not set yet" } },
      template: { label_en: "Overtime holdover report", label_es: "Informe de horas extra", field_schema: { steps: [{
        title: { en: "Shift", es: "Turno" },
        fields: [
          { key: "shift_date", type: "date", label: { en: "Shift date", es: "Fecha del turno" } },
          { key: "return_date", type: "date", label: { en: "Return date", es: "Fecha de regreso" } },
        ],
      }] } },
      filer: { id: "filer-1", name: "Lena Ortiz" },
      filerSignature: null, cosigners: [], attachments: [],
      approval: { approvedBy: "steward-1", approvedAt: "2026-09-18T15:00:00.000Z", reviewerName: "Sam Steward", note: "", artifactDigest: "abc123artifact" },
    };
    const pdf = new TextDecoder("windows-1252").decode(renderFormFilingPdf(payload, lang));
    expect(pdf).toContain(`${lang === "es" ? "Fecha del turno" : "Shift date"}: ${written(lang)}`);
    expect(pdf).toContain(`${lang === "es" ? "Fecha de regreso" : "Return date"}: not set yet`);
    expect(pdf).not.toContain(STORED);
  });
});

// The steward's Forms review also printed a choice answer's stored option
// value ("parent", "mon, wed") where the member's copy and the filing PDF
// show the option's label. Fictional people and forms only.
describe("submitted form choice answers read as their labels in the steward's Forms review", () => {
  it.each([
    ["en", { days: "Mon, Wed, sat_custom", relationship: "Parent" }],
    ["es", { days: "Lun, Mié, sat_custom", relationship: "Padre/madre" }],
  ])("names select, radio and multiselect answers by their option labels (%s)", async (lang, expected) => {
    const base = { memberInitials: "LO", status: "submitted", createdAt: "2026-09-18T12:00:00Z", submittedAt: "2026-09-18T12:00:00Z", updatedAt: "2026-09-18T12:00:00Z" };
    const telework = { ...base, id: "form-telework-1", userId: "member-lena", memberName: "Lena Ortiz", title: "Alternative work", templateKey: "alt_work",
      // schedule is a text field with no options: a list answer there reads as Main joins it.
      answers: { requested: "Telework two days a week", telework_days: ["mon", "wed", "sat_custom"], schedule: ["Days", null, "Nights"] } };
    const leave = { ...base, id: "form-leave-1", userId: "member-ravi", memberName: "Ravi Mendes", title: "Family leave", templateKey: "fmla_family",
      answers: { relationship: "parent" } };
    const desk = {
      queue: [], threads: [], formsInbox: [telework, leave], formsTotal: 2, broadcasts: [], caseload: [],
      kpis: { openRequests: 0, membersCovered: 12, awaitingReply: 0, broadcasts30d: 0 },
    };
    render(<LanguageProvider lang={lang}>
      <StewardView data={{ member: { id: "steward-1" }, events: [] }} api={{ loadDesk: vi.fn().mockResolvedValue(desk) }} onNotice={vi.fn()} />
    </LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /Lena Ortiz/ }));
    let dialog = await screen.findByRole("dialog");
    // A stored value with no option (sat_custom) still shows as stored.
    expect(within(dialog).getByText(expected.days)).toBeInTheDocument();
    expect(within(dialog).queryByText(/mon, wed/)).not.toBeInTheDocument();
    expect(within(dialog).getByText("Days, , Nights")).toBeInTheDocument();
    fireEvent.click(within(dialog).getAllByRole("button").find((button) => /close|cerrar/i.test(button.getAttribute("aria-label") || button.textContent)));
    fireEvent.click(await screen.findByRole("button", { name: /Ravi Mendes/ }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(expected.relationship)).toBeInTheDocument();
    expect(within(dialog).queryByText("parent")).not.toBeInTheDocument();
  });
});
