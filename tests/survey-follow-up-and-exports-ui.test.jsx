// REQ-UG-SURVEY-ESCALATION-AND-FOLLOWUP-TASKS-20261001 and
// REQ-UG-SURVEY-AND-FILTERED-EXPORTS-XLSX-20261001: staff see the derived
// survey attention, export CSV/XLSX for a date range (the server refuses a
// range below the privacy floor), and administrators get XLSX filtered
// exports while the switch is on.
import { strFromU8, unzipSync } from "fflate";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { surveyExportCsv, surveyExportTables, surveyExportXlsx, surveyExportFileName } from "../src/features/engagement/surveyExport.js";
import { InstitutionalRecordsPanel } from "../src/features/institutionalRecords/InstitutionalRecordsPanel.jsx";
import { organizationExportTable } from "../src/lib/institutionalRecordsApi.js";
import { buildXlsxWorkbook, columnName, sheetName } from "../src/lib/xlsxWorkbook.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue, t as translate } from "../src/lib/i18n.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const t = (key, vars) => translate("en", key, vars);
const survey = { id: "survey-1", title: "Workplace check-in", cadence: "one_off", status: "open", coverage: { total: 5 }, tasks: [], reviews: [] };
const exportPayload = {
  surveyId: "survey-1", title: "Workplace check-in", available: true, responseCount: 3, privacyMinResponses: 3,
  from: "2026-09-01T00:00:00.000Z", to: null, generatedAt: "2026-10-01T12:00:00Z", format: "csv",
  questions: [{ id: "q1", label: "Biggest issue?", answered: 3, distribution: [{ value: "Pay", count: 2 }, { value: "Safety", count: 1 }] }],
  responses: [
    { responseId: "r1", submittedAt: "2026-09-02T00:00:00Z", answers: { q1: "Pay" } },
    { responseId: "r2", submittedAt: "2026-09-03T00:00:00Z", answers: { q1: "=HYPERLINK(\"x\")" } },
  ],
};

function readWorkbook(bytes) {
  const files = unzipSync(bytes);
  return Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strFromU8(data)]));
}

function readDownload(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe("xlsx workbook writer", () => {
  it("writes a valid package with inline text, typed numbers and escaped markup", () => {
    const files = readWorkbook(buildXlsxWorkbook([{ name: "Data", rows: [["=SUM(A1)", 7, true, "<b>&", null]] }]));
    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml",
    ]);
    const sheet = files["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain('<c r="A1" t="inlineStr"><is><t xml:space="preserve">=SUM(A1)</t></is></c>');
    expect(sheet).not.toContain("<f>");
    expect(sheet).toContain('<c r="B1"><v>7</v></c>');
    expect(sheet).toContain('<c r="C1" t="b"><v>1</v></c>');
    expect(sheet).toContain("&lt;b&gt;&amp;");
    expect(files["xl/workbook.xml"]).toContain('<sheet name="Data" sheetId="1" r:id="rId1"/>');
  });

  it("names columns and sheets the way spreadsheets require", () => {
    expect([columnName(0), columnName(25), columnName(26), columnName(701)]).toEqual(["A", "Z", "AA", "ZZ"]);
    const used = new Set();
    expect(sheetName("a/b:c", used)).toBe("a b c");
    expect(sheetName("A/B:C", used)).toBe("A B C 2");
    expect(sheetName("x".repeat(40), new Set())).toHaveLength(31);
  });
});

describe("survey export files", () => {
  it("builds the response table and summary from the server rows", () => {
    const { summary, responses } = surveyExportTables(exportPayload, t);
    expect(responses[0]).toEqual(["Response", "Submitted", "Biggest issue?"]);
    expect(responses).toHaveLength(3);
    expect(summary).toEqual(expect.arrayContaining([["Biggest issue?", 3, "Pay", 2], ["", "", "Safety", 1]]));
    const csv = surveyExportCsv(exportPayload, t);
    expect(csv.split("\n")[2]).toContain("\"'=HYPERLINK(\"\"x\"\")\"");
    const files = readWorkbook(surveyExportXlsx(exportPayload, t));
    expect(files["xl/workbook.xml"]).toContain('name="Summary"');
    expect(files["xl/workbook.xml"]).toContain('name="Responses"');
    expect(surveyExportFileName("Workplace check-in!", "xlsx")).toBe("Workplace_check_in_results.xlsx");
  });

  it("flattens filtered organization exports for XLSX", () => {
    expect(organizationExportTable({ rows: [{ domain: "members", occurredAt: "2026-09-01", values: { name: "A", tags: ["x"] } }] }))
      .toEqual([["domain", "occurredAt", "name", "tags"], ["members", "2026-09-01", "A", "[\"x\"]"]]);
  });
});

function staffClient({ attention, exportResult, exportError, jsonError, reportError, surveys = [survey], surveyDraft } = {}) {
  return {
    rpc: vi.fn(async (name) => {
      if (name === "get_staff_engagement_snapshot") return { data: { surveys, livePolls: [], pulsePrompts: [], channels: [], members: [], presence: { online: 0 }, delivery: {} }, error: null };
      if (name === "get_organization_survey_draft") return { data: surveyDraft, error: null };
      if (name === "get_survey_operations_attention") return { data: attention ?? { exports: true, surveys: [] }, error: null };
      if (name === "get_organization_survey_report_window" && reportError) return { data: null, error: reportError };
      if (name === "get_organization_survey_report" || name === "get_organization_survey_report_window") return { data: { ...exportPayload, responses: undefined }, error: null };
      if (name === "export_organization_survey_window") return exportError ? { data: null, error: exportError } : { data: exportResult ?? exportPayload, error: null };
      if (name === "export_organization_survey_results") return jsonError ? { data: null, error: jsonError } : { data: exportPayload, error: null };
      return { data: {}, error: null };
    }),
  };
}

describe("staff survey attention and exports", () => {
  it.each(["en", "es"])("explains a refused partial range and reloads the whole survey in %s", async (lang) => {
    const client = staffClient({ reportError: { code: "22023", message: "survey report requires whole survey" } });
    const label = (key) => translate(lang, `engagement.${key}`);
    render(<LanguageProvider lang={lang}><StaffEngagement client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: label("report") }));
    expect(await screen.findByText("Biggest issue?")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(label("reportFrom")), { target: { value: "2026-09-02" } });
    fireEvent.click(screen.getByRole("button", { name: label("applyRange") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(label("reportWholeSurveyRequired"));
    expect(screen.queryByText("Biggest issue?")).not.toBeInTheDocument();
    expect(screen.getByLabelText(label("reportFrom"))).toHaveValue("2026-09-02");
    expect(screen.getByRole("button", { name: label("exportCsv") })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: label("reportWholeSurvey") }));
    expect(await screen.findByText("Biggest issue?")).toBeInTheDocument();
    expect(screen.getByLabelText(label("reportFrom"))).toHaveValue("");
    expect(screen.getByLabelText(label("reportTo"))).toHaveValue("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(client.rpc.mock.calls.filter(([name]) => name === "get_organization_survey_report")).toHaveLength(2);
  });

  it.each(["en", "es"])("explains the same refusal when exporting a partial range in %s", async (lang) => {
    const client = staffClient({ exportError: { code: "22023", message: "survey report requires whole survey" } });
    const label = (key) => translate(lang, `engagement.${key}`);
    render(<LanguageProvider lang={lang}><StaffEngagement client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: label("report") }));
    fireEvent.change(await screen.findByLabelText(label("reportTo")), { target: { value: "2026-09-02" } });
    fireEvent.click(screen.getByRole("button", { name: label("exportCsv") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(label("reportWholeSurveyRequired"));
    expect(screen.getByRole("button", { name: label("reportWholeSurvey") })).toBeEnabled();
  });

  it("keeps generic report failures separate from a privacy refusal and allows retry", async () => {
    const client = staffClient({ reportError: { code: "57014", message: "statement timeout" } });
    render(<StaffEngagement client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Report" }));
    fireEvent.change(await screen.findByLabelText("Submitted from"), { target: { value: "2026-09-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Update report" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(catalogue.en["engagement.reportFailed"]);
    expect(screen.queryByText(catalogue.en["engagement.reportWholeSurveyRequired"])).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use whole survey" }));
    expect(await screen.findByText("Biggest issue?")).toBeInTheDocument();
  });

  it("shows the derived escalation, low-response follow-up and reminder state", async () => {
    render(<StaffEngagement client={staffClient({ attention: { exports: true, surveys: [{
      surveyId: "survey-1",
      escalation: { level: "elevated", reason: "coverage_unassigned", thresholdDays: 2, recommendedAction: "claim_coverage" },
      lowResponse: { state: "no_responses", threshold: 3, due: true },
      reminder: { due: true, dueAt: "2026-09-02T00:00:00Z", cadenceDays: 1, scheduledSending: false },
    }] } })} />);
    expect(await screen.findByText(/No staff member owns this survey after 2 days/)).toBeInTheDocument();
    expect(screen.getByText(catalogue.en["engagement.level.elevated"])).toBeInTheDocument();
    expect(screen.getByText(catalogue.en["engagement.followUpNoResponses"])).toBeInTheDocument();
    expect(screen.getByText(/A reminder is due\. Press Remind to send it\./)).toBeInTheDocument();
  });

  // #9529: a quarterly survey card names its period in words, as the member
  // screen does, never the raw 2026-Q4 key.
  it.each([
    ["en", "fourth quarter of 2026"],
    ["es", "cuarto trimestre de 2026"],
  ])("names the quarterly survey period in words in %s", async (lang, period) => {
    const quarterly = { ...survey, cadence: "quarterly", periodKey: "2026-Q4" };
    render(<LanguageProvider lang={lang}><StaffEngagement client={staffClient({ surveys: [quarterly] })} /></LanguageProvider>);
    expect(await screen.findByText(period)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/2026-Q4/);
  });

  // Card copy names a quarter when the key carries
  // one; a custom identifier belongs only in the editor.
  it.each([
    ["en", "2026-Q4:legacy-8q", "fourth quarter of 2026"],
    ["es", "2026-Q4:legacy-8q", "cuarto trimestre de 2026"],
    ["en", "fy2027-h1", "Quarterly"],
    ["es", "fy2027-h1", "Trimestral"],
  ])("keeps a custom quarterly key off the card in %s (%s)", async (lang, periodKey, kicker) => {
    const quarterly = { ...survey, cadence: "quarterly", periodKey };
    render(<LanguageProvider lang={lang}><StaffEngagement client={staffClient({ surveys: [quarterly] })} /></LanguageProvider>);
    await screen.findByRole("heading", { name: survey.title });
    expect([...document.querySelectorAll(".eng-kicker")].some((node) => node.textContent === kicker)).toBe(true);
    expect(document.body.textContent).not.toContain(periodKey);
  });

  it.each(["en", "es"])("retains the exact quarterly key in the editor in %s", async (lang) => {
    const draft = { ...survey, cadence: "quarterly", status: "draft", periodKey: "2026-Q4:legacy-8q" };
    const client = staffClient({ surveys: [draft], surveyDraft: draft });
    render(<LanguageProvider lang={lang}><StaffEngagement client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "engagement.edit"), exact: true }));
    expect(await screen.findByLabelText(translate(lang, "engagement.periodKey"))).toHaveValue(draft.periodKey);
  });

  it("exports CSV and XLSX for the chosen date range", async () => {
    const createObjectURL = vi.fn(() => "blob:survey");
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      const client = staffClient();
      render(<StaffEngagement client={client} />);
      fireEvent.click(await screen.findByRole("button", { name: "Report" }));
      fireEvent.change(await screen.findByLabelText("Submitted from"), { target: { value: "2026-09-01" } });
      fireEvent.click(screen.getByRole("button", { name: "Update report" }));
      await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("get_organization_survey_report_window", {
        p_survey_id: "survey-1", p_from: "2026-09-01T04:00:00.000Z" /* midnight in New York, the group's clock */, p_to: null,
      }));
      fireEvent.click(await screen.findByRole("button", { name: "Export XLSX" }));
      await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("export_organization_survey_window", {
        p_survey_id: "survey-1", p_from: "2026-09-01T04:00:00.000Z" /* midnight in New York, the group's clock */, p_to: null, p_format: "xlsx",
      }));
      await waitFor(() => expect(click).toHaveBeenCalledOnce());
      fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
      await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("export_organization_survey_window", expect.objectContaining({ p_format: "csv" })));
    } finally {
      click.mockRestore();
    }
  });

  it.each([
    ["en", "2026-03-08T07:30:00Z", "Mar 8, 2026, 3:30 AM EDT"],
    ["es", "2026-11-01T06:30:00Z", "1 nov 2026, 1:30 a. m. EST"],
  ])("downloads survey timestamps in the reader's language during a clock change (%s)", async (lang, instant, displayed) => {
    const createObjectURL = vi.fn(() => "blob:survey");
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const client = staffClient({
      exportResult: { ...exportPayload, generatedAt: instant, responses: [{ responseId: "r1", submittedAt: instant }] },
    });
    const label = (key) => translate(lang, `engagement.${key}`);
    try {
      render(<LanguageProvider lang={lang}><StaffEngagement client={client} /></LanguageProvider>);
      fireEvent.click(await screen.findByRole("button", { name: label("report") }));
      fireEvent.click(await screen.findByRole("button", { name: label("exportCsv") }));
      await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
      const csv = strFromU8(await readDownload(createObjectURL.mock.calls[0][0]));
      expect(csv).toContain(displayed);
      expect(csv).not.toContain(instant);

      fireEvent.click(screen.getByRole("button", { name: label("exportXlsx") }));
      await waitFor(() => expect(click).toHaveBeenCalledTimes(2));
      const sheets = readWorkbook(await readDownload(createObjectURL.mock.calls[1][0]));
      expect(sheets["xl/worksheets/sheet1.xml"]).toContain(displayed);
      expect(sheets["xl/worksheets/sheet2.xml"]).toContain(displayed);
    } finally {
      click.mockRestore();
    }
  });

  it("explains a range that falls below the privacy floor", async () => {
    render(<StaffEngagement client={staffClient({ exportError: { code: "22023", message: "privacy floor not met" } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Report" }));
    fireEvent.click(await screen.findByRole("button", { name: "Export CSV" }));
    expect(await screen.findByText(catalogue.en["engagement.exportBelowFloor"])).toBeInTheDocument();
  });

  // #9895 (W8-14 of #9463): Export JSON used to await the export with no
  // catch, so a refused export showed nothing at all.
  it("says when the JSON export fails, and says when it downloaded", async () => {
    render(<StaffEngagement client={staffClient({ jsonError: { code: "42501", message: "not allowed" } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Report" }));
    fireEvent.click(await screen.findByRole("button", { name: "Export JSON" }));
    expect(await screen.findByText(catalogue.en["engagement.exportFailed"])).toBeInTheDocument();
    cleanup();
    const createObjectURL = vi.fn(() => "blob:survey");
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      const client = staffClient();
      render(<StaffEngagement client={client} />);
      fireEvent.click(await screen.findByRole("button", { name: "Report" }));
      const json = await screen.findByRole("button", { name: "Export JSON" });
      fireEvent.click(json);
      fireEvent.click(json);
      expect(await screen.findByText(catalogue.en["engagement.exportDownloaded"])).toBeInTheDocument();
      expect(client.rpc.mock.calls.filter(([name]) => name === "export_organization_survey_results")).toEqual([["export_organization_survey_results", { p_survey_id: "survey-1" }]]);
      expect(click).toHaveBeenCalledOnce();
    } finally {
      click.mockRestore();
    }
  });

  it.each([
    ["en", "The export didn’t finish. Try again."],
    ["es", "La exportación no terminó. Inténtalo de nuevo."],
  ])("puts the failed export beside the report controls (%s)", async (lang, message) => {
    const client = staffClient({ jsonError: { code: "42501", message: "not allowed" } });
    render(<LanguageProvider lang={lang}><StaffEngagement client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "engagement.report") }));
    const button = await screen.findByRole("button", { name: translate(lang, "engagement.exportJson") });
    fireEvent.click(button);
    const alert = await screen.findByText(message, { selector: "[role=alert]" });
    expect(button.closest(".eng-report")).toContainElement(alert);
  });

  // #9895: the JSON export sends no range and its server function never
  // refuses below the floor, so it never tells the person to change a range.
  it("never gives the JSON export the date-range floor sentence", async () => {
    render(<StaffEngagement client={staffClient({ jsonError: { code: "22023", message: "privacy floor not met" } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Report" }));
    fireEvent.click(await screen.findByRole("button", { name: "Export JSON" }));
    expect(await screen.findByText(catalogue.en["engagement.exportFailed"])).toBeInTheDocument();
    expect(screen.queryByText(catalogue.en["engagement.exportBelowFloor"])).toBeNull();
  });

  it("offers only the JSON export while survey exports are switched off", async () => {
    render(<StaffEngagement client={staffClient({ attention: { exports: false, surveys: [] } })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Report" }));
    expect(await screen.findByRole("button", { name: "Export JSON" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export XLSX" })).toBeNull();
    expect(screen.queryByLabelText("Submitted from")).toBeNull();
  });
});

describe("filtered organization export format", () => {
  function panel(switches) {
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_institutional_records_workspace") return { data: { canManage: true, canExport: true, records: [], contacts: [], roster: [], exportRuns: [] }, error: null };
      if (name === "get_member_organization_configuration") return { data: { switches }, error: null };
      return { data: {}, error: null };
    }) };
    render(<LanguageProvider lang="en"><InstitutionalRecordsPanel client={client} onNotice={vi.fn()} /></LanguageProvider>);
  }

  it("offers XLSX while the switch is on and hides it when off", async () => {
    panel({ "features.analytics.filtered_export_xlsx": true });
    fireEvent.click(await screen.findByRole("button", { name: "Exports" }));
    expect(await screen.findByRole("option", { name: "XLSX" })).toBeInTheDocument();
    cleanup();
    panel({ "features.analytics.filtered_export_xlsx": false });
    fireEvent.click(await screen.findByRole("button", { name: "Exports" }));
    await waitFor(() => expect(screen.queryByRole("option", { name: "XLSX" })).toBeNull());
  });
});
