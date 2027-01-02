// #15639: a Steward sees the open reports of the members they cover and turns
// one into a case; a refused or failed conversion says why and keeps the report.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StewardOpenReports } from "../src/features/caseIntake/StewardOpenReports.jsx";
import { convertStewardReport, listEscalationFlags, listStewardOpenReports } from "../src/features/caseIntake/api.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberApiError } from "../src/lib/memberApiError.js";

afterEach(cleanup);

const REPORTS = [
  { id: "r1", category: "safety", title: "Loose cable in bay 4", status: "new", createdAt: "2026-12-22T15:30:00Z" },
  { id: "r2", category: "workplace_issue", title: "Late pay", status: "triaged", createdAt: "2026-12-21T15:30:00Z" },
];
const ready = (rows = REPORTS, more = false) => ({ state: "ready", rows, more });
const refusal = (message, code = "22023", extra = {}) => Object.assign(new MemberApiError("Convert report", { code, message, ...extra }), { status: 400 });

function show(overrides = {}, lang = "en") {
  const api = { caseIntakeScope: { chapterId: "tamarack" }, listOpenReports: vi.fn(async () => ready()), convertReport: vi.fn(async () => ({ caseId: "c1" })), ...overrides };
  const onNotice = vi.fn();
  const onChanged = vi.fn();
  const view = render(<LanguageProvider lang={lang}><StewardOpenReports api={api} timeZone="America/Denver" onNotice={onNotice} onChanged={onChanged} /></LanguageProvider>);
  return { api, onNotice, onChanged, ...view };
}
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe("the Steward's open reports", () => {
  it.each([
    ["en", "Open reports from your workers", "Safety · New · Dec 22, 2026, 8:30 AM MST", "Convert to issue: Late pay"],
    ["es", "Reportes abiertos de los trabajadores de tu alcance", "Seguridad · Nuevo · 22 dic 2026, 8:30 a. m. MST", "Convertir en asunto: Late pay"],
  ])("lists them on the chapter's clock (%s)", async (lang, title, line, action) => {
    const { api } = show({}, lang);
    const panel = await screen.findByRole("region", { name: title });
    expect(api.listOpenReports).toHaveBeenCalledWith("tamarack");
    expect(within(panel).getAllByRole("listitem")).toHaveLength(2);
    expect(panel).toHaveTextContent(line);
    expect(within(panel).getByRole("button", { name: action })).toBeInTheDocument();
  });

  it("turns one into a case, once, and takes it off the list", async () => {
    let finish;
    const { api, onNotice, onChanged } = show({ convertReport: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    const button = await screen.findByRole("button", { name: "Convert to issue: Loose cable in bay 4" });
    api.listOpenReports.mockResolvedValue(ready([REPORTS[1]]));
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Convert to issue: Late pay" }));
    expect(api.convertReport).toHaveBeenCalledTimes(1);
    expect(api.convertReport).toHaveBeenCalledWith({ reportId: "r1", chapterId: "tamarack" });
    expect(screen.getByText("Loose cable in bay 4")).toBeInTheDocument();
    await act(async () => { finish({ caseId: "c1" }); });
    await waitFor(() => expect(screen.queryByText("Loose cable in bay 4")).not.toBeInTheDocument());
    expect(onNotice).toHaveBeenCalledWith("Intake converted to an issue");
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Open reports from your workers")).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["en", refusal("intake report unavailable"), "Someone may have handled it already"],
    ["en", refusal("intake report already converted to another target"), "already turned into something else"],
    ["es", refusal("closed intake reports cannot be converted"), "Este reporte se cerró"],
    ["en", refusal("practice only", "42501", { hint: "shared-demo-practice-only" }), "demo"],
    ["en", refusal("something else", "23514"), "It is still open"],
    ["en", new TypeError("Failed to fetch"), "never opens a second issue"],
    ["es", Object.assign(refusal("bad gateway", "22023"), { status: 502 }), "nunca se abre un segundo asunto"],
  ])("says why a report was not converted and keeps it open (%s, %s)", async (lang, error, reason) => {
    const { api, onNotice, onChanged } = show({ convertReport: vi.fn().mockRejectedValue(error) }, lang);
    fireEvent.click((await screen.findAllByRole("button"))[0]);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Loose cable in bay 4");
    expect(alert).toHaveTextContent(reason);
    await waitFor(() => expect(api.listOpenReports).toHaveBeenCalledTimes(2));
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(onNotice).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button")[0]);
    await waitFor(() => expect(api.convertReport).toHaveBeenCalledTimes(2));
  });

  it("shows nothing where the database has no list, or lets this Steward read no reports", async () => {
    const { container, api } = show({ listOpenReports: vi.fn(async () => ({ state: "unavailable", rows: [], more: false })) });
    await settle();
    expect(api.listOpenReports).toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("says when the list failed, and reads it again", async () => {
    const listOpenReports = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(ready([], false));
    show({ listOpenReports });
    expect(await screen.findByText(/Open reports could not be loaded/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No open reports from the workers you cover.")).toBeInTheDocument();
  });

  it("says when there are more than it lists", async () => {
    show({ listOpenReports: vi.fn(async () => ready(REPORTS, true)) });
    expect(await screen.findByText("These are the 50 newest reports. Older ones appear as these are handled.")).toBeInTheDocument();
    expect(screen.getByText("2+")).toBeInTheDocument();
  });
});

const answering = (answers) => ({ rpc: vi.fn(async (name, args) => {
  const answer = answers[name];
  const value = typeof answer === "function" ? answer(args) : answer;
  return { data: null, error: null, status: 200, ...value };
}) });

describe("the database calls", () => {
  it("reads the open reports of one chapter", async () => {
    const client = answering({ list_steward_open_intake_reports: { data: { has_more: false, reports: REPORTS } } });
    await expect(listStewardOpenReports(client, "tamarack")).resolves.toEqual({ state: "ready", rows: REPORTS, more: false });
    expect(client.rpc).toHaveBeenCalledWith("list_steward_open_intake_reports", { p_expected_chapter_id: "tamarack", p_limit: 50 });
  });

  it.each([["PGRST202", "no function"], ["42883", "no function"], ["42501", "intake unavailable"]])("answers %s with no reports section", async (code, message) => {
    const client = answering({ list_steward_open_intake_reports: { error: { code, message } } });
    await expect(listStewardOpenReports(client, "tamarack")).resolves.toMatchObject({ state: "unavailable", rows: [] });
  });

  it("keeps a failure and a malformed answer as failures", async () => {
    for (const answer of [{ error: { code: "57014", message: "timeout" } }, { data: { reports: REPORTS } }]) {
      await expect(listStewardOpenReports(answering({ list_steward_open_intake_reports: answer }), "tamarack")).rejects.toThrow();
    }
  });

  it("converts once and never falls back to the older conversion", async () => {
    const client = answering({ convert_steward_intake_report: { data: { target: "case", targetId: "c1" } } });
    await expect(convertStewardReport(client, { reportId: "r1", chapterId: "tamarack" })).resolves.toEqual({ caseId: "c1" });
    expect(client.rpc.mock.calls).toEqual([["convert_steward_intake_report", { p_report_id: "r1", p_target: "case", p_expected_chapter_id: "tamarack" }]]);
    const refused = answering({ convert_steward_intake_report: { error: { code: "PGRST202", message: "missing" }, status: 404 } });
    await expect(convertStewardReport(refused, { reportId: "r1", chapterId: "tamarack" })).rejects.toMatchObject({ code: "PGRST202", status: 404 });
    expect(refused.rpc).toHaveBeenCalledTimes(1);
  });

  it("reads escalation flags for many cases at once, a hundred at a time", async () => {
    const ids = Array.from({ length: 101 }, (_, index) => `case-${index}`);
    const client = answering({ casework_list_escalation_flags: ({ p_case_ids: asked }) => ({ data: asked.map((caseId) => ({
      caseId, enabled: caseId !== "case-1", dueHours: 48, flags: [{ deadlineId: `d-${caseId}`, reason: caseId === "case-2" ? "unknown" : "overdue" }],
    })) }) });
    const flags = await listEscalationFlags(client, [...ids, "case-0", null]);
    expect(client.rpc.mock.calls.map(([, args]) => args.p_case_ids.length)).toEqual([100, 1]);
    expect(flags.get("d-case-0")).toEqual({ reason: "overdue", dueHours: 48 });
    expect(flags.has("d-case-1")).toBe(false);
    expect(flags.has("d-case-2")).toBe(false);
    expect(flags.size).toBe(99);
  });

  it.each([{ code: "PGRST202" }, { code: "42501" }, { code: "57014" }])("answers no flags for %s", async (error) => {
    await expect(listEscalationFlags(answering({ casework_list_escalation_flags: { error } }), ["a"])).resolves.toEqual(new Map());
  });
});
