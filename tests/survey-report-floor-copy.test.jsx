// REQ-UG-SURVEY-RESPONSE-FLOOR-25-SERVER-SIDE-20261104: a survey's
// own privacy floor still accepts 3 to 50, but the server never releases a
// report, export or response review below 25 unless the survey's creator
// waived that minimum before it opened (#13672). The survey editor and the
// published survey settings say so, in English and Spanish.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { SURVEY_AUTHORING_LIMITS, SURVEY_REPORT_MINIMUM } from "../src/features/engagement/surveyAuthoring.js";
import { surveyExportCsv, surveyExportTables } from "../src/features/engagement/surveyExport.js";
import { engagementApi } from "../src/features/engagement/api.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";

const EN = "Reports, exports and response review never go below 25 responses, even when this floor is lower, unless the survey's creator waives that minimum before the survey opens.";
const ES = "Los informes, las exportaciones y la revisión de respuestas nunca bajan de 25 respuestas, aunque este mínimo sea menor, salvo que la persona que creó la encuesta renuncie a ese mínimo antes de abrirla.";

const survey = {
  id: "survey-1", title: "Quarterly pulse", status: "open", cadence: "quarterly", periodKey: "2026-Q4",
  privacyMinResponses: 3, operationsState: "distributing", ownerUserId: null, opensAt: null, closesAt: null, reviewDueAt: null,
  coverage: {}, tasks: [], reviews: [],
};

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

beforeEach(() => {
  vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({ surveys: [survey], livePolls: [], channels: [], pulsePrompts: [], members: [] });
});

async function renderStaff(lang) {
  render(<LanguageProvider lang={lang}><StaffEngagement client={{}} /></LanguageProvider>);
  await screen.findByTestId("staff-engagement");
}

describe("survey report minimum copy", () => {
  it("names the server minimum, which sits above every floor a survey may choose", () => {
    expect(SURVEY_REPORT_MINIMUM).toBe(25);
    expect(SURVEY_AUTHORING_LIMITS.privacyMin).toBe(3);
    expect(SURVEY_AUTHORING_LIMITS.privacyMax).toBe(50);
    expect(translate("en", "engagement.privacyFloorReportMinimum", { minimum: SURVEY_REPORT_MINIMUM })).toBe(EN);
    expect(translate("es", "engagement.privacyFloorReportMinimum", { minimum: SURVEY_REPORT_MINIMUM })).toBe(ES);
  });

  it.each([["en", "New survey", "Privacy floor", EN], ["es", "Nueva encuesta", "Mínimo de respuestas para privacidad", ES]])(
    "states the minimum beside the floor in the %s survey editor", async (lang, newSurvey, floorLabel, copy) => {
      await renderStaff(lang);
      fireEvent.click(screen.getByRole("button", { name: newSurvey }));
      const editor = screen.getByRole("heading", { name: newSurvey }).closest("form");
      const floor = editor.querySelector('input[type="number"][min="3"][max="50"]');
      expect(floor).not.toBeNull();
      expect(floor.closest("label")).toHaveTextContent(floorLabel);
      expect(floor).toHaveAccessibleDescription(copy);
    });

  it.each([["en", "Owner, due dates and privacy floor", "Privacy floor", EN], ["es", "Responsable, fechas límite y mínimo de privacidad", "Mínimo de respuestas para privacidad", ES]])(
    "states the minimum beside the floor in the %s published survey settings", async (lang, summary, floorLabel, copy) => {
      await renderStaff(lang);
      fireEvent.click(await screen.findByText(summary));
      const floor = screen.getByLabelText(floorLabel);
      expect(floor).toHaveValue(3);
      expect(floor).toHaveAccessibleDescription(`${lang === "es" ? "Ingresa un número entero del 3 al 50." : "Enter a whole number from 3 to 50."} ${copy}`);
    });

  it.each([
    ["en", "Owner, due dates and privacy floor", "Privacy floor", "Save privacy floor", "Enter a whole number from 3 to 50.", "Change the privacy floor before saving."],
    ["es", "Responsable, fechas límite y mínimo de privacidad", "Mínimo de respuestas para privacidad", "Guardar mínimo de privacidad", "Ingresa un número entero del 3 al 50.", "Cambia el mínimo de privacidad antes de guardar."],
  ])("explains blocked privacy floor saves in %s", async (lang, summary, floorLabel, buttonLabel, range, unchanged) => {
    const save = vi.spyOn(engagementApi, "setSurveyPrivacyFloor").mockResolvedValue({});
    await renderStaff(lang);
    fireEvent.click(await screen.findByText(summary));
    const floor = screen.getByLabelText(floorLabel);
    const button = screen.getByRole("button", { name: buttonLabel });
    expect(button).toHaveAccessibleDescription(unchanged);
    expectRefusedEveryWay(button, unchanged, () => save.mock.calls.length > 0);
    fireEvent.change(floor, { target: { value: "51" } });
    expect(screen.getAllByText(range)).toHaveLength(1);
    expect(floor).toHaveAccessibleDescription(`${range} ${lang === "es" ? ES : EN}`);
    expect(button).toHaveAccessibleDescription(range);
    expect(button.nextElementSibling).toBeVisible();
    expectRefusedEveryWay(button, range, () => save.mock.calls.length > 0);
    expect(screen.getAllByRole("alert")).toEqual([button.nextElementSibling]);
    fireEvent.change(floor, { target: { value: "4" } });
    expect(floor).toHaveAccessibleDescription(`${range} ${lang === "es" ? ES : EN}`);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.any(Object), survey.id, 4);
    await screen.findByRole("button", { name: buttonLabel });
  });
});

// #13672: the survey's creator
// waives the 25 minimum with a checkbox under the floor field; the server
// offers it (floorWaivable) only to the creator, before the survey opens, or
// to turn an existing waiver off.
describe("the creator's waiver of the 25 minimum", () => {
  const settings = (lang) => (lang === "es" ? "Responsable, fechas límite y mínimo de privacidad" : "Owner, due dates and privacy floor");
  const mockSurvey = (fields) => engagementApi.loadStaff.mockResolvedValue({ surveys: [{ ...survey, status: "draft", ...fields }], livePolls: [], channels: [], pulsePrompts: [], members: [] });

  it.each([["en", "Waive the 25 minimum for this survey"], ["es", "Renunciar al mínimo de 25 para esta encuesta"]])(
    "offers the %s checkbox under the floor to the creator of a draft and saves it", async (lang, label) => {
      mockSurvey({ floorWaivable: true, floorWaived: false });
      const save = vi.spyOn(engagementApi, "setSurveyFloorWaiver").mockResolvedValue({});
      await renderStaff(lang);
      fireEvent.click(await screen.findByText(settings(lang)));
      const box = screen.getByRole("checkbox", { name: label });
      expect(box).not.toBeChecked();
      expect(box).toHaveAccessibleDescription(lang === "es" ? ES : EN);
      fireEvent.click(box);
      expect(save).toHaveBeenCalledExactlyOnceWith(expect.any(Object), survey.id, true);
    });

  it("does not waive against a different saved floor while the creator edits it", async () => {
    mockSurvey({ floorWaivable: true, floorWaived: false });
    await renderStaff("en");
    fireEvent.click(await screen.findByText(settings("en")));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Privacy floor" }), { target: { value: "8" } });
    const box = screen.getByRole("checkbox", { name: "Waive the 25 minimum for this survey" });
    expect(box).toBeDisabled();
    expect(box).toHaveAccessibleDescription(/Save the privacy floor before waiving/);
  });

  it("lets the creator turn a waiver off, and says the floor in use", async () => {
    mockSurvey({ status: "open", floorWaivable: true, floorWaived: true, privacyMinResponses: 8 });
    vi.spyOn(engagementApi, "loadSurveyReport").mockResolvedValue({
      surveyId: survey.id, available: true, responseCount: 8, privacyMinResponses: 8,
      questions: [{ id: "q", label: "Shift choice", type: "radio", answered: 2, withheld: false, distribution: [{ value: "Day", count: 2 }] }],
    });
    const save = vi.spyOn(engagementApi, "setSurveyFloorWaiver").mockResolvedValue({});
    await renderStaff("en");
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    expect(await screen.findByText("Shift choice")).toBeInTheDocument();
    fireEvent.click(await screen.findByText(settings("en")));
    const box = screen.getByRole("checkbox", { name: "Waive the 25 minimum for this survey" });
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleDescription("The 25 minimum is waived: reports, exports and response review use this survey's own floor.");
    mockSurvey({ status: "open", floorWaivable: false, floorWaived: false, privacyMinResponses: 8 });
    fireEvent.click(box);
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.any(Object), survey.id, false);
    await waitFor(() => expect(screen.queryByText("Shift choice")).not.toBeInTheDocument());
  });

  it("shows no checkbox to anyone else, and tells them when the creator waived the minimum", async () => {
    mockSurvey({ status: "open", floorWaivable: false, floorWaived: true });
    await renderStaff("en");
    fireEvent.click(await screen.findByText(settings("en")));
    expect(screen.queryByRole("checkbox", { name: /Waive the 25 minimum/ })).not.toBeInTheDocument();
    expect(screen.getByText("The survey's creator waived the 25 minimum.")).toBeInTheDocument();
  });

  it("shows nothing new on a survey that is not waived and not the caller's to waive", async () => {
    mockSurvey({ status: "open", floorWaivable: false, floorWaived: false });
    await renderStaff("en");
    fireEvent.click(await screen.findByText(settings("en")));
    expect(screen.queryByRole("checkbox", { name: /Waive the 25 minimum/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/waived the 25 minimum/)).not.toBeInTheDocument();
  });

  it("tells the people answering, in English and Spanish", () => {
    expect(translate("en", "engagement.member.floorWaived", { minimum: 25 })).toBe("This survey may show results when fewer than 25 people have answered.");
    expect(translate("es", "engagement.member.floorWaived", { minimum: 25 })).toBe("Esta encuesta puede mostrar resultados cuando menos de 25 personas han respondido.");
  });
});

// The server withholds a question answered by fewer than
// the floor, and leaves its answers out of every exported response row.
describe("a withheld survey question", () => {
  const report = {
    surveyId: "survey-1", title: "Quarterly pulse", available: true, responseCount: 25, privacyMinResponses: 25,
    questions: [
      { id: "q1", label: "Enough staff?", type: "yes_no", withheld: false, answered: 25, distribution: [{ value: "yes", count: 25 }] },
      { id: "q2", label: "Optional note", type: "paragraph", withheld: true, answered: null, distribution: [] },
    ],
    responses: [{ responseId: "r1", submittedAt: "2026-11-04T10:00:00Z", answers: { q1: "yes" } }],
  };

  it.each([["en", "Report", "Withheld: fewer than 25 people answered this question."], ["es", "Informe", "Oculta: menos de 25 personas respondieron esta pregunta."]])(
    "says so in the %s report instead of an answer count", async (lang, button, copy) => {
      vi.spyOn(engagementApi, "loadSurveyReport").mockResolvedValue(report);
      await renderStaff(lang);
      fireEvent.click(screen.getByRole("button", { name: button }));
      expect(await screen.findByText(copy)).toBeInTheDocument();
      expect(screen.getByText("Optional note")).toBeInTheDocument();
    });

  // #13433: a "select all that apply" reason chosen by fewer than the floor
  // comes back withheld (no count); the report says so, never "null" or zero.
  it.each([["en", "Report", "Return to office: Hidden: fewer than 25 chose this."], ["es", "Informe", "Return to office: Oculta: menos de 25 la eligieron."]])(
    "says a withheld reason is hidden in the %s report", async (lang, button, copy) => {
      vi.spyOn(engagementApi, "loadSurveyReport").mockResolvedValue({
        surveyId: "survey-1", available: true, responseCount: 40, privacyMinResponses: 25,
        questions: [{ id: "reasons", label: "Why leave?", type: "checkbox", withheld: false, answered: 40, options: [],
          distribution: [{ value: "Pay", count: 30 }, { value: "Workload", count: 26 }, { value: "Return to office", count: null, withheld: true }] }],
      });
      await renderStaff(lang);
      fireEvent.click(screen.getByRole("button", { name: button }));
      expect(await screen.findByText((text) => text.includes(copy))).toBeInTheDocument();
      expect(screen.queryByText((text) => text.includes("null"))).toBeNull();
    });

  // #13433: a withheld reason reaches the export too; the
  // Summary sheet names it withheld in the report's words, never 0 or blank.
  it.each([["en", "Hidden: fewer than 25 chose this."], ["es", "Oculta: menos de 25 la eligieron."]])(
    "names a withheld reason in the %s export summary", (lang, copy) => {
      const t = (key, vars) => translate(lang, key, vars);
      const payload = {
        title: "Why leave", responseCount: 40, privacyMinResponses: 25, responses: [],
        questions: [{ id: "reasons", label: "Why leave?", type: "checkbox", withheld: false, answered: 39,
          distribution: [{ value: "Pay", count: 30 }, { value: "Return to office", count: null, withheld: true }, { value: "Workload", count: 26 }] }],
      };
      const rows = surveyExportTables(payload, t).summary.slice(-3);
      expect(rows).toEqual([["Why leave?", 39, "Pay", 30], ["", "", "Return to office", copy], ["", "", "Workload", 26]]);
      expect(rows.flat()).not.toContain(0);
    });

  it("says so in the export summary and leaves its response column empty", () => {
    const t = (key, vars) => translate("en", key, vars);
    const { summary, responses } = surveyExportTables(report, t);
    expect(summary).toEqual(expect.arrayContaining([["Enough staff?", 25, "yes", 25], ["Optional note", "Withheld: fewer than 25 people answered this question.", "", ""]]));
    expect(responses[1]).toEqual(["r1", "Nov 4, 2026, 5:00 AM EST", "yes", ""]);
    expect(surveyExportCsv(report, t).split("\n")[1]).toBe('"r1","Nov 4, 2026, 5:00 AM EST","yes",""');
  });
});
