import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { assertDisposableProofUrl } from "../scripts/run-required-db-proofs.mjs";
import { openStewardReadingLikeBefore } from "./helpers/steward-reading.js";
import { CaseDetailsSummary } from "../src/features/caseIntake/CaseDetailsFields.jsx";
import {
  caseIntakeArguments,
  claimMemberCase,
  filedCaseMatch,
  listMyFiledCases,
  listUnassignedChapterCases,
  loadMemberCaseDetails,
  openMemberCase,
  routineMissing,
  scopedIntakeInstalled,
  searchCaseMembers,
} from "../src/features/caseIntake/api.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CasesView, buildCasePacket } from "../src/views/CasesView.jsx";
import { unzipSync } from "fflate";
import { StewardCaseIntake } from "../src/features/caseIntake/StewardCaseIntake.jsx";
import { useCaseIntakeScope } from "../src/features/caseIntake/useCaseIntakeScope.js";
import { EvidenceUploadPracticeContext } from "../src/lib/evidenceUploadPractice.js";

// REQ-UG-STEWARD-CASEWORK-GAPS-20261030 (swarm findings 22 and 23):
// stewards could not open a case for a member or put themselves on one,
// member-started cases never reached a steward's caseload, and a case had no
// place for what happened, the incident date, the remedy or informal/filed.

function coordinatorIntake(actionOverrides = {}, result = { caseId, reference: "GR-2026-00010" }) {
  const api = stewardApi({ openCaseForMember: vi.fn().mockResolvedValue(result), listUnassignedCases: undefined });
  const actions = {
    verifyChapter: vi.fn().mockResolvedValue(true),
    readCase: vi.fn().mockResolvedValue(savedCase),
    loadCandidates: vi.fn(),
    assignCase: vi.fn().mockResolvedValue(undefined),
    uploadFile: vi.fn().mockResolvedValue(undefined),
    ...actionOverrides,
  };
  const props = { api, postCreate: actions, chapterId: "campaign", organizationId: "org", assignSelf: false, scopeKey: "coordinator-session" };
  return { api, actions, props };
}

const caseId = "ac4d0901-fba0-4dff-aa51-77ea3292f436";

function stewardApi(overrides = {}) {
  return {
    searchCaseMembers: vi.fn().mockResolvedValue([{ userId: "m1", fullName: "Ruth Kimball", chapterName: "ED" }]),
    openCaseForMember: vi.fn().mockResolvedValue({ caseId: "c9", reference: "GR-2026-00009", assigned: true }),
    listUnassignedCases: vi.fn().mockResolvedValue({ state: "ready", rows: [
      { id: "c1", reference: "GR-2026-60002", title: "Pay · Intake", caseType: "Pay", step: "Intake", deadline: "2026-11-13", memberName: "Bernadette Szabo" },
    ] }),
    claimCase: vi.fn().mockResolvedValue({ caseId: "c1", reference: "GR-2026-60002", assigned: true }),
    ...overrides,
  };
}

const savedCase = { id: caseId, chapterId: "campaign", organizationId: "org", userId: "m1" };

async function fileCoordinatorCase(lang = "en") {
  const { submit } = await fillStewardIntake("Pay dispute", undefined, lang);
  fireEvent.click(submit);
}

async function fillStewardIntake(title, candidate = "Ruth Kimball · ED", lang = "en", panel = screen) {
  const label = (key) => t(lang, `caseIntake.${key}`);
  fireEvent.change(panel.getByRole("searchbox", { name: label("memberSearch") }), { target: { value: "Ru" } });
  fireEvent.click(panel.getByRole("button", { name: label("memberSearchButton") }));
  if (candidate) fireEvent.click(await panel.findByRole("button", { name: candidate }));
  const input = panel.getByLabelText(label("title"));
  fireEvent.change(input, { target: { value: title } });
  fireEvent.change(panel.getByLabelText(t(lang, "cases.caseType")), { target: { value: "Scheduling" } });
  return { input, submit: panel.getByRole("button", { name: label("open") }), label };
}

async function pickEvidence() {
  fireEvent.change(await screen.findByLabelText("Add a document"), {
    target: { files: [new File(["%PDF-1.7 sample"], "hours.pdf", { type: "application/pdf" })] },
  });
}

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

const wrap = (ui, lang = "en") => render(<LanguageProvider lang={lang}>{ui}</LanguageProvider>);
const missing = { code: "PGRST202", message: "Could not find the function" };

describe("case intake API", () => {
  it("reads the deadline only for the filing member and chapter on retry", async () => {
    let columns;
    const query = {
      select: (names) => { columns = names.split(","); return query; },
      eq: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
      limit: async () => ({ data: [Object.fromEntries(columns.map((key) => [key, key === "deadline" ? "2027-02-02" : null]))] }),
    };
    const rows = await listMyFiledCases({ from: () => query }, "m1", "chapter", new Date().toISOString());
    expect(query.eq).toHaveBeenCalledWith("user_id", "m1");
    expect(query.eq).toHaveBeenCalledWith("chapter_id", "chapter");
    expect(rows[0].deadline).toBe("2027-02-02");
  });

  it.each(["member", "staff"])("does not reuse a %s filing after the deadline changes or is cleared", async (role) => {
    const now = new Date().toISOString();
    const row = { id: "filed", user_id: "m1", created_at: now, status: "active", title: "Pay", deadline: "2027-02-02" };
    const fields = { title: "Pay", memberId: role === "staff" ? "m1" : null };
    expect(filedCaseMatch([row], { ...fields, deadline: "2027-01-02" }, now)).toBeNull();
    expect(filedCaseMatch([row], { ...fields, deadline: "" }, now)).toBeNull();
    expect(filedCaseMatch([row], { ...fields, deadline: row.deadline }, now)).toBe(row);
    expect(filedCaseMatch([{ ...row, deadline: null }], { ...fields, deadline: "" }, now)).toMatchObject({ id: row.id });
  });

  it("returns each routine's payload and labels each failure", async () => {
    const ok = (data) => ({ rpc: vi.fn().mockResolvedValue({ data, error: null }) });
    const fail = { rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "42501", message: "no" } }) };
    await expect(openMemberCase(ok({ caseId: "c1", assigned: true }), { title: "x", caseType: "Pay", memberId: "m1" })).resolves.toEqual({ caseId: "c1", assigned: true });
    await expect(claimMemberCase(ok({ caseId: "c1" }), "c1")).resolves.toEqual({ caseId: "c1" });
    await expect(claimMemberCase(fail, "c1")).rejects.toThrow("Take case: no");
    await expect(searchCaseMembers(ok([{ userId: "m1" }]), " Ru ")).resolves.toEqual([{ userId: "m1" }]);
    await expect(searchCaseMembers(ok(null), "Ru")).resolves.toEqual([]);
    await expect(searchCaseMembers(fail, "Ru")).rejects.toThrow("Member search: no");
  });

  const SCOPE = { role: "steward", chapterId: "ch-1" };
  it.each(["PGRST202", "42883"])("answers %s to the scoped search with today's search", async (code) => {
    const rows = Array.from({ length: 20 }, (_, n) => ({ userId: `m${n}`, fullName: `Worker ${n}`, chapterName: "North" }));
    const rpc = vi.fn(async (_name, args) => (args.p_acting_role ? { data: null, error: { code, message: "missing" } } : { data: rows, error: null }));
    await expect(searchCaseMembers({ rpc }, " Me ", SCOPE)).resolves.toEqual({ has_more: true, candidates: rows });
    expect(rpc.mock.calls).toEqual([
      ["list_case_member_candidates", { p_query: "Me", p_acting_role: "steward", p_expected_chapter_id: "ch-1" }],
      ["list_case_member_candidates", { p_query: "Me" }],
    ]);
    rows.pop();
    await expect(searchCaseMembers({ rpc }, "Me", SCOPE)).resolves.toMatchObject({ has_more: false });
  });

  it("does not search again without the chapter after a refusal", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "42501", message: "case intake unavailable" } }));
    await expect(searchCaseMembers({ rpc }, "Me", SCOPE)).rejects.toThrow("Member search: case intake unavailable");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  // What a database answers for a case filed with its chapter and role.
  const FILING = { title: "Pay", caseType: "Pay", memberId: "m1", assignSelf: true, expectedChapterId: "ch-1", actingRole: "steward" };
  function database(installed, filed = { data: { caseId: "c1", reference: "GR-1", assigned: true, chapterId: "ch-1" }, error: null }) {
    return { rpc: vi.fn(async (name) => (name === "casework_list_escalation_flags" ? installed : filed)) };
  }
  const filings = (client) => client.rpc.mock.calls.filter(([name]) => name === "open_member_case").map(([, args]) => args);

  it("files with the chapter and role where the database checks them, and asks only once", async () => {
    const client = database({ data: [], error: null });
    await expect(openMemberCase(client, FILING)).resolves.toMatchObject({ caseId: "c1", chapterId: "ch-1" });
    await openMemberCase(client, FILING);
    expect(filings(client)).toEqual([1, 2].map(() => expect.objectContaining({ p_expected_chapter_id: "ch-1", p_acting_role: "steward" })));
    expect(client.rpc.mock.calls.filter(([name]) => name === "casework_list_escalation_flags")).toEqual([["casework_list_escalation_flags", { p_case_ids: [] }]]);
  });

  it.each(["PGRST202", "42883"])("files once, as before, where the database answers %s", async (code) => {
    const client = database({ data: null, error: { code, message: "missing" } }, { data: { caseId: "c1", reference: "GR-1", assigned: true }, error: null });
    await expect(openMemberCase(client, FILING)).resolves.toEqual({ caseId: "c1", reference: "GR-1", assigned: true, chapterUnchecked: true });
    expect(filings(client)).toHaveLength(1);
    expect(filings(client)[0]).not.toHaveProperty("p_expected_chapter_id");
    expect(filings(client)[0]).not.toHaveProperty("p_acting_role");
  });

  it.each([
    ["the check has no answer", { data: null, error: { code: "57014", message: "timeout" } }, "PGRST202"],
    ["the filing is refused", { data: [], error: null }, "42501"],
  ])("never files again without the chapter when %s", async (_state, installed, code) => {
    const client = database(installed, { data: null, error: { code, message: "no" }, status: 404 });
    await expect(openMemberCase(client, FILING)).rejects.toMatchObject({ code });
    expect(filings(client)).toEqual([expect.objectContaining({ p_expected_chapter_id: "ch-1" })]);
  });

  it("asks nothing for a filing that names no chapter, and tells a yes, a no and no answer apart", async () => {
    const client = database({ data: [], error: null });
    await openMemberCase(client, { title: "Pay", caseType: "Pay" });
    expect(client.rpc).toHaveBeenCalledTimes(1);
    await expect(scopedIntakeInstalled(client)).resolves.toBe(true);
    await expect(scopedIntakeInstalled(database({ data: null, error: missing }))).resolves.toBe(false);
    await expect(scopedIntakeInstalled(database({ data: null, error: { code: "57014" } }))).resolves.toBeNull();
  });

  it("labels the other intake reads' failures", async () => {
    const ok = (data) => ({ rpc: vi.fn().mockResolvedValue({ data, error: null }) });
    await expect(listUnassignedChapterCases(ok([{ id: "c1" }]))).resolves.toEqual({ state: "ready", rows: [{ id: "c1" }] });
    await expect(listUnassignedChapterCases(ok(null))).resolves.toEqual({ state: "ready", rows: [] });
    expect(routineMissing({ code: "42883" })).toBe(true);
    expect(routineMissing({ code: "42501" })).toBe(false);
    const refused = { rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "22023", message: "bad" } }) };
    await expect(openMemberCase(refused, { title: "x", caseType: "Pay" })).rejects.toThrow("Create case: bad");
  });

  it("surfaces a real case-details failure and treats no row as no details", async () => {
    const query = (result) => {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => result };
      return { from: () => chain };
    };
    await expect(loadMemberCaseDetails(query({ data: null, error: { code: "42501", message: "denied" } }), "c1")).rejects.toThrow("Case details: denied");
    await expect(loadMemberCaseDetails(query({ data: null, error: null }), "c1")).resolves.toBeNull();
    await expect(loadMemberCaseDetails(query({ data: null, error: { code: "XX000", message: "column member_cases.remedy_sought does not exist" } }), "c1")).resolves.toBeNull();
    await expect(loadMemberCaseDetails(query({ data: { id: "c1" }, error: null }), "c1"))
      .resolves.toEqual({ description: null, incidentDate: null, remedySought: null, filingStatus: null });
  });

  it("maps the intake fields to open_member_case and drops empty or unknown values", () => {
    expect(caseIntakeArguments({
      memberId: "m1", title: "  Written warning  ", caseType: "Discipline", articles: " Art 9 ",
      deadline: "2026-11-13", description: " Long story ", incidentDate: "2026-10-01",
      remedySought: " rescind ", filingStatus: "informal",
    })).toEqual({
      p_member_id: "m1", p_title: "Written warning", p_case_type: "Discipline", p_articles: "Art 9",
      p_deadline: "2026-11-13", p_description: "Long story", p_incident_date: "2026-10-01",
      p_remedy_sought: "rescind", p_filing_status: "informal", p_assign_self: true,
    });
    expect(caseIntakeArguments({ title: "x", caseType: "Pay", deadline: "", incidentDate: "bad", filingStatus: "maybe", description: "  " }))
      .toMatchObject({ p_member_id: null, p_deadline: null, p_incident_date: null, p_filing_status: null, p_description: null, p_articles: "" });
    expect(caseIntakeArguments({ title: "x", caseType: "Pay", assignSelf: false }).p_assign_self).toBe(false);
  });

  // #8960 (BUG-UG-WRITE-RESENT-WITH-FEWER-ARGUMENTS-AFTER-A-MISSING-FUNCTION-20261116):
  // a plain member intake is sent once; a missing function is the answer,
  // never a second write through create_member_case as whoever is signed in.
  it("sends a plain member intake once, and never falls back to create_member_case", async () => {
    for (const error of [missing, { code: "PGRST202", message: "Could not find the function" }]) {
      const rpc = vi.fn().mockResolvedValueOnce({ data: null, error }).mockResolvedValue({ data: { caseId: "c-other" }, error: null });
      const refusal = await openMemberCase({ rpc }, { title: "Pay", caseType: "Pay", deadline: "" }).catch((failure) => failure);
      expect(refusal.code).toBe(error.code);
      expect(rpc.mock.calls.map(([name]) => name)).toEqual(["open_member_case"]);
    }
  });

  it("never drops details or a case for someone else into the old routine", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: missing });
    await expect(openMemberCase({ rpc }, { title: "Pay", caseType: "Pay", remedySought: "back pay" })).rejects.toThrow("Create case:");
    await expect(openMemberCase({ rpc }, { title: "Pay", caseType: "Pay", memberId: "m1" })).rejects.toThrow("Open case:");
    expect(rpc.mock.calls.every(([name]) => name === "open_member_case")).toBe(true);
  });

  it("reports the steward lists unavailable, not failed, before the migration lands", async () => {
    await expect(listUnassignedChapterCases({ rpc: vi.fn().mockResolvedValue({ data: null, error: missing }) }))
      .resolves.toEqual({ state: "unavailable", rows: [] });
    await expect(listUnassignedChapterCases({ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "42501", message: "no" } }) }))
      .rejects.toThrow("Cases waiting for a steward");
  });

  it("reads case details on their own and returns null where the columns do not exist yet", async () => {
    const query = (result) => {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => result };
      return { from: vi.fn(() => chain) };
    };
    await expect(loadMemberCaseDetails(query({ data: null, error: { code: "42703", message: "column member_cases.description does not exist" } }), "c1")).resolves.toBeNull();
    await expect(loadMemberCaseDetails(query({ data: { id: "c1", description: "d", incident_date: "2026-10-01", remedy_sought: "r", filing_status: "filed" }, error: null }), "c1"))
      .resolves.toEqual({ description: "d", incidentDate: "2026-10-01", remedySought: "r", filingStatus: "filed" });
  });

  it("does not retry or overwrite an assignment changed by another coordinator", async () => {
    const listStewards = vi.fn().mockResolvedValue({ candidates: [{ userId: "s1", fullName: "Sam", is_ambiguous: false }], has_more: false });
    const assignSteward = vi.fn().mockRejectedValue({ code: "PT409" });
    const { props } = coordinatorIntake({ listStewards, assignSteward, stewardPickerInstalled: async () => true });
    wrap(<StewardCaseIntake {...props} />);
    await fileCoordinatorCase();
    fireEvent.click(await screen.findByRole("button", { name: "Choose a committee member" }));
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "s1" } });
    fireEvent.click(screen.getByRole("button", { name: "Assign committee member" }));
    expect(await screen.findByText(t("en", "caseIntake.followUp.changed"))).toBeVisible();
    expect(assignSteward).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Assign committee member" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Add a document")).toBeVisible();
  });

  it.each([
    ["does not have the Committee worker list", async () => false],
    ["gives no answer", async () => null],
    ["cannot be reached", async () => { throw new TypeError("Failed to fetch"); }],
  ])("shows the receipt as before, with no picker, when the database %s", async (_state, answer) => {
    const stewardPickerInstalled = vi.fn(answer);
    const listStewards = vi.fn();
    const { props } = coordinatorIntake({ listStewards, assignSteward: vi.fn(), stewardPickerInstalled });
    wrap(<StewardCaseIntake {...props} />);
    await fileCoordinatorCase();
    expect(await screen.findByLabelText("Add a document")).toBeVisible();
    await waitFor(() => expect(stewardPickerInstalled).toHaveBeenCalled());
    expect(screen.getByText("The issue starts without a committee member. You can assign one from the issue queue.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Choose a committee member" })).not.toBeInTheDocument();
    expect(listStewards).not.toHaveBeenCalled();
  });

  it("retains the receipt, starts unassigned, and opens another form only on Done", async () => {
    const { api, actions, props } = coordinatorIntake();
    wrap(<StewardCaseIntake {...props} />);
    await fileCoordinatorCase();
    expect(await screen.findByRole("heading", { name: "Issue GR-2026-00010 is saved" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Open the issue" })).not.toBeInTheDocument();
    expect(await screen.findByLabelText("Add a document")).toBeVisible();
    expect(screen.getByText("The issue starts without a committee member. You can assign one from the issue queue.")).toBeVisible();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Assign committee worker" })).not.toBeInTheDocument();
    expect(actions.loadCandidates).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Done / Open another issue" }));
    expect(screen.getByRole("button", { name: "Open the issue" })).toBeVisible();
    expect(api.openCaseForMember).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ assignSelf: false }));
    expect(actions.assignCase).not.toHaveBeenCalled();
  });

  it.each([
    ["en", { ...savedCase, chapterId: "other" }, "To add evidence, open the issue details from the issue’s campaign."],
    ["es", { ...savedCase, chapterId: "other" }, "Para agregar pruebas, abre los detalles del asunto desde su campaña."],
    ["en", { ...savedCase, chapterId: null }, "To add evidence, open the issue details from the issue’s campaign."],
    ["en", null, "To add evidence, open the issue details from the issue’s campaign."],
  ])("omits evidence upload when the saved case's chapter does not match in %s", async (lang, row, note) => {
    const { actions, props } = coordinatorIntake({ readCase: vi.fn().mockResolvedValue(row) });
    wrap(<StewardCaseIntake {...props} />, lang);
    await fileCoordinatorCase(lang);
    expect(await screen.findByText(note)).toBeVisible();
    expect(screen.queryByLabelText(t(lang, "cases.addDocument"))).not.toBeInTheDocument();
    expect(actions.uploadFile).not.toHaveBeenCalled();
  });

  // PR #14554: the picker was offered on the case read alone, and the
  // coordinator's own chapter membership was first checked at upload.
  it("checks live chapter membership before it reads the case or offers the picker", async () => {
    const pending = Promise.withResolvers();
    const { actions, props } = coordinatorIntake({ verifyChapter: vi.fn().mockReturnValue(pending.promise) });
    wrap(<StewardCaseIntake {...props} />);
    await fileCoordinatorCase();
    expect(await screen.findByText(t("en", "caseIntake.followUp.checkingChapter"))).toBeVisible();
    expect(actions.verifyChapter).toHaveBeenCalledExactlyOnceWith("campaign");
    expect(screen.queryByLabelText("Add a document")).not.toBeInTheDocument();
    expect(actions.readCase).not.toHaveBeenCalled();
    await act(async () => pending.resolve(true));
    expect(await screen.findByLabelText("Add a document")).toBeVisible();
    expect(actions.readCase).toHaveBeenCalledOnce();
  });

  it.each([
    ["is no longer a worker of the campaign", () => vi.fn().mockResolvedValue(false)],
    ["cannot be checked", () => vi.fn().mockRejectedValue(new Error("Failed to fetch"))],
  ])("omits evidence upload when the coordinator's membership %s", async (_label, verifyChapter) => {
    const { actions, props } = coordinatorIntake({ verifyChapter: verifyChapter() });
    wrap(<StewardCaseIntake {...props} />);
    await fileCoordinatorCase();
    expect(await screen.findByText("To add evidence, open the issue details from the issue’s campaign.")).toBeVisible();
    expect(screen.queryByLabelText("Add a document")).not.toBeInTheDocument();
    expect(actions.readCase).not.toHaveBeenCalled();
    expect(actions.uploadFile).not.toHaveBeenCalled();
  });

  it("does not display an internal case ID when the filing returns no public reference", async () => {
    const { props } = coordinatorIntake({}, { caseId, reference: caseId });
    wrap(<StewardCaseIntake {...props} />);
    await fileCoordinatorCase();
    expect(await screen.findByRole("heading", { name: /issue opened/i })).not.toHaveTextContent(caseId);
  });

  it("retries an upload on the saved case and preserves its retry capability", async () => {
    const resume = vi.fn();
    const { api, actions, props } = coordinatorIntake({
      uploadFile: vi.fn().mockRejectedValueOnce(Object.assign(new Error("Try later"), { retryUpload: resume })).mockResolvedValueOnce(undefined),
    });
    wrap(<StewardCaseIntake {...props} />);
    await fileCoordinatorCase();
    await pickEvidence();
    fireEvent.click(await screen.findByRole("button", { name: "Upload", exact: true }));
    const retry = await screen.findByRole("button", { name: "Check upload status" });
    expect(screen.getByRole("heading", { name: "Issue GR-2026-00010 is saved" })).toBeVisible();
    fireEvent.click(retry);
    expect(await screen.findByText("Attached.")).toBeVisible();
    expect(actions.uploadFile).toHaveBeenCalledTimes(2);
    expect(actions.uploadFile).toHaveBeenLastCalledWith(caseId, expect.objectContaining({ name: "hours.pdf" }), expect.objectContaining({ retryUpload: resume }));
    expect(api.openCaseForMember).toHaveBeenCalledOnce();
  });

  it.each([
    [new Error("Failed to fetch"), /could not confirm this was saved/],
    [Object.assign(new Error("Refused"), { privateFileCode: "rejected" }), /choose a different file/i],
  ])("holds the receipt and withholds a blind upload retry after %s", async (error, message) => {
    const { actions, props } = coordinatorIntake({ uploadFile: vi.fn().mockRejectedValue(error) });
    wrap(<StewardCaseIntake {...props} />);
    await fileCoordinatorCase();
    await pickEvidence();
    fireEvent.click(await screen.findByRole("button", { name: "Upload", exact: true }));
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^(Try again|Upload)$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Issue GR-2026-00010 is saved" })).toBeVisible();
    expect(actions.uploadFile).toHaveBeenCalledOnce();
  });

  it("keeps the draft and filing lock on remount and does not restore a late receipt", async () => {
    const pending = Promise.withResolvers();
    const { api, props } = coordinatorIntake();
    api.openCaseForMember.mockReturnValueOnce(pending.promise);
    function Desk({ show }) {
      const { retainedDraft, isScopeCurrent } = useCaseIntakeScope("coordinator");
      return show && <StewardCaseIntake {...props} retainedDraft={retainedDraft} isDeskScopeCurrent={isScopeCurrent} />;
    }
    const ui = (show) => <LanguageProvider><Desk show={show} /></LanguageProvider>;
    const view = render(ui(true));
    await fileCoordinatorCase();
    view.rerender(ui(false));
    view.rerender(ui(true));
    expect(screen.getByLabelText("Title")).toHaveValue("Pay dispute");
    const opening = screen.getByRole("button", { name: "Opening…" });
    expect(opening).toHaveAttribute("aria-disabled", "true");
    fireEvent.submit(opening.form);
    expect(api.openCaseForMember).toHaveBeenCalledOnce();
    await act(async () => pending.resolve({ caseId, reference: "GR-2026-00010" }));
    expect(screen.getByLabelText("Title")).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Done / Open another issue" })).not.toBeInTheDocument();
  });

  it("does not dispatch an upload after leaving the chapter during its live check", async () => {
    const pending = Promise.withResolvers();
    // The picker's own check is let through; the upload's check is the one left pending.
    const { actions, props } = coordinatorIntake({ verifyChapter: vi.fn().mockResolvedValueOnce(true).mockReturnValue(pending.promise) });
    const ui = (extra) => <LanguageProvider><StewardCaseIntake {...props} {...extra} /></LanguageProvider>;
    const view = render(ui());
    await fileCoordinatorCase();
    await pickEvidence();
    fireEvent.click(await screen.findByRole("button", { name: "Upload", exact: true }));
    expect(actions.verifyChapter).toHaveBeenCalledTimes(2);
    view.rerender(ui({ chapterId: "other", scopeKey: "next-session" }));
    await act(async () => pending.resolve(true));
    expect(actions.uploadFile).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Open the issue" })).toBeVisible();
  });

  // PR #14637: App's membership check is a new function after every
  // token refresh. Tying the picker to that function took the picker down,
  // with its chosen file, its running upload and the lock on Done.
  it("keeps the chosen file, the running upload and the lock on Done when it is handed a new membership check", async () => {
    const pending = Promise.withResolvers();
    const { actions, props } = coordinatorIntake({ uploadFile: vi.fn().mockReturnValue(pending.promise) });
    const ui = (postCreate) => <LanguageProvider><StewardCaseIntake {...props} postCreate={postCreate} /></LanguageProvider>;
    const view = render(ui(actions));
    await fileCoordinatorCase();
    await pickEvidence();
    const upload = await screen.findByRole("button", { name: "Upload", exact: true });

    // With a file chosen: the picker stays as it is, and nothing is checked again.
    const refreshed = vi.fn().mockResolvedValue(true);
    view.rerender(ui({ ...actions, verifyChapter: refreshed }));
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Upload", exact: true })).toBe(upload);
    expect(screen.getByText(/hours\.pdf/)).toBeVisible();
    expect(refreshed).not.toHaveBeenCalled();
    expect(actions.verifyChapter).toHaveBeenCalledOnce();
    expect(actions.readCase).toHaveBeenCalledOnce();

    // The upload asks the newest check, not the one the picker opened with.
    fireEvent.click(upload);
    await waitFor(() => expect(actions.uploadFile).toHaveBeenCalledOnce());
    expect(refreshed).toHaveBeenCalledExactlyOnceWith("campaign");
    expect(actions.verifyChapter).toHaveBeenCalledOnce();

    // With the upload on the wire: Done stays locked and the answer is still said.
    const later = vi.fn().mockResolvedValue(true);
    view.rerender(ui({ ...actions, verifyChapter: later }));
    await act(async () => {});
    const done = screen.getByRole("button", { name: /Done \/ Open another issue/ });
    expect(done).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(done);
    expect(screen.getByRole("heading", { name: "Issue GR-2026-00010 is saved" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open the issue" })).not.toBeInTheDocument();
    expect(later).not.toHaveBeenCalled();
    await act(async () => pending.resolve());
    expect(await screen.findByText("Attached.")).toBeVisible();
    expect(actions.uploadFile).toHaveBeenCalledOnce();
    await waitFor(() => expect(done).not.toHaveAttribute("aria-disabled"));
  });

  it("retires the upload signal on unmount and does not publish a late success", async () => {
    const pending = Promise.withResolvers();
    const onChanged = vi.fn();
    const { actions, props } = coordinatorIntake({ uploadFile: vi.fn().mockReturnValue(pending.promise) });
    const { unmount } = wrap(<StewardCaseIntake {...props} onChanged={onChanged} />);
    await fileCoordinatorCase();
    await pickEvidence();
    fireEvent.click(await screen.findByRole("button", { name: "Upload", exact: true }));
    await waitFor(() => expect(actions.uploadFile).toHaveBeenCalledOnce());
    const options = actions.uploadFile.mock.calls[0][2];
    expect(options.isScopeCurrent()).toBe(true);
    unmount();
    expect(options.signal.aborted).toBe(true);
    expect(options.isScopeCurrent()).toBe(false);
    await act(async () => pending.resolve());
    expect(onChanged).toHaveBeenCalledOnce(); // Only the confirmed case creation.
  });

  it.each([false, true])("keeps demo practice local (shared context: %s)", async (shared) => {
    const { api, actions, props } = coordinatorIntake();
    wrap(<EvidenceUploadPracticeContext.Provider value={shared ? "demo:coordinator" : null}>
      <StewardCaseIntake {...props} postCreate={{ ...actions, practice: !shared }} />
    </EvidenceUploadPracticeContext.Provider>);
    await fileCoordinatorCase();
    expect(await screen.findByRole("heading", { name: "Practice issue ready" })).toBeVisible();
    await pickEvidence();
    fireEvent.click(await screen.findByRole("button", { name: "Upload", exact: true }));
    expect(await screen.findByText(/demo did not keep your file/)).toBeVisible();
    expect(screen.queryByLabelText("Choose a committee member")).not.toBeInTheDocument();
    for (const live of [api.openCaseForMember, actions.uploadFile, actions.assignCase, actions.loadCandidates, actions.readCase, actions.verifyChapter]) {
      expect(live).not.toHaveBeenCalled();
    }
  });

  it("says plainly when a case opened through coordinator or admin scope has no steward", async () => {
    const api = stewardApi({ openCaseForMember: vi.fn().mockResolvedValue({ caseId: "c9", reference: "GR-2026-00010", assigned: false }) });
    const onNotice = vi.fn();
    wrap(<StewardCaseIntake api={api} onNotice={onNotice} />);
    const panel = screen.getByText("Open an issue for a worker").closest("section");
    fireEvent.change(within(panel).getByLabelText("Worker"), { target: { value: "Ru" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Find" }));
    fireEvent.click(await within(panel).findByRole("button", { name: "Ruth Kimball · ED" }));
    fireEvent.change(within(panel).getByLabelText("Title"), { target: { value: "Shift change" } });
    fireEvent.change(within(panel).getByLabelText("Issue type"), { target: { value: "Scheduling" } });
    await act(async () => { fireEvent.click(within(panel).getByRole("button", { name: "Open the issue" })); });
    expect(within(panel).getByText(t("en", "caseIntake.openedUnassigned", { reference: "GR-2026-00010" }))).toBeVisible();
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("keeps the Spanish case reference at Open until a new intake starts", async () => {
    const api = stewardApi();
    const get = (key, values) => t("es", "caseIntake." + key, values);
    wrap(<StewardCaseIntake api={api} />, "es");
    const panel = within(screen.getByText(get("openForMemberTitle")).closest("section"));
    fireEvent.change(panel.getByLabelText(get("memberSearch")), { target: { value: "Ru" } });
    fireEvent.click(panel.getByRole("button", { name: get("memberSearchButton") }));
    fireEvent.click(await panel.findByRole("button", { name: "Ruth Kimball · ED" }));
    fireEvent.change(panel.getByLabelText(get("title")), { target: { value: "Cambio de turno" } });
    fireEvent.change(panel.getByLabelText(t("es", "cases.caseType")), { target: { value: "Scheduling" } });
    const open = panel.getByRole("button", { name: get("open") });
    fireEvent.click(open);
    const receipt = await panel.findByText(get("opened", { reference: "GR-2026-00009" }));
    expect(open.nextElementSibling).toBe(receipt);
    fireEvent.change(panel.getByLabelText(get("memberSearch")), { target: { value: "Ro" } });
    expect(receipt).toBeEmptyDOMElement();
  });

  it.each(["en", "es"])("blocks same-name members in the same chapter without exposing IDs (%s)", async (lang) => {
    const privateId = "0fd2b09b-3a23-4f15-8d01-da7a2f9603fb";
    const api = stewardApi({ searchCaseMembers: vi.fn().mockResolvedValue([
      { userId: privateId, fullName: "Pat Example", chapterName: "ED", memberCode: privateId },
      { userId: "two", fullName: "Pat  Example", chapterName: " ed " },
      { userId: "three", fullName: "Ｐat Example", chapterName: "ED" },
      { userId: "zwsp", fullName: "Pat Ex\u200Bample", chapterName: "ED" },
      { userId: "zwnj", fullName: "Pat Ex\u200Cample", chapterName: "ED" },
      { userId: "bom", fullName: "Pat Ex\uFEFFample", chapterName: "ED" },
      { userId: "four", fullName: "Pat Example", chapterName: "Health" },
    ]) });
    wrap(<StewardCaseIntake api={api} />, lang);
    const { submit, label } = await fillStewardIntake("Shift change", null, lang);
    const ambiguous = await screen.findAllByRole("button", { name: /^[PＰ]at Ex[\u200B\u200C\uFEFF ]?ample · ED$/i });
    expect(ambiguous).toHaveLength(6);
    for (const button of ambiguous) {
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(label("memberAmbiguous"));
      fireEvent.click(button);
    }
    expect(screen.getByRole("alert")).not.toHaveTextContent(privateId);
    fireEvent.click(submit);
    expect(api.openCaseForMember).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Pat Example · Health" }));
    await act(async () => { fireEvent.click(submit); });
    expect(api.openCaseForMember).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ memberId: "four" }));
  });

  it.each([
    ["José Example", "Jose\u200B\u0301 Example"],
    ["Pat Example", "Pat Ex\uFE00ample"],
    ["Pat Example", "Pat Ex\uFE0Fample"],
    ["Pat Example", "Pat Ex\u{E0100}ample"],
  ])("blocks both members when %s and %s look alike", async (first, second) => {
    const api = stewardApi({ searchCaseMembers: vi.fn().mockResolvedValue([
      { userId: "one", fullName: first, chapterName: "ED" },
      { userId: "two", fullName: second, chapterName: "ED" },
    ]) });
    wrap(<StewardCaseIntake api={api} />);
    const { label } = await fillStewardIntake("Shift change", null);
    for (const name of [first, second]) {
      const button = await screen.findByRole("button", { name: `${name} · ED` });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(label("memberAmbiguous"));
    }
  });

  it.each([["José Example", "one"], ["Jose Example", "two"]])(
    "allows selecting %s when the accent distinguishes two members", async (name, memberId) => {
      const api = stewardApi({ searchCaseMembers: vi.fn().mockResolvedValue([
        { userId: "one", fullName: "José Example", chapterName: "ED" },
        { userId: "two", fullName: "Jose Example", chapterName: "ED" },
      ]) });
      wrap(<StewardCaseIntake api={api} />);
      const { submit } = await fillStewardIntake("Shift change", null);
      fireEvent.click(await screen.findByRole("button", { name: `${name} · ED` }));
      await act(async () => { fireEvent.click(submit); });
      expect(api.openCaseForMember).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ memberId }));
    },
  );

  it("shows a unique authorized distinction alongside identical names", async () => {
    const api = stewardApi({ searchCaseMembers: vi.fn().mockResolvedValue([
      { userId: "one", fullName: "Ruth Kimball", chapterName: "ED", unitName: "Unit A" },
      { userId: "two", fullName: "Ruth Kimball", chapterName: "ED", unitName: "Unit B" },
      { userId: "three", fullName: "Ruth Kimball", chapterName: "ED" },
    ]) });
    wrap(<StewardCaseIntake api={api} />);
    const label = (key) => t("en", `caseIntake.${key}`);
    fireEvent.change(screen.getByRole("searchbox", { name: label("memberSearch") }), { target: { value: "Ru" } });
    fireEvent.click(screen.getByRole("button", { name: label("memberSearchButton") }));
    expect(await screen.findByRole("button", { name: "Ruth Kimball · ED" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Ruth Kimball · ED · Unit: Unit B" }));
    fireEvent.change(screen.getByLabelText(label("title")), { target: { value: "Shift change" } });
    fireEvent.change(screen.getByLabelText(t("en", "cases.caseType")), { target: { value: "Scheduling" } });
    const submit = screen.getByRole("button", { name: label("open") });
    expect(screen.getByText(/ED · Unit: Unit B/)).toBeVisible();
    await act(async () => { fireEvent.click(submit); });
    expect(api.openCaseForMember).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ memberId: "two" }));
  });

  it.each([
    ["network error", "en", () => Promise.reject(new TypeError("Failed to fetch")), false],
    ["empty receipt", "es", () => Promise.resolve({ caseId: " ", assigned: true }), true],
    ["uncoded error", "en", () => Promise.reject(new Error("Unexpected response")), true],
    ["gateway error with a refusal-like code", "en", () => openMemberCase({ rpc: async () => ({ status: 502, error: { code: "42501", message: "Bad gateway" } }) }, {}), true],
  ])("preserves the draft after %s and blocks a blind repeat", async (_scenario, lang, initialResult, discard) => {
    const api = stewardApi();
    api.openCaseForMember.mockImplementationOnce(initialResult);
    const onChanged = vi.fn();
    const onNotice = vi.fn();
    wrap(<StewardCaseIntake api={api} onChanged={onChanged} onNotice={onNotice} />, lang);
    const { input, submit, label } = await fillStewardIntake("Shift change", undefined, lang);
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(label("openUnconfirmed"));
    expect(input).toHaveValue("Shift change");
    expect(submit).toBeDisabled();
    expect(submit).toHaveAccessibleDescription(label("openUnconfirmed"));
    expect(onChanged).not.toHaveBeenCalled();
    expect(onNotice).not.toHaveBeenCalled();
    fireEvent.submit(submit.form);
    expect(api.openCaseForMember).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: label("checkCaseList") }));
    expect(onChanged).toHaveBeenCalledOnce();
    expect(submit).toBeDisabled();
    if (discard) {
      // #15869: asked once before the typed case is erased.
      fireEvent.click(screen.getByRole("button", { name: label("discardDraft") }));
      expect(input).toHaveValue("Shift change");
      fireEvent.click(screen.getByRole("button", { name: t(lang, "leave.discard") }));
      expect(input).toHaveValue("");
      expect(screen.getByRole("searchbox", { name: label("memberSearch") })).toHaveValue("");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(api.openCaseForMember).toHaveBeenCalledOnce();
    } else {
      fireEvent.click(screen.getByRole("button", { name: label("openAgainAnyway") }));
      expect(await screen.findByText(t(lang, "caseIntake.opened", { reference: "GR-2026-00009" }))).toBeVisible();
      expect(api.openCaseForMember).toHaveBeenCalledTimes(2);
      expect(api.openCaseForMember).toHaveBeenLastCalledWith(expect.objectContaining({ memberId: "m1", title: "Shift change" }));
    }
  });

  it.each(["en", "es"])("opens the case already filed instead of a second one, in %s", async (lang) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-13T14:30:00.000Z"));
    const filed = { id: "c9", user_id: "m1", reference: "GR-2026-00009", title: "Shift change", description: "", case_type: "Scheduling", incident_date: null, status: "active", created_at: "2026-08-13T14:30:30+00:00" };
    const api = stewardApi({ listMemberCases: vi.fn().mockResolvedValue([filed]) });
    api.openCaseForMember.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { props } = coordinatorIntake({}, undefined);
    props.api = api;
    wrap(<StewardCaseIntake {...props} />, lang);
    const { submit, label } = await fillStewardIntake("Shift change", undefined, lang);
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(label("openUnconfirmed"));
    fireEvent.click(screen.getByRole("button", { name: label("openAgainAnyway") }));
    expect(await screen.findByText(t(lang, "caseIntake.followUp.receipt", { reference: "GR-2026-00009" }))).toBeVisible();
    expect(api.listMemberCases).toHaveBeenCalledWith("m1", "campaign", "2026-08-13T14:30:00.000Z");
    expect(api.openCaseForMember).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("checks the Steward's assigned cases and stops if the list cannot be read", async () => {
    const api = stewardApi({ listMemberCases: vi.fn().mockRejectedValueOnce(new TypeError("Offline"))
      .mockResolvedValueOnce([{ id: "c9", user_id: "m1", title: "Shift change", reference: "GR-2026-00009",
        case_type: "Scheduling", status: "active", created_at: new Date().toISOString() }]) });
    api.openCaseForMember.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    wrap(<StewardCaseIntake api={api} />);
    const { submit, label } = await fillStewardIntake("Shift change");
    fireEvent.click(submit);
    await screen.findByRole("alert");
    const retry = screen.getByRole("button", { name: label("openAgainAnyway") });
    await act(async () => fireEvent.click(retry));
    expect(api.openCaseForMember).toHaveBeenCalledOnce();
    fireEvent.click(retry);
    expect(await screen.findByText(/GR-2026-00009/)).toBeVisible();
    expect(api.openCaseForMember).toHaveBeenCalledOnce();
  });

  it.each(["en", "es"])("files a new case when the earlier one with the same words is closed or older, in %s", async (lang) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-13T14:30:00.000Z"));
    const earlier = { id: "c8", user_id: "m1", reference: "GR-2026-00008", title: "Shift change", description: "", case_type: "Scheduling", incident_date: null, status: "active", created_at: "2026-08-01T14:30:00+00:00" };
    const closed = { ...earlier, id: "c7", reference: "GR-2026-00007", status: "resolved", created_at: "2026-08-13T14:31:00+00:00" };
    const api = stewardApi({ listMemberCases: vi.fn().mockResolvedValue([earlier, closed]) });
    api.openCaseForMember.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({ caseId, reference: "GR-2026-00009" });
    const { props } = coordinatorIntake({}, undefined);
    props.api = api;
    wrap(<StewardCaseIntake {...props} />, lang);
    const { submit, label } = await fillStewardIntake("Shift change", undefined, lang);
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(label("openUnconfirmed"));
    vi.setSystemTime(new Date("2026-08-13T14:35:00.000Z"));
    fireEvent.click(screen.getByRole("button", { name: label("openAgainAnyway") }));
    expect(await screen.findByText(t(lang, "caseIntake.followUp.receipt", { reference: "GR-2026-00009" }))).toBeVisible();
    expect(api.openCaseForMember).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  // #15869: a case created more than 5 minutes ahead of now is a clock that is
  // off, not this filing, so the press files a new one.
  it.each(["en", "es"])("files a new case when the only match is dated too far ahead, in %s", async (lang) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-13T14:30:00.000Z"));
    const ahead = { id: "c6", user_id: "m1", reference: "GR-2026-00006", title: "Shift change", description: "", case_type: "Scheduling", incident_date: null, status: "active", created_at: "2026-08-13T14:40:00+00:00" };
    const api = stewardApi({ listMemberCases: vi.fn().mockResolvedValue([ahead]) });
    api.openCaseForMember.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({ caseId, reference: "GR-2026-00009" });
    const { props } = coordinatorIntake({}, undefined);
    props.api = api;
    wrap(<StewardCaseIntake {...props} />, lang);
    const { submit, label } = await fillStewardIntake("Shift change", undefined, lang);
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(label("openUnconfirmed"));
    fireEvent.click(screen.getByRole("button", { name: label("openAgainAnyway") }));
    expect(await screen.findByText(t(lang, "caseIntake.followUp.receipt", { reference: "GR-2026-00009" }))).toBeVisible();
    expect(api.openCaseForMember).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it.each(["22023", "42501", "23505", "PGRST202"])("keeps the form editable after a confirmed refusal (%s)", async (code) => {
    const api = stewardApi();
    api.openCaseForMember.mockRejectedValueOnce(Object.assign(new Error("Rejected by server"), { code }));
    wrap(<StewardCaseIntake api={api} />);
    const { input, submit, label } = await fillStewardIntake("Shift change");
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).not.toHaveTextContent(label("openUnconfirmed"));
    expect(submit).toBeEnabled();
    expect(input).toHaveValue("Shift change");
    fireEvent.change(input, { target: { value: "Corrected shift change" } });
    await act(async () => { fireEvent.click(submit); });
    expect(api.openCaseForMember).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Corrected shift change" }));
  });

  it("checks from the corrected press after a confirmed refusal and a lost answer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-08-13T14:00:00Z"));
      const earlier = { id: "c8", user_id: "m1", title: "Shift change", reference: "GR-2026-00008",
        case_type: "Scheduling", status: "active", created_at: "2026-08-13T14:05:00Z" };
      const api = stewardApi({ listMemberCases: vi.fn().mockResolvedValue([earlier]) });
      api.openCaseForMember.mockRejectedValueOnce(Object.assign(new Error("Refused"), { code: "22023" }))
        .mockRejectedValueOnce(new TypeError("Failed to fetch"));
      wrap(<StewardCaseIntake api={api} />);
      const { input, submit, label } = await fillStewardIntake("Shift");
      fireEvent.click(submit);
      expect(await screen.findByRole("alert")).not.toHaveTextContent(label("openUnconfirmed"));
      vi.setSystemTime(new Date("2026-08-13T14:30:00Z"));
      fireEvent.change(input, { target: { value: "Shift change" } });
      fireEvent.click(submit);
      expect(await screen.findByRole("alert")).toHaveTextContent(label("openUnconfirmed"));
      fireEvent.click(screen.getByRole("button", { name: label("openAgainAnyway") }));
      expect(await screen.findByText(/GR-2026-00009/)).toBeVisible();
      expect(api.openCaseForMember).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("confirms a receipt with only a case ID without displaying the ID", async () => {
    const api = stewardApi({ openCaseForMember: vi.fn().mockResolvedValue({ caseId: "opaque-case-id" }) });
    const onChanged = vi.fn();
    wrap(<StewardCaseIntake api={api} onChanged={onChanged} />);
    const { submit, label } = await fillStewardIntake("Shift change");
    fireEvent.click(submit);
    expect(await screen.findByText(label("openedWithoutReference"))).toBeVisible();
    expect(screen.queryByText(/opaque-case-id/)).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("lists member-started cases waiting for a steward and takes one onto the caseload", async () => {
    const api = stewardApi();
    const onChanged = vi.fn();
    wrap(<StewardCaseIntake api={api} onChanged={onChanged} />);
    const panel = screen.getByText("Issues waiting for a committee member").closest("section");
    // #7015: the row names the case by type and step; the member's name stays
    // on the steward's queue.
    expect(await within(panel).findByText("GR-2026-60002 · Pay · Intake")).toBeInTheDocument();
    expect(within(panel).getByText(/For Bernadette Szabo · Due Nov 13, 2026/)).toBeInTheDocument();
    api.listUnassignedCases.mockResolvedValueOnce({ state: "ready", rows: [] });
    await act(async () => { fireEvent.click(within(panel).getByRole("button", { name: "Take this issue" })); });
    expect(api.claimCase).toHaveBeenCalledWith("c1");
    expect(onChanged).toHaveBeenCalled();
    expect(await within(panel).findByText(t("en", "caseIntake.unassignedEmpty"))).toBeInTheDocument();
  });

  it("says so when the waiting list is not available yet or fails, with a retry", async () => {
    const unavailable = stewardApi({ listUnassignedCases: vi.fn().mockResolvedValue({ state: "unavailable", rows: [] }) });
    const view = wrap(<StewardCaseIntake api={unavailable} />);
    expect(await screen.findByText(t("en", "caseIntake.unassignedUnavailable"))).toBeInTheDocument();
    view.unmount();
    const failing = stewardApi({ listUnassignedCases: vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue({ state: "ready", rows: [] }) });
    wrap(<StewardCaseIntake api={failing} />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(t("en", "caseIntake.unassignedEmpty"))).toBeInTheDocument();
  });

  it("renders nothing for an API without the intake routines, and speaks Spanish", async () => {
    const { container } = wrap(<StewardCaseIntake api={{}} />);
    expect(container).toBeEmptyDOMElement();
    cleanup();
    wrap(<StewardCaseIntake api={stewardApi()} />, "es");
    expect(screen.getByText("Abrir un asunto para un trabajador")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Tomar este asunto" })).toBeInTheDocument();
  });
});

const CASE = {
  id: "case-1", reference: "GR-2026-02842", title: "Written warning", type: "Discipline", articles: "Art 9",
  status: "active", step: "Intake", deadline: "Oct 22, 2026", deadlineValue: "2026-10-22", updates: [], files: [],
};
const casesData = (cases = [CASE]) => ({ member: { id: "m1", organizationId: "o1", chapterId: "c1" }, cases });

describe("member Cases: details on intake and on the case, and the case's own address", () => {
  it("sends the case details with the member's new case", async () => {
    const onCreateCase = vi.fn().mockResolvedValue({ caseId: CASE.id, reference: CASE.reference });
    wrap(<CasesView data={casesData([])} onCreateCase={onCreateCase} onMessages={() => {}} />);
    fireEvent.click(screen.getAllByRole("button", { name: t("en", "mcases.startCase") })[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Call-back pay short" } });
    fireEvent.change(within(dialog).getByLabelText("What happened"), { target: { value: "Paid 1.5 hours, owed 3." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.click(within(dialog).getByText("Already filed or given a deadline?"));
    fireEvent.change(within(dialog).getByLabelText("Informal or filed"), { target: { value: "informal" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.change(within(dialog).getByLabelText("Remedy sought"), { target: { value: "Pay the missing hours" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: t("en", "cases.createCase") })); });
    expect(onCreateCase).toHaveBeenCalledWith(expect.objectContaining({
      title: "Call-back pay short", description: "Paid 1.5 hours, owed 3.", filingStatus: "informal", remedySought: "Pay the missing hours",
    }));
  });

  it("shows the stored details in the case pop-up and puts the case in the address bar", async () => {
    const loadCaseDetails = vi.fn().mockResolvedValue({ description: "Warned on Oct 1.", incidentDate: "2026-10-01", remedySought: null, filingStatus: "filed" });
    wrap(<CasesView data={casesData()} loadCaseDetails={loadCaseDetails} onMessages={() => {}} />);
    fireEvent.click(screen.getAllByText("Written warning")[0]);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Warned on Oct 1.")).toBeInTheDocument();
    expect(within(dialog).getByText("Filed with the employer")).toBeInTheDocument();
    expect(within(dialog).getByText("Not recorded")).toBeInTheDocument();
    expect(loadCaseDetails).toHaveBeenCalledWith("case-1");
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("case")).toBe("case-1"));
    fireEvent.click(within(dialog).getByRole("button", { name: t("en", "dialogs.close") }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("case")).toBeNull());
  });

  it("shows informal cases, unrecorded fields and a failed details read plainly", async () => {
    const view = wrap(<CaseDetailsSummary caseId="c1" loadDetails={vi.fn().mockResolvedValue({ description: null, incidentDate: "not-a-date", remedySought: "Back pay", filingStatus: "informal" })} />);
    expect(await screen.findByText("Informal: not filed with the employer")).toBeInTheDocument();
    expect(screen.getByText("Back pay")).toBeInTheDocument();
    expect(screen.getAllByText("Not recorded")).toHaveLength(2);
    view.unmount();
    wrap(<CaseDetailsSummary caseId="c2" loadDetails={vi.fn().mockRejectedValue(new Error("x"))} />);
    expect(await screen.findByText("Issue details could not be loaded.")).toBeInTheDocument();
    cleanup();
    const { container } = wrap(<CaseDetailsSummary caseId="c3" loadDetails={null} />);
    expect(container).toBeEmptyDOMElement();
  });


  it("puts the case details into the exported packet, and leaves them out where none exist", async () => {
    const item = { ...CASE, files: [] };
    const read = (zip) => JSON.parse(new TextDecoder().decode(unzipSync(zip)["case-summary.json"]));
    const withDetails = read(await buildCasePacket(item, async () => new ArrayBuffer(0), { description: "Warned on Oct 1.", incidentDate: "2026-10-01", remedySought: "Rescind", filingStatus: "filed" }));
    expect(withDetails.details).toEqual({ description: "Warned on Oct 1.", incidentDate: "2026-10-01", remedySought: "Rescind", filingStatus: "filed" });
    expect(read(await buildCasePacket(item, async () => new ArrayBuffer(0))).details).toBeUndefined();
  });

  it("hides the details block where details are not available", async () => {
    wrap(<CaseDetailsSummary caseId="c1" loadDetails={vi.fn().mockResolvedValue(null)} />);
    await act(async () => {});
    expect(screen.queryByText("Issue details")).not.toBeInTheDocument();
  });
});

describe("the migration", () => {
  const files = readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql")).sort();
  const name = "20261030204500_steward_case_intake.sql";
  const sql = readFileSync(`supabase/migrations/${name}`, "utf8");
  const body = (fn) => {
    const start = sql.indexOf(`create or replace function public.${fn}(`);
    return sql.slice(start, sql.indexOf("$function$;", start));
  };

  it("sorts after every migration it was admitted behind", () => {
    // It sorted last when it merged; later stamps (20261030214501, ballot
    // nominations) follow it, so the admission order is what stays pinned.
    expect(files.indexOf(name)).toBeGreaterThan(files.indexOf("20261030203101_event_staff_drafts_and_rsvp_switch.sql"));
    expect(files.indexOf("20261030203101_event_staff_drafts_and_rsvp_switch.sql")).toBeGreaterThan(-1);
  });

  it("starts both writers with the case-graph lock and declares no initializers", () => {
    for (const fn of ["open_member_case", "claim_member_case"]) {
      const source = body(fn);
      expect(source).toMatch(/as \$function\$\nbegin\n {2}perform private\.lock_case_graph\(array\[\(select auth\.uid\(\)\)\], array\[\]::uuid\[\]\);/);
      const declarations = /declare\n([\s\S]*?)\nbegin/.exec(source)[1];
      expect(declarations).not.toMatch(/:=|\bdefault\b/);
    }
  });

  it("opens a case for someone else only inside the caller's staff scope, and assigns only a steward in scope", () => {
    const source = body("open_member_case");
    expect(source).toContain("public.member_has_role(array['steward', 'coordinator', 'admin'])");
    expect(source).toContain("steward_scope := public.staff_can_see_user(p_member_id, 'steward');");
    expect(source).toContain("raise exception 'member outside your scope' using errcode = '42501';");
    expect(source).toContain("assign := coalesce(p_assign_self, true) and steward_scope;");
    expect(source).toContain("created := public.create_member_case(p_title, p_deadline, p_case_type, p_articles);");
    expect(source).toContain("insert into public.member_case_assignment_audit");
  });

  it("lets a steward take only an active, unassigned, unrestricted case in scope that is not their own", () => {
    const source = body("claim_member_case");
    expect(source).toContain("or not public.staff_can_see_user(case_row.user_id, 'steward')");
    expect(source).toContain("or case_row.is_restricted then");
    expect(source).toContain("if case_row.user_id = caller then");
    expect(source).toContain("if case_row.status <> 'active' then");
    expect(source).toContain("raise exception 'this case already has a steward' using errcode = '23505';");
    const list = body("list_unassigned_chapter_cases");
    for (const predicate of ["c.steward_user_id is null", "not c.is_restricted", "c.user_id <> caller", "public.staff_can_see_user(c.user_id, 'steward')"]) {
      expect(list).toContain(predicate);
    }
  });

  it("grants each new routine to authenticated only, after revoking it from everyone", () => {
    for (const signature of [
      "public.open_member_case(uuid, text, text, text, date, text, date, text, text, boolean)",
      "public.claim_member_case(uuid)",
      "public.list_unassigned_chapter_cases()",
      "public.list_case_member_candidates(text)",
    ]) {
      expect(sql).toContain(`revoke all on function ${signature}`);
      expect(sql).toMatch(new RegExp(`grant execute on function ${signature.replace(/[().]/g, "\\$&")}\\s+to authenticated;`));
    }
    expect(sql).not.toMatch(/grant (?:insert|update)[^;]*on (?:table )?public\.member_cases/i);
  });
});

// Live proof on the disposable database (SUPABASE_DB_URL, loopback 55000-59999).
const live = process.env.SUPABASE_DB_URL ? describe : describe.skip;

live("steward case intake on a disposable database", () => {
  let client;

  beforeAll(async () => {
    assertDisposableProofUrl(process.env.SUPABASE_DB_URL);
    client = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, application_name: "steward-case-intake-proof" });
    await client.connect();
    await client.query("set statement_timeout = '20s'");
    await client.query("begin");
  });

  afterAll(async () => {
    await client?.query("rollback").catch(() => {});
    await client?.end();
  });

  const asOwner = async () => {
    await client.query("reset role");
    await client.query("select set_config('request.jwt.claims','',true)");
  };
  const actAs = async (userId) => {
    await asOwner();
    const session = randomUUID();
    await client.query("insert into auth.sessions(id,user_id,aal,created_at,updated_at) values ($1,$2,'aal2',now(),now())", [session, userId]);
    await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2", session_id: session })]);
    await client.query("set local role authenticated");
  };
  const capture = async (statement, args = []) => {
    await client.query("savepoint cell");
    try {
      const result = await client.query(statement, args);
      await client.query("release savepoint cell");
      return { ok: true, value: result.rows[0]?.v ?? null, rows: result.rows, code: "" };
    } catch (error) {
      await client.query("rollback to savepoint cell");
      return { ok: false, value: null, rows: [], code: error.code || "", message: error.message };
    }
  };

  let t;
  const person = async (chapter, { organization = t.orgA, role = null, name } = {}) => {
    await asOwner();
    const id = randomUUID();
    await client.query("insert into auth.users(id,email) values ($1,$2)", [id, `${id}@example.invalid`]);
    await client.query("update public.member_profiles set chapter_id=$2, full_name=$3 where id=$1", [id, chapter, name ?? `Proof ${id.slice(0, 8)}`]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [organization, id]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [id, chapter]);
    await client.query("insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at) values ($1,$2,'totp','verified',now(),now())", [randomUUID(), id]);
    if (role) {
      await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
      await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,$2,$3)", [id, role, chapter]);
    }
    return id;
  };

  it("opens, lists, claims and refuses exactly inside the steward's scope", async () => {
    const orgA = randomUUID();
    const orgB = randomUUID();
    t = { orgA, orgB, local: `sci-local-${orgA}`, other: `sci-other-${orgB}` };
    await client.query("insert into public.organizations(id,slug,name) values ($1,$2,$3), ($4,$5,$6)",
      [orgA, `sci-${orgA}`, `Steward Intake A ${orgA}`, orgB, `sci-${orgB}`, `Steward Intake B ${orgB}`]);
    await client.query(`insert into public.chapters(id,name,slug,region,organization_id,order_index)
      values ($1,'Intake Local',$1,'proof',$3,9971), ($2,'Other Local',$2,'proof',$4,9972)`, [t.local, t.other, orgA, orgB]);
    const steward = await person(t.local, { role: "steward", name: "Tamsin Proof" });
    const otherSteward = await person(t.local, { role: "steward", name: "Odette Proof" });
    const member = await person(t.local, { name: "Ruth Kimball Proof" });
    const plain = await person(t.local, { name: "Plain Member Proof" });
    const outsider = await person(t.other, { organization: orgB, name: "Ruth Outsider Proof" });

    // A steward finds the member, never the other organization's namesake.
    await actAs(steward);
    const found = await capture("select public.list_case_member_candidates('Ruth') as v");
    expect(found.ok, found.message).toBe(true);
    expect(found.value.map((row) => row.userId)).toEqual([member]);

    // Opened for the member, with every detail, and on the steward's caseload.
    const opened = await capture(`select public.open_member_case($1,'Written warning','Discipline','Art 9',null,
      'Warned for refusing overtime.', current_date - 29, 'Rescind the warning', 'filed', true) as v`, [member]);
    expect(opened.ok, opened.message).toBe(true);
    expect(opened.value).toMatchObject({ assigned: true });
    const caseload = await capture("select c.user_id, c.steward_user_id, c.description, c.remedy_sought, c.filing_status, c.incident_date is not null as dated from public.member_cases c where c.id = $1", [opened.value.caseId]);
    expect(caseload.rows[0]).toMatchObject({ user_id: member, steward_user_id: steward, description: "Warned for refusing overtime.", remedy_sought: "Rescind the warning", filing_status: "filed", dated: true });

    // Out of scope, wrong role, bad status value: refused.
    expect((await capture("select public.open_member_case($1,'x','Pay','',null,null,null,null,null,true) as v", [outsider])).code).toBe("42501");
    expect((await capture("select public.open_member_case($1,'x','Pay','',null,null,null,null,'maybe',true) as v", [member])).code).toBe("22023");
    await actAs(plain);
    expect((await capture("select public.open_member_case($1,'x','Pay','',null,null,null,null,null,true) as v", [member])).code).toBe("42501");

    // The member's own case carries its details and waits for a steward.
    await actAs(member);
    const own = await capture("select public.open_member_case(null,'Call-back pay','Pay','',null,'Paid 1.5 hours, owed 3.',null,'Back pay','informal',true) as v");
    expect(own.ok, own.message).toBe(true);
    expect(own.value).toMatchObject({ assigned: false });
    expect((await capture("update public.member_cases set description = 'edited' where id = $1", [own.value.caseId])).code).toBe("42501");

    await actAs(steward);
    // New chapters start with steward reading off (#14648). Check both
    // states without changing the defaults for any other chapter.
    expect((await capture("select public.list_unassigned_chapter_cases() as v")).value).toEqual([]);
    await asOwner();
    await openStewardReadingLikeBefore(client, [orgA]);
    await actAs(steward);
    const waiting = await capture("select public.list_unassigned_chapter_cases() as v");
    expect(waiting.ok, waiting.message).toBe(true);
    expect(waiting.value.map((row) => row.id)).toEqual([own.value.caseId]);
    expect(waiting.value[0]).toMatchObject({ memberName: "Ruth Kimball Proof", filingStatus: "informal", caseType: "Pay" });
    const claimed = await capture("select public.claim_member_case($1) as v", [own.value.caseId]);
    expect(claimed.ok, claimed.message).toBe(true);
    expect((await capture("select public.list_unassigned_chapter_cases() as v")).value).toEqual([]);
    const visible = await capture("select count(*)::int as v from public.member_cases where id = $1 and steward_user_id = $2", [own.value.caseId, steward]);
    expect(visible.value).toBe(1);

    await actAs(otherSteward);
    expect((await capture("select public.claim_member_case($1) as v", [own.value.caseId])).code).toBe("23505");
    await actAs(plain);
    expect((await capture("select public.claim_member_case($1) as v", [own.value.caseId])).code).toBe("42501");
    expect((await capture("select public.list_unassigned_chapter_cases() as v")).code).toBe("42501");

    await asOwner();
    const audit = await capture("select count(*)::int as v from public.member_case_assignment_audit where case_id = any($1::uuid[])", [[opened.value.caseId, own.value.caseId]]);
    expect(audit.value).toBe(2);
  });

  it("rejects a stale chapter before a filing and checks name collisions beyond the cap", async () => {
    const steward = await person(t.local, { role: "steward", name: "Scope Steward" });
    const member = await person(t.local, { name: "Twin Member" });
    for (let i = 0; i < 19; i++) await person(t.local, { name: `Twin Member ${i}` });
    const lookup = "select public.list_case_member_candidates('Twin Member','steward',$1) as v";
    await actAs(steward);
    const exact = await capture(lookup, [t.local]);
    expect(exact.value, exact.message).toMatchObject({ has_more: false });
    expect(exact.value.candidates).toHaveLength(20);
    await person(t.local, { name: "Ｔwin\u200b\u00a0Member" });
    await actAs(steward);
    const more = await capture(lookup, [t.local]);
    expect(more.value.has_more).toBe(true);
    expect(more.value.candidates.find(row => row.userId === member)?.is_ambiguous).toBe(true);
    const open = "select public.open_member_case($1,'Scope proof','Pay','',null,null,null,null,null,false,$2,$3) as v";
    expect((await capture(open, [member, t.local, "steward"])).code).toBe("PT409");
    expect((await capture(open, [member, t.local, "coordinator"])).code).toBe("42501");
    await actAs(member);
    expect((await capture(open, [null, t.other, "member"])).code).toBe("PT409");
    expect((await capture("select count(*)::int as v from public.member_cases where user_id=$1", [member])).value).toBe(0);
    expect((await capture(open, [null, t.local, "member"])).value.chapterId).toBe(t.local);
  }, 30000);

  it("opens under the initiating hat and refuses to overwrite a concurrent assignment", async () => {
    const dual = await person(t.local, { role: "steward", name: "Dual Role" });
    await client.query("insert into public.member_roles(user_id,role,chapter_id) values ($1,'coordinator',$2)", [dual, t.local]);
    await client.query("insert into public.member_role_chapters(user_id,role,chapter_id) values ($1,'coordinator',$2)", [dual, t.local]);
    const target = await person(t.local, { name: "Scoped Recipient" });
    await actAs(dual);
    const open = await capture("select public.open_member_case($1,'Dual role','Pay','',null,null,null,null,null,true,$2,'coordinator') as v", [target, t.local]);
    expect(open.value, open.message).toMatchObject({ assigned: false, chapterId: t.local });
    const id = open.value.caseId;
    const candidates = await capture("select public.list_case_steward_candidates($1,0,1) as v", [id]);
    expect(candidates.value, candidates.message).toMatchObject({ has_more: true, candidates: [{ fullName: "Dual Role", is_ambiguous: false }] });
    const firstTwin = await person(t.local, { role: "steward", name: "Avery Twin" });
    const secondTwin = await person(t.local, { role: "steward", name: "Avery Twin" });
    await actAs(dual);
    const page = "select public.list_case_steward_candidates($1,$2,1) as v";
    expect((await capture(page, [id, 0])).value.candidates[0]).toMatchObject({ is_ambiguous: true, unitName: null });
    await asOwner();
    for (const [user, label] of [[firstTwin, "Depot East"], [secondTwin, "Depot West"]]) {
      const unit = randomUUID();
      await client.query("insert into private.chapter_units(id,organization_id,chapter_id,name,kind) values ($1,$2,$3,$4,'unit')", [unit, t.orgA, t.local, label]);
      await client.query("insert into private.chapter_unit_members(unit_id,chapter_id,user_id) values ($1,$2,$3)", [unit, t.local, user]);
    }
    await actAs(dual);
    const twins = [];
    for (const offset of [0, 1]) {
      const { value, message } = await capture(page, [id, offset]);
      expect(value, message).toMatchObject({ has_more: true, candidates: [{ fullName: "Avery Twin", is_ambiguous: false }] });
      twins.push(value.candidates[0].unitName);
    }
    expect(twins.sort()).toEqual(["Depot East", "Depot West"]);
    const assign = "select public.assign_member_case($1,$2,'00000000-0000-0000-0000-000000000000',null)";
    const first = await capture(assign, [id, dual]);
    expect(first.ok, first.message).toBe(true);
    expect((await capture(assign, [id, null])).code).toBe("PT409");
    await asOwner();
    expect((await capture("select steward_user_id as v from public.member_cases where id=$1", [id])).value).toBe(dual);
  });

  it("lists only open reports, limits the projection and converts once under the steward role", async () => {
    const reporter = await person(t.local);
    const steward = await person(t.local, { role: "steward", name: "Intake Steward" });
    // private.stamp_product_identity sets chapter_id and reporter_id from the
    // caller on insert, so the reports are written with the reporter's identity.
    await actAs(reporter);
    await client.query("reset role");
    const report = randomUUID();
    await client.query(`insert into public.member_intake_reports(id,chapter_id,reporter_id,category,title,details,status,created_at)
      values ($1,$2,$3,'other','Intake proof','Private text','new',now()-interval '1 day'),
        ($4,$2,$3,'other','Closed proof','Closed text','closed',now())`, [report, t.local, reporter, randomUUID()]);
    await actAs(steward);
    const list = "select public.list_steward_open_intake_reports($1,1) as v";
    const result = await capture(list, [t.local]);
    expect(result.value, result.message).toEqual({ has_more: false, reports: [{
      id: report, category: "other", title: "Intake proof", status: "new", createdAt: expect.any(String),
    }] });
    const convert = "select public.convert_steward_intake_report($1,'case',$2) as v";
    expect((await capture(convert, [report, t.other])).ok).toBe(false);
    const first = await capture(convert, [report, t.local]);
    expect(first.value, first.message).toEqual({ target: "case", targetId: expect.any(String) });
    expect((await capture(convert, [report, t.local])).value).toEqual(first.value);
    expect((await capture(list, [t.local])).value).toEqual({ has_more: false, reports: [] });
    await asOwner();
    const saved = await client.query("select chapter_id, user_id, steward_user_id, coordinator_user_id from public.member_cases where id=$1", [first.value.targetId]);
    expect(saved.rows).toEqual([{ chapter_id: t.local, user_id: reporter, steward_user_id: steward, coordinator_user_id: null }]);
  });

  // A member who moves to another organization must not
  // carry an old, unassigned case into the new organization's stewards' reach.
  it("refuses a steward of another organization a moved member's old case", async () => {
    const mover = await person(t.local, { name: "Mover Proof" });
    const bSteward = await person(t.other, { organization: t.orgB, role: "steward", name: "Other Org Steward Proof" });
    await actAs(mover);
    const old = await capture("select public.open_member_case(null,'Old case','Pay','',null,null,null,null,null,true) as v");
    expect(old.ok, old.message).toBe(true);

    await asOwner();
    await client.query("update public.organization_memberships set status='revoked', revoked_at=now() where user_id=$1 and organization_id=$2", [mover, t.orgA]);
    await client.query("update public.member_chapter_memberships set status='revoked', revoked_at=now() where user_id=$1 and chapter_id=$2", [mover, t.local]);
    await client.query("insert into public.organization_memberships(organization_id,user_id,status) values ($1,$2,'active') on conflict do nothing", [t.orgB, mover]);
    await client.query("insert into public.member_chapter_memberships(user_id,chapter_id,status) values ($1,$2,'active') on conflict do nothing", [mover, t.other]);
    await client.query("update public.member_profiles set chapter_id=$2 where id=$1", [mover, t.other]);

    await actAs(bSteward);
    expect((await capture("select public.claim_member_case($1) as v", [old.value.caseId])).code).toBe("42501");
    const waiting = await capture("select public.list_unassigned_chapter_cases() as v");
    expect(waiting.ok, waiting.message).toBe(true);
    expect(waiting.value.map((row) => row.id)).not.toContain(old.value.caseId);
    await asOwner();
    const untouched = await capture("select steward_user_id as v from public.member_cases where id = $1", [old.value.caseId]);
    expect(untouched.value).toBeNull();
  });
});
