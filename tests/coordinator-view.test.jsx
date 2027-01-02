import { answerCaseMove, MOVE_OUTCOME } from "./helpers/answer-case-move.js";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { confirmEvidenceUpload } from "./helpers/confirm-evidence-upload.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { sharedEditText } from "../src/lib/i18n/sharedFormEdit.js";
import { coordinatorOutcomeT } from "../src/lib/i18n/coordinatorOutcome.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { demoDeskTrends } from "../src/components/staffDesk/demoDeskTrends.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { openCaseToolsForm, openCaseToolsTab } from "./helpers/caseToolsTabs.js";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { catalogue } from "../src/lib/i18n.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { formatCalendarDay } from "../src/lib/i18n/zonedDates.js";
import { assignMemberCase, filterCoordinatorFocus, loadCoordinatorDesk, MemberApiError } from "../src/lib/memberApi.js";
import { listOpenCaseworkDeadlines } from "../src/lib/caseworkApi.js";
import { clearDeviceParityState, deviceParityValue } from "../src/lib/deviceParity.js";
import { addDays, zoneDay, zoneWallClockInstant } from "../src/lib/zoneTime.js";

// The document panel receives bytes now, not a link, and mints its own object
// URL — jsdom implements neither side of that, so both are stubbed.
beforeEach(() => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:coordinator-file");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  clearDeviceParityState();
});

// Tooling ledger 1058: the desk compares deadlines on the group clock, Eastern
// until a group's own zone arrives (the fixture cases carry none), so dated
// fixtures name their days and times on that clock, never the test machine's
// (UTC in CI). The cases below run at a fixed 11 PM Eastern, when the UTC date
// is already tomorrow: before this they failed every evening from 7 PM.
const DESK_ZONE = "America/New_York";
const EASTERN_11PM = new Date("2026-11-25T04:00:00Z"); // 11 PM Eastern on Tuesday Nov 24, 2026
const deskDay = (offset) => addDays(zoneDay(new Date(), DESK_ZONE), offset);
const deskAt = (offset, hour) => zoneWallClockInstant(Date.parse(`${deskDay(offset)}T${String(hour).padStart(2, "0")}:00:00Z`), DESK_ZONE).toISOString();
const atEastern11pm = () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(EASTERN_11PM); };

// The queue starts with member plus reference; docket cards start with
// urgency and title, so the row prefix distinguishes the two surfaces.
const renataCaseName = caseListOpenerName(fallbackData.coordinatorDesk.cases[0]);

it("keeps the case zone when an overdue mixed-zone step is the next deadline", async () => {
  const testCase = { id: "case", user_id: "member", chapter_id: "chapter", deadline: "2026-12-03", time_zone: "America/Denver", status: "active" };
  const clocks = [
    { case_id: "case", id: "a", label: "Step 1", status: "active", due_at: "2026-11-27T06:00:00Z", time_zone: "America/New_York" },
    { case_id: "case", id: "b", label: "Step 2", status: "active", due_at: "2026-11-27T08:00:00Z", time_zone: "Pacific/Honolulu" },
  ];
  const client = {
    rpc: vi.fn(async (name) => ({ data: name === "list_coordinator_cases" ? [testCase] : name === "get_coordinator_kpis" ? {} : [], error: null })),
    from: vi.fn((name) => {
      const query = new Proxy({}, {
        get: (_, key) => key === "then"
          ? (resolve) => Promise.resolve({ data: name === "casework_deadlines" ? clocks : [], error: null }).then(resolve)
          : () => query,
      });
      return query;
    }),
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-27T19:00:00Z"));
  try {
    const desk = await loadCoordinatorDesk(client, "en");
    expect(desk.cases[0]).toMatchObject({
      overdue: true, deadlineLabel: "Nov 26, 2026", deadlineTimeZone: "America/Denver",
      nextDeadline: { label: "Step 2", dueOn: "2026-11-26", timeZone: "Pacific/Honolulu" },
    });
  } finally {
    vi.useRealTimers();
  }
});

// What a deadline row says first ("Open Overdue deadline for G-2418:") and
// the deadline it names; its other visible words follow in the spoken name.
const deadlineRowLead = (row) => `${row.querySelector(".visually-hidden").textContent} ${row.querySelector("strong").textContent}`;

function renderCoordinator(lang = "en", overrides = {}) {
  const api = overrides.api || {
    loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.coordinatorDesk))),
    // The period read supplies the chart and the resolution figures.
    loadTrends: vi.fn(async (unit) => demoDeskTrends("coordinator", unit)),
    // Same shape the demo hat serves: the server focus predicates mirrored
    // over the seeded desk, no further pages.
    loadCases: vi.fn(async ({ focus = "all" } = {}) => ({
      cases: filterCoordinatorFocus(JSON.parse(JSON.stringify(fallbackData.coordinatorDesk)).cases, focus),
      nextCursor: null,
    })),
  };
  const { container } = render(
    <LanguageProvider lang={lang}>
      <CoordinatorView
        data={overrides.data || { member: { initials: "JP" } }}
        api={api}
        accessActor={overrides.accessActor}
        payProofClient={overrides.payProofClient}
        onNotice={overrides.onNotice}
        caseIntakeScope={overrides.caseIntakeScope}
        onOpenTasks={overrides.onOpenTasks}
        onProfile={overrides.onProfile}
      />
    </LanguageProvider>,
    { wrapper: overrides.wrapper },
  );
  return { api, container };
}

// The demo desk no longer carries the removed casework fields. A live or
// cached desk from before the removal can, so the absence tests seed them back
// in to prove nothing is drawn from them.
function legacyDesk() {
  const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
  seed.kpis = {
    ...seed.kpis,
    inArbitration: 1,
    byStep: [{ step: "Committee review", count: 2 }, { step: "Organizer follow-up", count: 1 }],
    byArticle: [{ articles: "Supervisor interrogation", count: 2 }],
  };
  seed.cases = seed.cases.map((item, index) => ({ ...item, step: index === 0 ? "Organizer follow-up" : "Committee review", articles: index === 0 ? "Supervisor interrogation" : "" }));
  return seed;
}

describe("coordinator view", () => {
  it.each([
    ["en", false, "Nov 19, 2026, 11:00 PM MST", "Original zone: Nov 19, 2026, 10:00 PM PST", "Nov 20, 2026", "Nov 19, 2026, 12:00 PM MST"],
    ["es", true, "19 nov 2026, 11:00 p. m. MST", "Zona original: 19 nov 2026, 10:00 p. m. PST", "20 nov 2026", "19 nov 2026, 12:00 p. m. MST"],
  ])("labels distinct deadline clocks and groups by the displayed day in %s (fallback: %s)", async (lang, failFirst, viewerTime, originalClock, caseDate, noon) => {
    const cases = [{ id: "case-1", user_id: "member-1", reference: "G-1", title: "Grievance", status: "active", chapter_id: "chapter-1", deadline: "2026-11-20" }];
    const rows = [
      { id: "missed", case_id: "case-1", kind: "filing", label: "File contract response", due_at: "2026-11-20T06:00:00Z", status: "missed", time_zone: "America/Los_Angeles" },
      { id: "extended", case_id: "case-1", kind: "response", label: "County answer due", due_at: "2026-11-19T19:00:00Z", status: "extended", time_zone: "America/Denver" },
      { id: "same-offset", case_id: "case-1", kind: "hearing", label: "Hearing starts", due_at: "2026-11-19T19:00:00Z", status: "active", time_zone: "America/Hermosillo" },
    ];
    const calls = [];
    const client = {
      rpc: async (name) => ({ data: name === "list_coordinator_cases" ? cases : name === "get_coordinator_kpis" ? {} : [], error: null }),
      from: (table) => {
        let columns, filter = () => true, caseIds;
        const read = {
          select: (value) => { columns = value; return read; },
          in: (key, values) => { if (key === "case_id") caseIds = values; return read; },
          order: () => read, range: () => read, limit: () => read,
          gte: (key, value) => { filter = (row) => Date.parse(row[key]) >= Date.parse(value); return read; },
          lt: (key, value) => { filter = (row) => Date.parse(row[key]) < Date.parse(value); return read; },
          then: (done) => {
            if (table !== "casework_deadlines") return Promise.resolve({ data: [], error: null }).then(done);
            calls.push(caseIds);
            if (failFirst && calls.length === 1) return Promise.resolve({ data: null, error: { message: "transient" } }).then(done);
            const data = rows.filter(filter).map((row) => Object.fromEntries(columns.split(",").map((key) => [key, row[key]])));
            return Promise.resolve({ data, error: null }).then(done);
          },
        };
        return read;
      },
    };
    const zones = normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/Chicago" },
      chapters: [{ chapterId: "chapter-1", timeZone: "America/Denver" }] });
    renderCoordinator(lang, {
      data: { member: { chapterId: "chapter-1" } },
      wrapper: ({ children }) => <GroupTimeZonesProvider value={{ zones, ready: true }}>{children}</GroupTimeZonesProvider>,
      api: {
        loadDesk: () => loadCoordinatorDesk(client),
        listOpenCaseDeadlines: (caseIds) => listOpenCaseworkDeadlines(client, caseIds),
      },
    });
    const card = await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] });
    const filing = await within(card).findByRole("button", { name: /File contract response/ });
    expect.soft(within(card).queryByText(caseDate)).toBeInTheDocument();
    expect.soft(filing).toHaveTextContent(viewerTime);
    expect.soft(filing).toHaveTextContent(originalClock);
    expect.soft(filing).toHaveAccessibleName(expect.stringContaining(viewerTime));
    expect.soft(filing).toHaveAccessibleName(expect.stringContaining(originalClock));
    const response = within(card).getByRole("button", { name: /County answer due/ });
    expect(response).toHaveAccessibleName(expect.stringContaining(noon));
    const hearing = within(card).getByRole("button", { name: /Hearing starts/ });
    expect(hearing).toHaveAccessibleName(expect.stringContaining(noon));
    expect(hearing).not.toHaveTextContent("GMT-7");
    expect(calls).toEqual(Array.from({ length: failFirst ? 3 : 1 }, () => ["case-1"]));
  });

  it("counts one case in the Spanish action queue", async () => {
    const desk = fallbackData.coordinatorDesk;
    const cases = [desk.cases[0]];
    renderCoordinator("es", { api: { loadDesk: vi.fn(async () => ({ ...desk, cases })), loadCases: vi.fn(async () => ({ cases, nextCursor: null })) } });
    const queue = await screen.findByRole("region", { name: catalogue.es["coordinator.actionTitle"] });
    expect(await within(queue).findByText("1 abierto")).toBeVisible();
  });

  it.each([
    ["en", "Contact log", "Recorded outcome"],
    ["es", "Registro de contactos", "Resultado registrado"],
  ])("associates each case with its own contacts, outcome and files once (%s)", async (lang, logTitle, outcomeTitle) => {
    const cases = Array.from({ length: 12 }, (_, index) => ({
      id: `case-${index}`, user_id: `member-${index}`, reference: `GR-F${index}`,
      title: `Fixture issue ${index}`, status: "active", chapter_id: "chapter-1",
    }));
    let contactKeys = 0;
    let outcomeKeys = 0;
    const at = { Latest: "2026-11-20T14:00:00Z", Earlier: "2026-11-19T14:00:00Z" };
    const contacts = ["Latest", "Earlier"].flatMap((when) => cases.map((item) => ({
      id: `${item.id}-${when}`,
      get case_id() { contactKeys += 1; return item.id; },
      summary: `${when} contact for ${item.id}`, contact_type: "phone", direction: "outbound",
      contacted_at: at[when],
    })));
    const outcome = (item, when) => ({
      get case_id() { outcomeKeys += 1; return item.id; },
      outcome: "settled", summary: `${when} outcome for ${item.id}`, recorded_at: at[when], updated_at: at[when],
    });
    const outcomes = [...cases.map((item) => outcome(item, "Latest")), outcome(cases[0], "Earlier")];
    const files = ["Latest", "Earlier"].flatMap((when) => cases.map((item) => ({
      id: `file-${item.id}-${when}`, case_id: item.id, filename: `${when} evidence for ${item.id}.pdf`, created_at: at[when],
    })));
    const tables = { member_case_contacts: contacts, member_case_outcomes: outcomes, member_case_files: files };
    const replies = { list_coordinator_cases: cases, get_coordinator_kpis: { openCases: cases.length } };
    const client = {
      rpc: vi.fn(async (name) => ({ data: replies[name] ?? [], error: null })),
      from: vi.fn((name) => {
        const query = new Proxy({}, {
          get: (_, key) => key === "then"
            ? (done) => Promise.resolve({ data: tables[name] ?? [], error: null }).then(done)
            : () => query,
        });
        return query;
      }),
    };
    const api = { loadDesk: () => loadCoordinatorDesk(client, lang), openCaseFile: vi.fn() };
    renderCoordinator(lang, { api });
    const table = await screen.findByRole("table");
    fireEvent.click(within(table).getByRole("button", { name: /GR-F0/ }));

    const contactLog = (await screen.findByText(logTitle)).closest(".gq-panel");
    expect(within(contactLog).getAllByText(/contact for/).map((node) => node.textContent))
      .toEqual(["Latest contact for case-0", "Earlier contact for case-0"]);
    const recordedOutcome = screen.getByText(outcomeTitle).closest(".gq-panel");
    expect(within(recordedOutcome).getByText("Latest outcome for case-0")).toBeVisible();
    expect(within(recordedOutcome).queryByText("Earlier outcome for case-0")).toBeNull();
    expect(screen.getAllByText(/evidence for case-/).map((node) => node.textContent))
      .toEqual(["Latest evidence for case-0.pdf", "Earlier evidence for case-0.pdf"]);
    expect({ contactKeys, outcomeKeys }).toEqual({ contactKeys: contacts.length, outcomeKeys: outcomes.length });
  });

  it("does not borrow a campaign figure when loading the queue figures fails", async () => {
    const { container } = renderCoordinator("en", { api: {
      loadDesk: async () => structuredClone(fallbackData.coordinatorDesk),
      loadKpis: async () => { throw new Error("Unavailable"); },
      loadTrends: async (unit) => demoDeskTrends("coordinator", unit),
    } });
    await waitFor(() => expect(container.querySelector(".ug-desk-trends__legend")).toHaveTextContent("85"));
    expect(container.querySelectorAll(".ug-desk-tile--failed")).toHaveLength(2);
    expect(container.querySelector(".ug-desk-tile")).not.toHaveTextContent("85");
    fireEvent.click(screen.getByRole("button", { name: /^Resolution rate/ }));
    const panel = screen.getByRole("region", { name: "Resolution context" });
    expect(panel).toHaveTextContent("28 resolved out of 113");
    expect(panel).not.toHaveTextContent("In your issue queue now:");
  });

  // #15888: until the server counts step deadlines, the desk says what "due
  // this week" leaves out, beside the figures and in its breakdown.
  it.each([
    ["en", false, "Due this week goes by each issue's own date. Deadlines of single steps are not counted here yet."],
    ["es", false, "“Vencen esta semana” sigue la fecha propia de cada asunto. Aquí aún no se cuentan los plazos de cada paso."],
    ["en", true, "Due this week goes by each issue's own date. Deadlines of single steps are not counted here yet."],
  ])("says whether due this week counts step deadlines (%s, counted: %s)", async (lang, countsStepDeadlines, line) => {
    const seed = structuredClone(fallbackData.coordinatorDesk);
    seed.kpis = { ...seed.kpis, ...(countsStepDeadlines ? { countsStepDeadlines } : {}) };
    renderCoordinator(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed), loadCases: vi.fn().mockResolvedValue({ cases: [], nextCursor: null }) } });
    fireEvent.click(await screen.findByRole("button", { name: lang === "es" ? /^Vencen esta semana/u : /^Due this week/u }));
    const breakdown = await waitFor(() => { const node = document.querySelector("#coordinator-kpi-breakdown"); expect(node).not.toBeNull(); return node; });
    if (countsStepDeadlines) expect(document.body).not.toHaveTextContent(line);
    else { expect(breakdown).toHaveTextContent(line); expect(screen.getAllByText(line, { exact: false })).toHaveLength(2); }
  });

  // #16347 (BUG-UNIONGROUND-COORDINATOR-DUE-ROW-FALLBACK-WHEN-STEPS-FAIL-20261225):
  // when readOpenStepDeadlines fails, openStepDeadlines is null and the row
  // falls back to the case's own date; note that step deadlines did not load
  // instead of displaying the later case date as if it were the step date.
  it.each([
    [
      "en",
      /^Due this week/u,
      "Step deadlines couldn't load, so these rows show each issue's own date instead of the step date that put it here.",
      /Issue date: /u,
      "Step date unavailable",
    ],
    [
      "es",
      /^Vencen esta semana/u,
      "No se pudieron cargar los plazos de los pasos, así que estas filas muestran la fecha propia de cada asunto en lugar de la fecha del paso que lo trajo aquí.",
      /Fecha del asunto: /u,
      "Fecha del paso no disponible",
    ],
  ])("notes when step deadlines failed to load in the due-this-week breakdown (%s)", async (lang, tileRe, banner, rowPrefix, noDateLabel) => {
    const seed = structuredClone(fallbackData.coordinatorDesk);
    seed.kpis = { ...seed.kpis, countsStepDeadlines: true };
    const dueCases = [
      { ...seed.cases[0], id: "due-1", reference: "GR-2026-88001", deadline: "2027-02-03", nextDeadline: { dueOn: "2027-02-03", kind: "case" }, openStepDeadlines: null },
      { ...seed.cases[0], id: "due-2", reference: "GR-2026-88002", deadline: "", nextDeadline: null, openStepDeadlines: null },
    ];
    renderCoordinator(lang, {
      api: {
        loadDesk: vi.fn().mockResolvedValue(seed),
        loadCases: vi.fn().mockResolvedValue({ cases: dueCases, nextCursor: null }),
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: tileRe }));
    const breakdown = await waitFor(() => {
      const node = document.querySelector("#coordinator-kpi-breakdown");
      expect(node).not.toBeNull();
      expect(node).toHaveTextContent("GR-2026-88001");
      return node;
    });
    expect(within(breakdown).getByRole("status")).toHaveTextContent(banner);
    expect(breakdown).toHaveTextContent(rowPrefix);
    expect(breakdown).toHaveTextContent(noDateLabel);
  });

  it("labels a case without a deadline instead of inventing one", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases = [{ ...seed.cases[0], deadline: null, deadlineLabel: null, openStepDeadlines: [] }];
    renderCoordinator("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect((await screen.findAllByText("No open deadline recorded")).length).toBeGreaterThan(0);
  });

  it("offers other loaded cases as graph targets but excludes the case being edited", async () => {
    const seed = structuredClone(fallbackData.coordinatorDesk);
    seed.cases = seed.cases.map((item) => ({ ...item, chapterId: caseWritePayload.scope.chapter_id }));
    const [source, target] = seed.cases;
    renderCoordinator("en", { api: {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCaseworkCase: vi.fn().mockResolvedValue(caseWritePayload),
    } });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    await openCaseToolsTab("signals");
    openCaseToolsForm("Link another issue");
    const picker = await screen.findByRole("combobox", { name: "Related issue" });
    expect(within(picker).getByRole("option", { name: `${target.reference} · ${target.title}` })).toHaveValue(target.id);
    expect(within(picker).queryByRole("option", { name: `${source.reference} · ${source.title}` })).not.toBeInTheDocument();
  });

  it("opens an unassigned case, refreshes the queue and wires follow-up to the new issue", async () => {
    const seed = structuredClone(fallbackData.coordinatorDesk);
    const [existing] = seed.cases;
    const opened = { ...existing, id: "opened-case", reference: "GR-2026-00010", memberName: "Ruth Kimball", title: "Shift change", stewardUserId: "" };
    const member = { ...fallbackData.member, organizationId: "org", chapterId: "current-chapter" };
    const verifyIntakeChapter = vi.fn().mockResolvedValue(true);
    let written = false;
    const api = {
      loadDesk: vi.fn(async () => written ? { ...seed, cases: [opened, ...seed.cases] } : seed),
      searchCaseMembers: vi.fn().mockResolvedValue([{ userId: "member-ruth", fullName: "Ruth Kimball" }]),
      addCaseFile: vi.fn().mockResolvedValue(undefined),
      readIntakeCase: vi.fn().mockResolvedValue({ id: opened.id, organizationId: member.organizationId,
        chapterId: member.chapterId, userId: "member-ruth" }),
      loadAssignmentCandidates: vi.fn(),
      loadStaffCandidates: vi.fn(),
      assignCase: vi.fn(),
      openCaseForMember: vi.fn(async () => {
        written = true;
        return { caseId: opened.id, reference: opened.reference, assigned: false };
      }),
    };
    const original = window.location.pathname + window.location.search + window.location.hash;
    const tree = (path) => {
      window.history.replaceState({}, "", path);
      return <LanguageProvider lang="en"><WorkspacePages view="coordinator" hat="coordinator" location={path} navigate={vi.fn()}>
        <CoordinatorView data={{ member }} api={api} verifyIntakeChapter={verifyIntakeChapter} />
      </WorkspacePages></LanguageProvider>;
    };
    try {
      const view = render(tree("/m/coordinator"));
      await screen.findByRole("button", { name: /Open issues in your queue/ });
      expect(screen.queryByText("Open an issue for a worker")).not.toBeInTheDocument();
      view.rerender(tree("/m/coordinator/cases/queue"));

      const summary = await screen.findByText("Open an issue for a worker");
      const disclosure = summary.closest("details");
      expect(disclosure).not.toHaveAttribute("open");
      // #14676: the cases page's Caseload by steward reads the staff list for
      // itself; opening a case for a member must add no staff-list read.
      await waitFor(() => expect(api.loadStaffCandidates).toHaveBeenCalledTimes(1));
      fireEvent.click(summary);
      const form = within(disclosure);
      expect(form.getByText("File it under the worker's name. It stays unassigned until a committee member is assigned.")).toBeVisible();
      expect(screen.queryByText("Issues waiting for a committee member")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: caseListOpenerName(opened) })).not.toBeInTheDocument();
      fireEvent.change(form.getByRole("searchbox", { name: "Worker" }), { target: { value: "Ru" } });
      fireEvent.click(form.getByRole("button", { name: "Find" }));
      fireEvent.click(await form.findByRole("button", { name: "Ruth Kimball" }));
      fireEvent.change(form.getByLabelText("Title"), { target: { value: opened.title } });
      fireEvent.change(form.getByLabelText("Issue type"), { target: { value: "Pay" } });
      fireEvent.click(form.getByRole("button", { name: "Open the issue" }));

      expect(api.searchCaseMembers).toHaveBeenCalledWith("Ru");
      expect(api.openCaseForMember).toHaveBeenCalledWith(expect.objectContaining({
        memberId: "member-ruth", assignSelf: false, title: opened.title,
      }));
      expect(await form.findByRole("heading", { name: "Issue GR-2026-00010 is saved" })).toBeVisible();
      expect(form.queryByRole("combobox")).not.toBeInTheDocument();
      expect(api.loadAssignmentCandidates).not.toHaveBeenCalled();
      expect(api.loadStaffCandidates).toHaveBeenCalledTimes(1);
      const picker = await form.findByLabelText("Add a document");
      // The picker waits for the live membership check, made before the case is read.
      expect(verifyIntakeChapter).toHaveBeenCalledExactlyOnceWith(member.chapterId);
      expect(verifyIntakeChapter.mock.invocationCallOrder[0]).toBeLessThan(api.readIntakeCase.mock.invocationCallOrder[0]);
      fireEvent.change(picker, {
        target: { files: [new File(["%PDF-1.7 sample"], "shift.pdf", { type: "application/pdf" })] },
      });
      await confirmEvidenceUpload();
      expect(await form.findByText("Attached.")).toBeVisible();
      expect(verifyIntakeChapter).toHaveBeenCalledTimes(2);
      expect(api.addCaseFile).toHaveBeenCalledExactlyOnceWith(opened.id, expect.any(File), expect.objectContaining({
        isScopeCurrent: expect.any(Function), assertUploadScopeCurrent: expect.any(Function),
      }));
      expect(api.openCaseForMember).toHaveBeenCalledOnce();
      expect(await screen.findByRole("button", { name: caseListOpenerName(opened) })).toBeVisible();
      view.rerender(tree("/m/coordinator"));
      expect(disclosure).not.toBeInTheDocument();
      view.rerender(tree("/m/coordinator/cases/queue"));
      const reopened = await screen.findByText("Open an issue for a worker");
      fireEvent.click(reopened);
      const newForm = within(reopened.closest("details"));
      expect(newForm.getByRole("button", { name: "Open the issue" })).toBeVisible();
      expect(newForm.queryByRole("button", { name: "Done / Open another issue" })).not.toBeInTheDocument();
      expect(newForm.queryByLabelText("Add a document")).not.toBeInTheDocument();
    } finally {
      window.history.replaceState({}, "", original);
    }
  });

  it.each(["a collapsed form", "another page", "another actor", "another organization", "another campaign", "another API", "another people scope", "a campaign switch in flight", "a campaign switch before render"])(
    "scopes an intake receipt after switching to %s", async (destination) => {
      const seed = structuredClone(fallbackData.coordinatorDesk);
      const pending = Promise.withResolvers();
      const api = {
        loadDesk: vi.fn().mockResolvedValue(seed),
        searchCaseMembers: vi.fn().mockResolvedValue([{ userId: "member-ruth", fullName: "Ruth Kimball" }]),
        openCaseForMember: vi.fn().mockReturnValue(pending.promise),
      };
      const secondApi = { ...api, loadDesk: vi.fn().mockResolvedValue(seed) };
      const onNotice = vi.fn();
      let switching = false;
      const isIntakeChapterCurrent = () => !switching;
      const baseMember = { ...fallbackData.member, id: "member-one", organizationId: "org-one", chapterId: "chapter-one" };
      const original = window.location.pathname + window.location.search + window.location.hash;
      const tree = (next = false) => {
        const movedPage = next && destination === "another page";
        const path = movedPage ? "/m/coordinator" : "/m/coordinator/cases/queue";
        const member = {
          ...baseMember,
          ...(next && destination === "another organization" ? { organizationId: "org-two" } : {}),
          ...(next && destination === "another campaign" ? { chapterId: "chapter-two" } : {}),
        };
        window.history.replaceState({}, "", path);
        return <LanguageProvider lang="en"><WorkspacePages view="coordinator" hat="coordinator" location={path} navigate={vi.fn()}>
          <CoordinatorView data={{ ...fallbackData, member }} api={next && destination === "another API" ? secondApi : api}
            accessActor={{ userId: next && destination === "another actor" ? "actor-two" : "actor-one" }}
            isIntakeChapterCurrent={isIntakeChapterCurrent}
            chapterTransition={next && destination === "a campaign switch in flight" ? "loading" : null}
            peopleScopeKey={next && destination === "another people scope" ? "scope-two" : "scope-one"} onNotice={onNotice} />
        </WorkspacePages></LanguageProvider>;
      };
      try {
        const view = render(tree());
        const summary = await screen.findByText("Open an issue for a worker");
        fireEvent.click(summary);
        const intake = within(summary.closest("details"));
        fireEvent.change(intake.getByRole("searchbox", { name: "Worker" }), { target: { value: "Ru" } });
        fireEvent.click(intake.getByRole("button", { name: "Find" }));
        fireEvent.click(await intake.findByRole("button", { name: "Ruth Kimball" }));
        fireEvent.change(intake.getByLabelText("Title"), { target: { value: "Shift change" } });
        fireEvent.change(intake.getByLabelText("Issue type"), { target: { value: "Scheduling" } });
        fireEvent.click(intake.getByRole("button", { name: "Open the issue" }));
        expect(api.openCaseForMember).toHaveBeenCalledOnce();
        if (destination === "a collapsed form" || destination === "a campaign switch before render") {
          fireEvent.click(summary);
          switching = destination === "a campaign switch before render";
        } else {
          view.rerender(tree(true));
          if (destination === "another page" || destination === "a campaign switch in flight") expect(summary).not.toBeInTheDocument();
          else expect(await screen.findByText("Open an issue for a worker")).toBeVisible();
        }
        const readsBeforeReceipt = api.loadDesk.mock.calls.length + secondApi.loadDesk.mock.calls.length;
        await act(async () => pending.resolve({ reference: "GR-2026-00010", assigned: false }));
        if (destination === "another page" || destination === "a collapsed form") {
          expect(onNotice).toHaveBeenCalledExactlyOnceWith("Issue GR-2026-00010 opened for the worker without a committee member.");
          expect(api.loadDesk).toHaveBeenCalledTimes(readsBeforeReceipt + 1);
        } else {
          expect(onNotice).not.toHaveBeenCalled();
          expect(api.loadDesk.mock.calls.length + secondApi.loadDesk.mock.calls.length).toBe(readsBeforeReceipt);
          expect(screen.queryByText(/GR-2026-00010/)).not.toBeInTheDocument();
        }
      } finally {
        window.history.replaceState({}, "", original);
      }
    },
  );

  it("retains an unconfirmed intake draft across a failed case list refresh and clears it on a campaign change", async () => {
    const seed = structuredClone(fallbackData.coordinatorDesk);
    const api = {
      loadDesk: vi.fn().mockResolvedValueOnce(seed).mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(seed),
      searchCaseMembers: vi.fn().mockResolvedValue([{ userId: "member-ruth", fullName: "Ruth Kimball" }]),
      openCaseForMember: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    };
    const path = "/m/coordinator/cases/queue";
    const tree = (chapterId) => <LanguageProvider lang="en">
      <WorkspacePages view="coordinator" hat="coordinator" location={path} navigate={vi.fn()}>
        <CoordinatorView data={{ ...fallbackData, member: { ...fallbackData.member, chapterId } }} api={api} />
      </WorkspacePages>
    </LanguageProvider>;
    const original = window.location.pathname + window.location.search + window.location.hash;
    window.history.replaceState({}, "", path);
    try {
      const view = render(tree("chapter-a"));
      const summary = await screen.findByText("Open an issue for a worker");
      const disclosure = summary.closest("details");
      fireEvent.click(summary);
      const intake = within(disclosure);
      fireEvent.change(intake.getByRole("searchbox", { name: "Worker" }), { target: { value: "Ru" } });
      fireEvent.click(intake.getByRole("button", { name: "Find" }));
      fireEvent.click(await intake.findByRole("button", { name: "Ruth Kimball" }));
      fireEvent.change(intake.getByLabelText("Title"), { target: { value: "Shift change" } });
      fireEvent.change(intake.getByLabelText("Issue type"), { target: { value: "Scheduling" } });
      fireEvent.click(intake.getByRole("button", { name: "Open the issue" }));
      fireEvent.click(await intake.findByRole("button", { name: "Refresh issue list" }));

      // The queue read before stays, so the line says what is old (#15812).
      expect(await screen.findByText("Latest worker data could not be reloaded.")).toBeVisible();
      expect(disclosure).toHaveAttribute("open");
      expect(intake.getByText("Opening for Ruth Kimball")).toBeVisible();
      expect(intake.getByLabelText("Title")).toHaveValue("Shift change");
      const open = intake.getByRole("button", { name: "Open the issue" });
      expect(open).toBeDisabled();
      fireEvent.submit(open.form);
      expect(api.openCaseForMember).toHaveBeenCalledOnce();

      view.rerender(tree("chapter-b"));
      expect(disclosure).not.toBeInTheDocument();
      const next = await screen.findByText("Open an issue for a worker");
      fireEvent.click(next);
      const nextIntake = within(next.closest("details"));
      expect(nextIntake.getByLabelText("Title")).toHaveValue("");
      expect(nextIntake.queryByRole("button", { name: "Refresh issue list" })).not.toBeInTheDocument();
    } finally {
      window.history.replaceState({}, "", original);
    }
  });

  it.each([
    ["en", "Sam Okafor — 2 open, 1 overdue", "Devin Park — 0 open", "Devin Park — 1 open", "Counts cover issues you can see in this queue.", "Only issues loaded so far are counted."],
    ["es", "Sam Okafor — 2 abiertos, 1 con plazo vencido", "Devin Park — 0 abiertos", "Devin Park — 1 abierto", "El recuento solo incluye los asuntos que puedes ver en esta cola.", "Solo se cuentan los asuntos cargados hasta ahora."],
  ])("qualifies steward caseloads before and after the last page in %s", async (lang, sam, zero, one, visibleNote, partialNote) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T06:30:00Z")); // Nov 24 in Denver; Nov 25 in Chicago
    try {
      const seed = structuredClone(fallbackData.coordinatorDesk);
      const [source, other, resolved, nextPage] = seed.cases;
      const cursor = { id: resolved.id, deadline: "2026-11-24" };
      seed.cases = [
        { ...source, stewardUserId: "s1", status: "active", deadline: "2026-11-24", deadlineTimeZone: "America/Denver", nextDeadline: null },
        { ...other, stewardUserId: "s1", status: "active", deadline: null, nextDeadline: { dueOn: "2026-11-24", timeZone: "America/Chicago" } },
        { ...resolved, stewardUserId: "s1", status: "resolved", deadline: "2026-11-24", deadlineTimeZone: "America/Chicago" },
      ];
      seed.nextCursor = cursor;
      const api = {
        loadDesk: vi.fn().mockResolvedValue(seed),
        loadCases: vi.fn().mockResolvedValue({ cases: [...seed.cases.slice(0, 1), { ...nextPage, stewardUserId: "s2", status: "active", deadline: null, nextDeadline: null }], nextCursor: null }),
        loadAssignmentCandidates: vi.fn().mockResolvedValue([
          { userId: "s1", fullName: "Sam Okafor", roles: ["steward"] },
          { userId: "s2", fullName: "Devin Park", roles: ["steward"] },
        ]),
        assignCase: vi.fn(),
      };
      renderCoordinator(lang, { api });
      fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
      const picker = await screen.findByRole("combobox", { name: catalogue[lang]["coordinator.assignmentSteward"] });
      expect(within(picker).getByRole("option", { name: sam })).toHaveValue("s1");
      expect(within(picker).getByRole("option", { name: zero })).toHaveValue("s2");
      expect(picker).toHaveAccessibleDescription(`${visibleNote} ${partialNote}`);
      expect(screen.getByText(`${visibleNote} ${partialNote}`)).toBeVisible();

      fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["coordinator.sliceLoadMore"] }));
      expect(await within(picker).findByRole("option", { name: one })).toHaveValue("s2");
      expect(within(picker).getByRole("option", { name: sam })).toHaveValue("s1");
      expect(picker).toHaveAccessibleDescription(visibleNote);
      expect(screen.getByText(visibleNote)).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shares a failed roster request during effect replays and reads again on retry", async () => {
    const loadCandidates = vi.fn()
      .mockRejectedValueOnce(new Error("Temporary read failure"))
      .mockResolvedValue([{ userId: "s1", fullName: "Sam Okafor", roles: ["steward"] }]);
    const api = {
      loadDesk: vi.fn().mockResolvedValue(structuredClone(fallbackData.coordinatorDesk)),
      loadCaseworkCase: vi.fn().mockResolvedValue(caseWritePayload),
      loadAssignmentCandidates: loadCandidates,
      loadAccessCandidates: loadCandidates,
      assignCase: vi.fn(),
    };
    renderCoordinator("en", { api, wrapper: StrictMode });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    await waitFor(() => expect(loadCandidates).toHaveBeenCalled());
    expect(loadCandidates).toHaveBeenCalledTimes(1);
    const error = await screen.findByText(catalogue.en["coordinator.assignmentLoadError"]);
    fireEvent.click(within(error.parentElement).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("option", { name: /^Sam Okafor — / })).toHaveValue("s1");
    expect(loadCandidates).toHaveBeenCalledTimes(2);
  });

  it("assigns and clears eligible steward/coordinator roles with confirmation and refresh", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].stewardUserId = "s1";
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([
        { userId: "s1", fullName: "Sam Okafor", roles: ["steward"] },
        { userId: "c1", fullName: "Jordan Patel", roles: ["coordinator"] },
      ]),
      assignCase: vi.fn().mockResolvedValue(undefined),
    };
    const { container } = renderCoordinator("en", { api });
    await screen.findByRole("button", { name: renataCaseName });
    const queueRow = [...container.querySelectorAll(".gq-row__btn")].find((row) => row.textContent.includes("Renata Cole"));
    expect(queueRow).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(queueRow);
    expect(queueRow).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(api.loadAssignmentCandidates).toHaveBeenCalledWith("coord-case-1"));
    expect(await screen.findByRole("heading", { name: "Issue assignment" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Assigned committee member"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Assigned campaign lead"), { target: { value: "c1" } });
    fireEvent.click(screen.getByLabelText(/I confirm/));
    fireEvent.click(screen.getByRole("button", { name: "Save assignment" }));
    await waitFor(() => expect(api.assignCase).toHaveBeenCalledWith("coord-case-1", { stewardId: null, coordinatorId: "c1", expectedStewardId: "s1", expectedCoordinatorId: null }));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
  });

  it("shows a load error with a retry that recovers the assignment candidates", async () => {
    const api = {
      loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.coordinatorDesk))),
      loadCases: vi.fn(),
      loadChapterAppointments: vi.fn().mockResolvedValue({ rows: [], nextCursor: null, total: 0 }),
      loadAssignmentCandidates: vi.fn()
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValueOnce([{ userId: "s1", fullName: "Sam Okafor", roles: ["steward"] }]),
      assignCase: vi.fn(),
    };
    renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    await waitFor(() => expect(screen.getAllByRole("alert").map((node) => node.textContent).join("\n")).toContain("Eligible assignees couldn't be loaded."));
    expect(screen.queryByRole("heading", { name: "Issue assignment" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Issue assignment" })).toBeInTheDocument();
    expect(screen.getByLabelText("Assigned committee member")).toBeInTheDocument();
    expect(api.loadAssignmentCandidates).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["lost answer after commit", "en", 0, "", "Failed to fetch", "We couldn't confirm the assignment. Save again to try once more: we check who is assigned first."],
    ["a thrown transport error", "es", null, "", "Network request failed", "No pudimos confirmar la asignación. Guarda de nuevo para volver a intentarlo: antes comprobamos quién está asignado."],
    ["rate limit", "es", 429, "", "Too many requests", "No pudimos confirmar la asignación. Guarda de nuevo para volver a intentarlo: antes comprobamos quién está asignado."],
    ["gateway error with a refusal-like code", "en", 502, "42501", "Bad gateway", "We couldn't confirm the assignment. Save again to try once more: we check who is assigned first."],
    ["role or two-step refusal", "en", 403, "42501", "coordinator role and MFA required", "You need issue assignment access and two-step verification. The assignment wasn't saved."],
    ["case outside the scope", "es", 403, "42501", "member outside your scope", "Este asunto está fuera de los que puedes asignar. No se guardó la asignación."],
    ["case missing", "en", 400, "P0002", "case not found", "This issue is no longer available. The assignment wasn't saved."],
    ["steward outside the scope", "es", 400, "23514", "steward is outside case scope or lacks role", "Una de las personas elegidas está fuera del alcance de este asunto o no tiene el rol seleccionado. No se guardó la asignación."],
    ["coordinator outside the scope", "en", 400, "23514", "coordinator is outside case scope or lacks role", "A selected person is outside this issue's scope or does not hold the selected role. The assignment wasn't saved."],
  ])("explains an assignment save's %s and keeps the form usable", async (scenario, lang, status, code, message, expected) => {
    let savedSteward = null;
    const rpc = vi.fn(async (_name, args) => {
      if (status === null) throw new TypeError(message);
      if (status === 0) savedSteward = args.p_steward;
      return { data: null, error: { code, message }, status };
    });
    const api = {
      loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.coordinatorDesk))),
      loadCases: vi.fn(),
      loadChapterAppointments: vi.fn().mockResolvedValue({ rows: [], nextCursor: null, total: 0 }),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([
        { userId: "s1", fullName: "Sam Okafor", roles: ["steward"] },
        { userId: "c1", fullName: "Cam Reyes", roles: ["coordinator"] },
      ]),
      assignCase: (caseId, assignment) => assignMemberCase({ rpc }, caseId, assignment),
    };
    const labels = catalogue[lang];
    renderCoordinator(lang, { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    expect(await screen.findByRole("heading", { name: labels["coordinator.assignmentTitle"] })).toBeInTheDocument();
    const steward = screen.getByLabelText(labels["coordinator.assignmentSteward"]);
    const coordinator = screen.getByLabelText(labels["coordinator.assignmentCoordinator"]);
    fireEvent.change(steward, { target: { value: "s1" } });
    fireEvent.change(coordinator, { target: { value: "c1" } });
    fireEvent.click(screen.getByLabelText(labels["coordinator.assignmentConfirm"]));
    const save = screen.getByRole("button", { name: labels["coordinator.assignmentSave"] });
    fireEvent.click(save);
    expect(await screen.findByRole("alert"), scenario).toHaveTextContent(expected);
    expect(steward).toHaveValue("s1");
    expect(coordinator).toHaveValue("c1");
    expect(save).not.toBeDisabled();
    expect(api.loadDesk).toHaveBeenCalledTimes(1);
    expect(savedSteward).toBe(status === 0 ? "s1" : null);
  });

  it("renders live KPIs and the active case queue from the desk load", async () => {
    const seed = legacyDesk();
    const { container } = renderCoordinator("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed), loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }) } });
    expect(await screen.findByText("Open issues in your queue")).toBeInTheDocument();
    expect(screen.getByText("Resolution rate")).toBeInTheDocument();
    // 5 seeded cases, 4 active — the resolved one never renders in the queue.
    expect(screen.getByText("Renata Cole")).toBeInTheDocument();
    expect(screen.getByText("ISS-2418")).toBeInTheDocument();
    expect(screen.queryByText("Sam Okafor")).not.toBeInTheDocument();
    // The overdue case is flagged.
    expect(within(screen.getByRole("region", { name: "Upcoming deadlines" })).getAllByText("Overdue").length).toBeGreaterThan(0);
    // Union Ground has no contract articles, no grievance steps and no
    // arbitration: a desk that still carries
    // byArticle, byStep and inArbitration draws no "by article cited" panel, no
    // escalation funnel, no arbitration KPI and no arbitration header line.
    expect(container.querySelector("#coordinator-articles")).toBeNull();
    expect(container.querySelector("#coordinator-funnel")).toBeNull();
    expect(screen.queryByText("Supervisor interrogation")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /arbitration/i })).not.toBeInTheDocument();
    expect(container.querySelector(".phead").textContent).not.toMatch(/arbitration/i);
    // Wave 2e anatomy: the prototype's Case queue table card, one row per
    // active case, the KPI rail, and the right-hand due-soon card.
    expect(container.querySelector(".gq-cases")).not.toBeNull();
    expect(container.querySelectorAll(".gq-row__btn")).toHaveLength(4);
    // Two queue counts and two period figures; three open a breakdown.
    expect(container.querySelectorAll(".ug-desk-tile")).toHaveLength(4);
    expect(container.querySelectorAll(".ug-desk-tile--select")).toHaveLength(3);
    expect(screen.getByRole("region", { name: "Today's docket" })).toBeInTheDocument();
    expect(container.querySelectorAll(".gq-docket__case")).toHaveLength(3);
    expect(container.querySelector(".gq-card--due")).not.toBeNull();
    // The strip declares its toolbar so the phone wrap is class-scoped — the
    // :has() it replaces never matches on the Safari 14 build floor.
    expect(container.querySelector(".phead.phead--toolbar")).not.toBeNull();
  });

  it.each([
    ["en", "Today's docket", "Deadline overdue", "Follow-up due"],
    ["es", "Agenda de hoy", "Plazo vencido", "Requiere seguimiento"],
  ])("ranks the daily docket and reuses its urgency for the case list (%s)", async (lang, docketLabel, overdue, followUp) => {
    let updateReads = 0;
    const order = [0, 7, 2, 10, 4, 8, 1, 11, 3, 9, 5, 6];
    const now = Date.now();
    const cases = order.map((index) => {
      const updates = [{ id: `update-${index}`, body: "Fixture update", createdAtValue: new Date(now - (20 + index) * 86_400_000).toISOString() }];
      return {
        id: `fixture-${index}`, memberName: `Worker ${index}`, reference: `GR-U${index}`,
        title: `Fixture issue ${index}`, status: "active", step: "Step 1",
        deadline: index === 0 ? "2000-01-01" : "",
        get updates() {
          updateReads += 1;
          return updates;
        },
      };
    });
    const api = { loadDesk: vi.fn().mockResolvedValue({ ...fallbackData.coordinatorDesk, cases }) };
    renderCoordinator(lang, { api });
    const docket = await screen.findByRole("region", { name: docketLabel });
    const priorities = within(docket).getAllByRole("button");
    expect(priorities.map((button) => button.querySelector("strong").textContent))
      .toEqual(["Fixture issue 0", "Fixture issue 11", "Fixture issue 10"]);
    expect(priorities[0]).toHaveTextContent(overdue);
    expect(priorities[1]).toHaveTextContent(followUp);
    const table = within(screen.getByRole("table"));
    expect(table.getByRole("button", { name: /GR-U0\b/ })).toHaveTextContent(overdue);
    expect(table.getByRole("button", { name: /GR-U11\b/ })).toHaveTextContent(followUp);
    // Ranking, outreach and timeline each read the updates once. The desk's
    // first-page setup can project the cases twice as the cursor settles.
    expect(updateReads).toBeLessThanOrEqual(cases.length * 6);
  });

  it("uses the displayed next deadline's stored zone for queue and docket priority", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-26T12:30:00Z"));
    try {
      // It is already Nov 27 in Auckland and still Nov 26 in Honolulu.
      // Both selected steps print Nov 26; both case dates are a week away.
      const cases = [
        { reference: "GR-HNL", timeZone: "Pacific/Honolulu", overdue: false },
        { reference: "GR-AKL", timeZone: "Pacific/Auckland", overdue: true },
      ].map(({ reference, timeZone, overdue }) => ({
        id: reference, memberName: `Worker ${reference}`, reference, title: `Issue ${reference}`,
        status: "active", step: "Step 1", deadline: "2026-12-03", overdue,
        nextDeadline: { kind: "step", dueOn: "2026-11-26", timeZone },
      }));
      cases.push({
        id: "timestamp", reference: "GR-TIMESTAMP", title: "Issue with a timed deadline",
        status: "active", step: "Step 1", deadline: "2026-11-27T02:00:00Z", deadlineTimeZone: "Pacific/Honolulu",
      });
      const api = { loadDesk: vi.fn().mockResolvedValue({ ...fallbackData.coordinatorDesk, cases }) };
      renderCoordinator("en", { api });

      const queue = within(await screen.findByRole("table"));
      const auckland = await queue.findByRole("button", { name: /GR-AKL/ });
      const honolulu = queue.getByRole("button", { name: /GR-HNL/ });
      expect(within(auckland.closest("tr")).getByRole("cell", { name: /^Nov 26, 2026\s*Overdue$/ })).toBeVisible();
      expect(within(honolulu.closest("tr")).getByRole("cell", { name: "Nov 26, 2026" })).toBeVisible();
      expect(auckland).toHaveTextContent("Deadline overdue");
      expect(honolulu).toHaveTextContent("Due today");
      expect.soft(queue.getByRole("button", { name: /GR-TIMESTAMP/ })).toHaveTextContent("Due today");

      const docket = within(screen.getByRole("region", { name: "Today's docket" }));
      const entries = docket.getAllByRole("button");
      expect(entries[0]).toHaveTextContent(/Deadline overdue.*GR-AKL.*Nov 26/);
      expect(entries[1]).toHaveTextContent(/Due today.*GR-HNL.*Nov 26/);
      expect(docket.getByRole("button", { name: /GR-TIMESTAMP/ })).toHaveTextContent("Due today");
    } finally {
      vi.useRealTimers();
    }
  });

  it("ranks the backed daily docket and opens its chosen case in the queue", async () => {
    const { container } = renderCoordinator();
    const docket = await screen.findByRole("region", { name: "Today's docket" });
    const priorities = within(docket).getAllByRole("button");
    expect(priorities).toHaveLength(3);
    expect(priorities[0]).toHaveTextContent("Devon Reyes");
    // WCAG 2.5.3 Label in Name: the card's visible text is its name,
    // so voice control can say what it sees.
    expect(priorities[0]).not.toHaveAttribute("aria-label");
    expect(priorities[0]).toHaveAccessibleName(expect.stringContaining("Devon Reyes"));
    expect(priorities[0]).toHaveAccessibleName(expect.stringContaining("ISS-2447"));
    const scroll = vi.fn();
    const previous = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      fireEvent.click(priorities[0]);
      const detail = screen.getByText("Issue facts").closest(".gq-detail");
      await waitFor(() => expect(detail).toHaveFocus());
      expect(scroll.mock.contexts).toContain(detail);
    } finally {
      if (previous) Element.prototype.scrollIntoView = previous;
      else delete Element.prototype.scrollIntoView;
    }
    const queueRow = [...container.querySelectorAll(".gq-row__btn")].find((row) => row.textContent.includes("Devon Reyes"));
    expect(queueRow).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Issue facts")).toBeInTheDocument();
  });

  it("names the header avatar by its visible initials first (#7550, WCAG 2.5.3 Label in Name)", async () => {
    const onProfile = vi.fn();
    renderCoordinator("en", { onProfile });
    const avatar = await screen.findByRole("button", { name: "JP Profile" });
    expect(avatar).toHaveTextContent(/^JP$/);
    fireEvent.click(avatar);
    expect(onProfile).toHaveBeenCalledTimes(1);
  });

  // REQ-UG-CASEWORK-CONSOLE-54: the dashboards tab is a server capability, not
  // a rendering of the loaded queue, so a desk that cannot read the aggregates
  // must not advertise it — and must still answer a pasted URL honestly.
  it("offers the dashboards tab only to a desk that can read the aggregates", async () => {
    renderCoordinator();
    const viewNav = await screen.findByRole("navigation", { name: "Issue work views" });
    expect(within(viewNav).getAllByRole("button")).toHaveLength(3);
    expect(within(viewNav).queryByText("Dashboards")).toBeNull();
    // No procedure board tab: Union Ground issues have no grievance steps.
    expect(within(viewNav).queryByRole("button", { name: /^Board/ })).toBeNull();
  });

  it("mounts the lazy dashboards tab when the desk carries the aggregate read", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    // #13913: a count under the small-group floor (25) is not shown on the strip.
    seed.kpis.openCases = 40;
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      loadCaseDashboards: vi.fn().mockResolvedValue({ dueSoon: [], overdue: [], byAssignee: [] }),
    };
    renderCoordinator("en", { api });
    const viewNav = await screen.findByRole("navigation", { name: "Issue work views" });
    const tabs = within(viewNav).getAllByRole("button");
    expect(tabs).toHaveLength(4);
    expect(tabs.map((tab) => tab.textContent).some((text) => /Board/.test(text))).toBe(false);
    expect(tabs[3]).toHaveTextContent("Dashboards");
    // The count on the strip is the desk's own open-case KPI, not the length
    // of whatever page of cases happens to be loaded.
    expect(tabs[3]).toHaveTextContent(String(seed.kpis.openCases));
    fireEvent.click(tabs[3]);
    expect(await screen.findByRole("heading", { name: "Issue dashboards" })).toBeInTheDocument();
    expect(api.loadCaseDashboards).toHaveBeenCalledTimes(1);
  });

  it("renders the Casefile Control theme contract and indexed workflow", async () => {
    const { container } = renderCoordinator();
    const pageTitle = await screen.findByRole("heading", { level: 1 });
    expect(container.querySelector('[data-casework-theme="casefile-control"]')).not.toBeNull();
    // UB-UG-STAFF-DESK-TITLE-TREATMENT-PER-HAT-20261106 (option B):
    // the casework band keeps the shared serif page title with no eyebrow, as
    // on the steward desk; the section headers keep the system eyebrow.
    expect(pageTitle).toHaveClass("phead__title");
    expect(pageTitle.closest(".phead").querySelector(".phead__eyebrow")).toBeNull();
    const viewNav = await screen.findByRole("navigation", { name: "Issue work views" });
    expect(viewNav.querySelectorAll(".gq-view__index")).toHaveLength(3);

    fireEvent.click(within(viewNav).getAllByRole("button")[1]);
    const heading = await screen.findByRole("heading", { name: "Practical timeline" });
    expect(screen.queryByRole("heading", { name: "Issue board" })).not.toBeInTheDocument();
    const systemHeader = heading.closest(".casework-section-head");
    expect(systemHeader).not.toBeNull();
    expect(systemHeader.querySelector(".casework-section-head__key")).toHaveTextContent("02");
    expect(systemHeader).toHaveTextContent("Issue coordination");
  });

  it("keeps the band's ink but not its own title type, so the title is the shared 28 px serif", () => {
    const css = readFileSync(resolve(process.cwd(), "src/coordinator-theme.css"), "utf8");
    const titleRules = [...css.matchAll(/\.gq-screen \.phead__title\s*\{([^}]*)\}/g)].map((match) => match[1]);
    expect(titleRules.length).toBeGreaterThan(0);
    for (const body of titleRules) expect(body).not.toMatch(/font-(family|size)|letter-spacing|line-height/);
    const subRules = [...css.matchAll(/\.gq-screen \.phead__sub\s*\{([^}]*)\}/g)].map((match) => match[1]);
    for (const body of subRules) expect(body).not.toMatch(/font-family/);
  });

  // Record #13252: a rate the server floored reads Hidden with its reason, never a fabricated 0%.
  it("shows Hidden, not a fabricated 0%, when the resolution rate is under the floor", async () => {
    const payload = demoDeskTrends("coordinator", "month");
    payload.figures.resolutionRate = { ...payload.figures.resolutionRate, history: payload.figures.resolutionRate.history.map(() => null), reasons: payload.figures.resolutionRate.history.map(() => "small_group") };
    renderCoordinator("en", { api: { loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.coordinatorDesk))), loadTrends: vi.fn(async () => payload) } });
    const rate = await screen.findByRole("button", { name: /^Resolution rate/ });
    await waitFor(() => expect(rate).toHaveTextContent("Hidden"));
    expect(rate).not.toHaveTextContent(/\d+%/);
  });

  // Grade of December 24, 2026: one open case showed two next deadlines and
  // two names for its step.

  // Decided December 24, 2026: a note no longer waits below the case tools and
  // their whole history.
  it("puts the actions of an open case before its case tools", async () => {
    const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const item = desk.cases[0];
    const tools = {
      scope: { id: item.id, title: item.title, step: "Step 1", status: "active", is_restricted: false, time_zone: "America/New_York" },
      strength: [], checklists: [], transitions: [], alerts: [], management: [], retaliation: [], links: [], reminders: [], accessGrants: [], deadlines: [],
    };
    const { container } = renderCoordinator("en", { api: {
      loadDesk: vi.fn().mockResolvedValue({ ...desk, cases: [item] }),
      loadCases: vi.fn().mockResolvedValue({ cases: [item], nextCursor: null }),
      updateCase: vi.fn(), addCaseNote: vi.fn(), loadCaseworkCase: vi.fn().mockResolvedValue(tools),
    } });
    fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(item) }));
    await waitFor(() => expect(container.querySelector(".cwk-workspace__summary")).toBeInTheDocument());
    const order = [container.querySelector(".gq-fact"), container.querySelector(".gq-write"), container.querySelector(".cwk-workspace__summary")];
    for (let at = 1; at < order.length; at += 1) {
      expect(order[at - 1].compareDocumentPosition(order[at]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it.each([["en", "Contract articles"], ["es", "Artículos del contrato"]])("says nothing about contract articles when an issue stores none (%s)", async (lang, label) => {
    const desk = legacyDesk();
    desk.cases[0].articles = "  ";
    const { container } = renderCoordinator(lang, { api: { loadDesk: vi.fn().mockResolvedValue(desk) } });
    fireEvent.click((await screen.findAllByRole("button", { name: /ISS-2418/ })).find((button) => button.getAttribute("aria-expanded") === "false"));
    await waitFor(() => expect(container.querySelector(".gq-fact")).not.toBeNull());
    expect(container.querySelector(".gq-detail")).not.toHaveTextContent(label);
  });

  it("expands a case into facts and its real update timeline", async () => {
    const { container } = renderCoordinator("en", { api: { loadDesk: vi.fn().mockResolvedValue(legacyDesk()) } });
    const row = await screen.findByRole("button", { name: renataCaseName });
    expect(row).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(container.querySelector(".gq-detail")).not.toBeNull();
    expect(screen.getByText("Issue facts")).toBeInTheDocument();
    // The facts are member, reference, deadline and status. Text about contract
    // articles that an issue already stores is shown as it is, to read only. A
    // step is never a fact.
    const facts = [...container.querySelectorAll(".gq-detail .gq-fact")].map((fact) => [fact.querySelector("span").textContent, fact.querySelector("strong").textContent]);
    expect(facts).toEqual([["Worker", "Renata Cole"], ["Reference", "ISS-2418"], ["Next deadline", "Jul 24, 2026"], ["Status", "Active"], ["Contract articles", "Supervisor interrogation"]]);
    expect(container.querySelector('[name="articles"]')).toBeNull();
    expect(within(container.querySelector(".gq-detail")).queryByText("Organizer follow-up")).not.toBeInTheDocument();
    expect(screen.getByText(/Worker wrote down the questions/)).toBeInTheDocument();
    // Collapsing puts the detail panel away again.
    fireEvent.click(row);
    expect(container.querySelector(".gq-detail")).toBeNull();
  });

  // Ledger 1215 (#12737 review): the coordinator restores a case's archived
  // file through restoreCaseFile with the exact row, and the file leaves the list.
  it("restores an archived case file from the coordinator's case detail", async () => {
    const archived = { id: "archived-1", caseId: "case-1", filename: "witness-note.pdf", sizeBytes: 2048, archivedAt: "2026-12-06T12:00:00Z" };
    const api = {
      loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.coordinatorDesk))),
      openCaseFile: vi.fn(),
      listArchivedCaseFiles: vi.fn(async () => ({ files: [archived], nextCursor: null })),
      restoreCaseFile: vi.fn(async (file) => ({ ...file, archivedAt: null })),
    };
    renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    fireEvent.click(await screen.findByRole("button", { name: catalogue.en["archivedFiles.show"] }));
    expect(await screen.findByText("witness-note.pdf")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: catalogue.en["archivedFiles.restoreNamed"].replace("{name}", "witness-note.pdf") }));
    await waitFor(() => expect(api.restoreCaseFile).toHaveBeenCalledWith(archived));
    expect(await screen.findByText(catalogue.en["archivedFiles.restored"].replace("{name}", "witness-note.pdf"))).toBeInTheDocument();
    expect(screen.queryByText("witness-note.pdf")).toBeNull();
    expect(api.listArchivedCaseFiles).toHaveBeenCalledWith(expect.any(String), null);
  });

  // Ledger 1228: a removal from the coordinator's case detail re-reads the
  // open Archived files list, so the file just archived shows there.
  it("re-reads an open Archived files list after a coordinator removes a case file", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const file = { id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 };
    seed.cases[0].files = [file];
    let archivedNow = [];
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      openCaseFile: vi.fn(),
      removeCaseFile: vi.fn(async () => { archivedNow = [{ ...file, caseId: seed.cases[0].id, archivedAt: "2026-12-07T12:00:00Z" }]; return {}; }),
      listArchivedCaseFiles: vi.fn(async () => ({ files: archivedNow, nextCursor: null })),
      restoreCaseFile: vi.fn(),
    };
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(seed.cases[0]) }));
    const detail = container.querySelector(".gq-detail");
    fireEvent.click(await within(detail).findByRole("button", { name: catalogue.en["archivedFiles.show"] }));
    await waitFor(() => expect(api.listArchivedCaseFiles).toHaveBeenCalledTimes(1));
    fireEvent.click(within(detail).getByRole("button", { name: /^Remove(?:: |$)/ }));
    await waitFor(() => expect(api.removeCaseFile).toHaveBeenCalledWith(file));
    await waitFor(() => expect(api.listArchivedCaseFiles).toHaveBeenCalledTimes(2));
    expect(await within(detail).findByRole("button", { name: catalogue.en["archivedFiles.restoreNamed"].replace("{name}", "grievance.pdf") })).toBeInTheDocument();
  });

  it("records a scoped case view before revealing coordinator details", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].subjectUserId = "member-renata";
    const actor = { userId: "coordinator-jordan", selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" };
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      recordAccess: vi.fn().mockResolvedValue({ ok: true }),
    };
    const { container } = renderCoordinator("en", { api, accessActor: actor });
    const row = await screen.findByRole("button", { name: renataCaseName });
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(api.recordAccess).toHaveBeenCalledWith(actor, {
      subjectUserId: "member-renata",
      action: "viewed_case",
      entityType: "case",
      entityId: seed.cases[0].id,
    }));
    await waitFor(() => expect(container.querySelector(".gq-detail")).not.toBeNull());
  });

  it("keeps coordinator details closed when access recording fails", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].subjectUserId = "member-renata";
    const onNotice = vi.fn();
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      recordAccess: vi.fn().mockResolvedValue({ ok: false }),
    };
    const { container } = renderCoordinator("en", {
      api,
      accessActor: { userId: "coordinator-jordan", selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" },
      onNotice,
    });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.stringMatching(/access could not be logged/i)));
    expect(container.querySelector(".gq-detail")).toBeNull();
  });

  it("opens the coordinator's own case without an access write or a retry notice", async () => {
    // BUG-UG-COORDINATOR-OWN-CASE-CANNOT-OPEN-ON-DESK-20260920: the access
    // history refuses self-subject events permanently, so the desk must not
    // ask for it and then offer a retry that can never land.
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].subjectUserId = "coordinator-jordan";
    const onNotice = vi.fn();
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      recordAccess: vi.fn().mockResolvedValue({ ok: false }),
    };
    const { container } = renderCoordinator("en", {
      api,
      accessActor: { userId: "coordinator-jordan", selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" },
      onNotice,
    });
    const row = await screen.findByRole("button", { name: renataCaseName });
    fireEvent.click(row);
    await waitFor(() => expect(container.querySelector(".gq-detail")).not.toBeNull());
    fireEvent.click(row);
    expect(container.querySelector(".gq-detail")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Timeline/ }));
    const timeline = await screen.findByRole("region", { name: "Practical timeline" });
    fireEvent.click(within(timeline).getAllByRole("button", { name: /ISS-2418/ })[0]);
    expect(await screen.findByText("Issue facts")).toBeInTheDocument();
    expect(api.recordAccess).not.toHaveBeenCalled();
    expect(onNotice).not.toHaveBeenCalledWith(expect.stringMatching(/access could not be logged/i));
  });

  it("records access before opening a case from the timeline view", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].subjectUserId = "member-renata";
    const actor = { userId: "coordinator-jordan", selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" };
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      recordAccess: vi.fn().mockResolvedValue({ ok: true }),
    };
    renderCoordinator("en", { api, accessActor: actor });
    await screen.findByText("Renata Cole");
    fireEvent.click(screen.getByRole("button", { name: /^Timeline/ }));
    const timeline = await screen.findByRole("region", { name: "Practical timeline" });
    fireEvent.click(within(timeline).getAllByRole("button", { name: /ISS-2418/ })[0]);
    await waitFor(() => expect(api.recordAccess).toHaveBeenCalledWith(actor, expect.objectContaining({
      subjectUserId: "member-renata",
      action: "viewed_case",
      entityId: seed.cases[0].id,
    })));
    expect(await screen.findByText("Issue facts")).toBeInTheDocument();
  });

  it("renders a case's contact log and recorded outcome from real data", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const item = seed.cases.find((entry) => entry.status === "active");
    item.contacts = [
      { id: "contact-1", type: "phone", direction: "outbound", summary: "Called HR representative", contactedAt: "2026-08-05T14:00:00Z" },
      { id: "contact-2", type: "email", direction: "inbound", summary: "Employer replied with proposal", contactedAt: "2026-08-06T09:30:00Z" },
    ];
    item.outcome = { kind: "settled", summary: "Grievance settled with back pay", recordedAt: "2026-08-07T12:00:00Z" };
    renderCoordinator("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(item) }));

    expect(screen.getByText("Contact log")).toBeInTheDocument();
    expect(screen.getByText("Called HR representative")).toBeInTheDocument();
    expect(screen.getByText(/Phone · Outbound · 2026-08-05T14:00:00Z/)).toBeInTheDocument();
    expect(screen.getByText("Employer replied with proposal")).toBeInTheDocument();
    expect(screen.getByText(/Email · Inbound · 2026-08-06T09:30:00Z/)).toBeInTheDocument();

    expect(screen.getByText("Recorded outcome")).toBeInTheDocument();
    expect(screen.getByText("Grievance settled with back pay")).toBeInTheDocument();
    expect(screen.getByText("Settled · 2026-08-07T12:00:00Z")).toBeInTheDocument();
  });

  it("labels an unknown outcome kind with a generic translation, never the raw key", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const item = seed.cases.find((entry) => entry.status === "active");
    item.title = "A".repeat(96);
    item.outcome = { kind: "dismissed", summary: "Closed without a recorded outcome", recordedAt: "2026-08-07T12:00:00Z" };
    const { container } = renderCoordinator("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(item) }));
    expect(screen.getByText("Other · 2026-08-07T12:00:00Z")).toBeInTheDocument();
    expect(screen.queryByText(/coordinator\.outcomeDismissed/)).not.toBeInTheDocument();
    const row = [...container.querySelectorAll(".gq-row")].find((entry) => entry.textContent.includes(item.memberName));
    expect(row.querySelector(".gq-issue").textContent).toContain("A".repeat(96));
    const styles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
    expect(styles).toMatch(/\.gq-name \{[^}]*overflow-wrap: anywhere/);
    expect(styles).toMatch(/\.gq-issue \{[^}]*overflow-wrap: anywhere/);
  });

  it("keeps the case detail free of a contact log or outcome panel when the case carries neither", async () => {
    const { container } = renderCoordinator();
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    expect(screen.queryByText("Contact log")).not.toBeInTheDocument();
    expect(screen.queryByText("Recorded outcome")).not.toBeInTheDocument();
    expect(container.querySelector(".gq-detail")).not.toBeNull();
  });

  it("gives an authorized coordinator document controls inside the case queue", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].files = [{ id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 }];
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      addCaseFile: vi.fn().mockResolvedValue({}),
      removeCaseFile: vi.fn().mockResolvedValue({}),
      openCaseFile: vi.fn().mockResolvedValue(new Blob(["%PDF"])),
    };
    const { container } = renderCoordinator("en", { api });
    const row = await screen.findByRole("button", { name: caseListOpenerName(seed.cases[0]) });
    fireEvent.click(row);
    const detail = container.querySelector(".gq-detail");
    expect(within(detail).getByText("grievance.pdf")).toBeInTheDocument();
    const upload = within(detail).getByLabelText("Add a document");
    const file = new File(["case note"], "case-note.txt", { type: "text/plain" });
    fireEvent.change(upload, { target: { files: [file] } });
    await confirmEvidenceUpload();
    await vi.waitFor(() => expect(api.addCaseFile).toHaveBeenCalledWith(seed.cases[0].id, file, { onPhase: expect.any(Function) }));
  });

  it("opens and removes a coordinator document, refetching the desk after each action", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].files = [{ id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 }];
    let openerWhenRequested;
    seed.cases[0].subjectUserId = "member-renata";
    const popup = { location: "", opener: window, close: vi.fn() };
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => popup);
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      addCaseFile: vi.fn().mockResolvedValue({}),
      removeCaseFile: vi.fn().mockResolvedValue({}),
      openCaseFile: vi.fn().mockImplementation(() => {
        openerWhenRequested = popup.opener;
        return Promise.resolve(new Blob(["%PDF"]));
      }),
    };
    const { container } = renderCoordinator("en", { api });
    const row = await screen.findByRole("button", { name: caseListOpenerName(seed.cases[0]) });
    fireEvent.click(row);
    const detail = container.querySelector(".gq-detail");
    fireEvent.click(within(detail).getByRole("button", { name: /^Open(?:: |$)/ }));
    await vi.waitFor(() => expect(api.openCaseFile).toHaveBeenCalledWith(seed.cases[0].files[0], "member-renata"));
    expect(openSpy).toHaveBeenCalledWith("", "_blank");
    expect(openerWhenRequested).toBeNull();
    expect(popup.opener).toBeNull();
    expect(popup.location).toBe("blob:coordinator-file");
    // Every panel action reloads the desk so the file list reflects the server.
    await vi.waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(1));
    const reloadsBeforeRemove = api.loadDesk.mock.calls.length;
    fireEvent.click(within(detail).getByRole("button", { name: /^Remove(?:: |$)/ }));
    await vi.waitFor(() => expect(api.removeCaseFile).toHaveBeenCalledWith(seed.cases[0].files[0]));
    // The remove itself must also refetch — a dropped post-remove reload would
    // leave the deleted row visible and clickable.
    await vi.waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(reloadsBeforeRemove));
    openSpy.mockRestore();
  });

  it("surfaces a document action failure inline instead of throwing", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].files = [{ id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 }];
    const popup = { location: "", opener: window, close: vi.fn() };
    vi.spyOn(window, "open").mockImplementation(() => popup);
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      openCaseFile: vi.fn().mockRejectedValue(new Error("signed link expired")),
    };
    const { container } = renderCoordinator("en", { api });
    const row = await screen.findByRole("button", { name: caseListOpenerName(seed.cases[0]) });
    fireEvent.click(row);
    const detail = container.querySelector(".gq-detail");
    // No addCaseFile/removeCaseFile on this api: those controls are absent.
    expect(within(detail).queryByLabelText("Add a document")).not.toBeInTheDocument();
    expect(within(detail).queryByRole("button", { name: /^Remove(?:: |$)/ })).not.toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("button", { name: /^Open(?:: |$)/ }));
    expect(await within(detail).findByRole("alert")).toHaveTextContent(catalogue.en["cases.fileFailed"]);
    expect(popup.close).toHaveBeenCalledTimes(1);
  });

  // A clean verdict expires by design — clean_until is least(now()+24h,
  // signatures+48h) — so "this opened yesterday and will not open today" is a
  // normal state, not a fault. The panel's job is to make the recovery one tap
  // and to be honest about which failures that tap can fix.
  it("offers one re-check for a stale document, keeps it through a transient failure, and retires it on a rejection", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].files = [{ id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 }];
    const popup = { location: "", opener: window, close: vi.fn() };
    vi.spyOn(window, "open").mockImplementation(() => popup);
    const stale = Object.assign(new Error("storage refused"), { privateFileCode: "stale" });
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      openCaseFile: vi.fn().mockRejectedValue(stale),
      recheckCaseFile: vi.fn()
        .mockRejectedValueOnce(new Error("scanner unreachable"))
        .mockRejectedValueOnce(Object.assign(new Error("blocked"), { privateFileCode: "rejected" })),
    };
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(seed.cases[0]) }));
    const detail = container.querySelector(".gq-detail");

    fireEvent.click(within(detail).getByRole("button", { name: /^Open(?:: |$)/ }));
    expect(await within(detail).findByRole("alert"))
      .toHaveTextContent("This file needs a fresh safety check before it can open.");
    expect(popup.close).toHaveBeenCalledTimes(1);
    const recheck = await within(detail).findByRole("button", { name: /^Re-check this file(?:: |$)/ });

    // A re-check that could not decide has decided nothing: the coordinator is
    // exactly where they were, so the button must survive its own failure.
    fireEvent.click(recheck);
    await waitFor(() => expect(api.recheckCaseFile).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(detail).getByRole("alert"))
      .toHaveTextContent("The safety check did not finish. Try again in a moment."));
    // A pending control stays enabled (record 8435): wait for its busy state to clear.
    await waitFor(() => { const button = within(detail).getByRole("button", { name: /^Re-check this file(?:: |$)/ }); expect(button).toBeEnabled(); expect(button).not.toHaveAttribute("aria-disabled"); });

    // A rejection is a decision about these bytes and is permanent, so the
    // affordance goes away rather than inviting an endless retry loop.
    fireEvent.click(within(detail).getByRole("button", { name: /^Re-check this file(?:: |$)/ }));
    await waitFor(() => expect(api.recheckCaseFile).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(detail).getByRole("alert"))
      .toHaveTextContent("This file was rejected by the safety check and was not attached."));
    expect(within(detail).queryByRole("button", { name: /^Re-check this file(?:: |$)/ })).not.toBeInTheDocument();
  });

  it("recovers a stale coordinator document when the re-check succeeds", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].files = [{ id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 }];
    const popup = { location: "", opener: window, close: vi.fn() };
    vi.spyOn(window, "open").mockImplementation(() => popup);
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      openCaseFile: vi.fn().mockRejectedValue(Object.assign(new Error("storage refused"), { privateFileCode: "stale" })),
      recheckCaseFile: vi.fn().mockResolvedValue({ status: "clean" }),
    };
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(seed.cases[0]) }));
    const detail = container.querySelector(".gq-detail");
    fireEvent.click(within(detail).getByRole("button", { name: /^Open(?:: |$)/ }));
    const recheck = await within(detail).findByRole("button", { name: /^Re-check this file(?:: |$)/ });
    const reloadsBefore = api.loadDesk.mock.calls.length;

    fireEvent.click(recheck);
    // Exactly one inspection per tap: the quota is 20 an hour and a double
    // request would spend two of them for one decision.
    await waitFor(() => expect(api.recheckCaseFile).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(detail).queryByRole("button", { name: /^Re-check this file(?:: |$)/ })).not.toBeInTheDocument());
    expect(within(detail).queryByRole("alert")).not.toBeInTheDocument();
    // The desk is refetched so the row reflects the renewed verdict.
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(reloadsBefore));
  });

  it("renders no document panel at all when the coordinator API carries no file capability", async () => {
    const { container } = renderCoordinator();
    const row = await screen.findByRole("button", { name: renataCaseName });
    fireEvent.click(row);
    const detail = container.querySelector(".gq-detail");
    expect(within(detail).queryByText("Documents")).not.toBeInTheDocument();
  });

  it("turns every KPI into a backed, keyboard-operable breakdown", async () => {
    renderCoordinator();
    const open = await screen.findByRole("button", { name: /Open issues/ });
    expect(open).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(open);
    expect(open).toHaveAttribute("aria-expanded", "true");
    const breakdown = screen.getByRole("region", { name: "Open-issue breakdown" });
    expect(breakdown).toBeInTheDocument();
    expect(await within(breakdown).findByRole("button", { name: /Renata Cole/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close breakdown" }));
    expect(screen.queryByRole("region", { name: "Open-issue breakdown" })).not.toBeInTheDocument();
  });

  it("replaces the Due page on a change of order and labels another chapter outside the ordinary page", async () => {
    const desk = structuredClone(fallbackData.coordinatorDesk);
    const local = { ...desk.cases[0], chapterId: "cedar", chapterName: "Cedar", reference: "CEDAR-01" };
    const other = { ...desk.cases[1], chapterId: "birch", chapterName: "Birch Valley", reference: "BIRCH-02", deadline: null, nextDeadline: { kind: "step", dueOn: "2026-12-26" } };
    const loadCases = vi.fn()
      .mockResolvedValueOnce({ cases: [local], nextCursor: { id: local.id, deadline: null, dueOrder: "case" } })
      .mockResolvedValueOnce({ cases: [other], nextCursor: null, restart: true });
    renderCoordinator("en", { data: { member: { chapterId: "cedar" } }, api: {
      loadDesk: vi.fn(async () => ({ ...desk, cases: [local] })),
      loadTrends: vi.fn(async unit => demoDeskTrends("coordinator", unit)),
      loadCases,
    } });
    fireEvent.click(await screen.findByRole("button", { name: /Due this week/ }));
    const breakdown = within(await screen.findByRole("region", { name: "Due-this-week breakdown" }));
    fireEvent.click(await breakdown.findByRole("button", { name: "Load more issues" }));
    expect(await breakdown.findByRole("button", { name: /BIRCH-02 · Birch Valley/ })).toBeVisible();
    expect(breakdown.queryByRole("button", { name: /CEDAR-01/ })).toBeNull();
  });

  // #16347 (C1): its step moved between the two pages, so the next page brings it again.
  it("shows a due case once, at its new day, when its deadline moved before Load more", async () => {
    const desk = structuredClone(fallbackData.coordinatorDesk);
    const row = (n, dueOn) => ({ ...desk.cases[0], id: `due-${n}`, reference: `DUE-0${n}`, deadline: null, nextDeadline: { kind: "step", dueOn } });
    const loadCases = vi.fn()
      .mockResolvedValueOnce({ cases: [row(1, "2026-12-26"), row(2, "2026-12-26")], nextCursor: { id: "due-2", deadline: "2026-12-26", dueOrder: "sorted" } })
      .mockResolvedValueOnce({ cases: [row(3, "2026-12-27"), row(2, "2026-12-30")], nextCursor: null, restart: false });
    renderCoordinator("en", { api: {
      loadDesk: vi.fn(async () => ({ ...desk, cases: [] })),
      loadTrends: vi.fn(async (unit) => demoDeskTrends("coordinator", unit)),
      loadCases,
    } });
    fireEvent.click(await screen.findByRole("button", { name: /Due this week/ }));
    const breakdown = within(await screen.findByRole("region", { name: "Due-this-week breakdown" }));
    fireEvent.click(await breakdown.findByRole("button", { name: "Load more issues" }));
    await breakdown.findByRole("button", { name: /DUE-03/ });
    expect(breakdown.getAllByRole("button", { name: /DUE-0/ }).map((button) => /DUE-0\d/.exec(button.textContent)[0])).toEqual(["DUE-01", "DUE-03", "DUE-02"]);
  });

  it("shows the step's day in the due list, not the case's own later date (#15888)", async () => {
    const day = (days) => { const at = new Date(); at.setDate(at.getDate() + days); return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`; };
    const label = (value) => formatCalendarDay(value, "en");
    const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const [first, second] = desk.cases.filter((item) => item.status === "active");
    Object.assign(first, { deadline: day(40), nextDeadline: { kind: "step", dueOn: day(2) } });
    Object.assign(second, { deadline: null, nextDeadline: { kind: "step", dueOn: day(3) } });
    const dueCases = filterCoordinatorFocus(desk.cases, "due");
    expect(dueCases.map((item) => item.id)).toEqual(expect.arrayContaining([first.id, second.id]));
    expect(filterCoordinatorFocus([{ ...first, nextDeadline: { kind: "step", dueOn: day(8) }, deadline: day(40) }], "due")).toEqual([]);
    renderCoordinator("en", { api: {
      loadDesk: vi.fn(async () => desk),
      loadTrends: vi.fn(async (unit) => demoDeskTrends("coordinator", unit)),
      loadCases: vi.fn(async () => ({ cases: dueCases, nextCursor: null })),
    } });
    fireEvent.click(await screen.findByRole("button", { name: /Due this week/ }));
    const breakdown = await screen.findByRole("region", { name: "Due-this-week breakdown" });
    const row = await within(breakdown).findByRole("button", { name: new RegExp(first.reference) });
    expect(row.textContent).toContain(label(day(2)));
    expect(row.textContent).not.toContain(label(day(40)));
    expect(within(breakdown).getByRole("button", { name: new RegExp(second.reference) }).textContent).toContain(label(day(3)));
  });

  it("switches among the real-data practical timeline and outreach views", async () => {
    renderCoordinator();
    await screen.findByRole("button", { name: /^Action queue/ });
    expect(screen.queryByRole("button", { name: /^Board/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Timeline/ }));
    const timeline = screen.getByRole("region", { name: "Practical timeline" });
    expect(timeline).toBeInTheDocument();
    expect(within(timeline).getByText(/Deadline: Supervisor interrogation after a huddle/)).toBeInTheDocument();
    expect(within(timeline).getByText(/Worker wrote down the questions/)).toBeInTheDocument();
    fireEvent.click(within(timeline).getAllByRole("button", { name: /ISS-2418/ })[0]);
    expect(screen.getByText("Issue facts")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Outreach/ }));
    expect(screen.getByRole("heading", { name: "Outreach this week" })).toBeInTheDocument();
    expect(screen.getByText("Guidance — not recorded contact activity")).toBeInTheDocument();
    expect(screen.getByText("No issue update logged")).toBeInTheDocument();
    // #12945 (U07-68): each outreach card says what pressing it does, and the
    // line follows the card's state.
    const cards = [...document.querySelectorAll(".gq-outreach-card")];
    for (const card of cards) {
      expect(within(card).getByText(card.getAttribute("aria-pressed") === "true" ? "Hide issue" : "Open issue")).toBeVisible();
    }
    const closed = cards.find((card) => card.getAttribute("aria-pressed") === "false");
    if (closed) {
      fireEvent.click(closed);
      await waitFor(() => expect(within(closed).getByText("Hide issue")).toBeVisible());
    }
    expect(cards.length).toBeGreaterThan(0);
  });

  it("labels the deadline list as navigation into the real case, not a dead summary", async () => {
    renderCoordinator();
    const deadline = await screen.findByRole("button", { name: /Open overdue deadline for ISS-2418/i });
    fireEvent.click(deadline);
    expect(screen.getByRole("button", { name: renataCaseName })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Issue facts")).toBeInTheDocument();
  });

  // REQ-UG-STEWARD-CASE-STEP-DEADLINE-AND-TITLE-CONTROLS-20261006:
  // the card lists every saved clock on the loaded open cases, each named by
  // its source, not only the case deadline under the member's own paragraph.
  function clockApi(listOpenCaseDeadlines) {
    const desk = () => JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    return {
      loadDesk: vi.fn().mockResolvedValue(desk()),
      loadCases: vi.fn(async ({ focus = "all" } = {}) => ({ cases: filterCoordinatorFocus(desk().cases, focus), nextCursor: null })),
      listOpenCaseDeadlines,
    };
  }

  it.each([
    ["en", "Jul 25, 2026, 12:00 PM EDT", "Jul 26, 2026"],
    ["es", "25 jul 2026, 12:00 p. m. EDT", "26 jul 2026"],
  ])("shows the group clock and zone on timed deadlines in %s", async (lang, timed, dateOnly) => {
    const listOpenCaseDeadlines = vi.fn().mockResolvedValue([
      { id: "timed-clock", caseId: "coord-case-2", kind: "response", label: "County answer due", dueAt: "2026-07-25T16:00:00Z", status: "active" },
      { id: "dated-clock", caseId: "coord-case-3", kind: "procedure", label: "Date-only deadline", dueAt: "2026-07-26", status: "extended" },
    ]);
    renderCoordinator(lang, { api: clockApi(listOpenCaseDeadlines) });
    const card = await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] });
    const timedRow = await within(card).findByRole("button", { name: /County answer due/ });
    const datedRow = within(card).getByRole("button", { name: /Date-only deadline/ });
    expect(timedRow).toHaveTextContent(timed);
    expect(datedRow).toHaveTextContent(dateOnly);
    expect(datedRow).not.toHaveTextContent(/\b(?:EDT|EST|UTC)\b/);
  });

  // #15639: one read asks for the flags of every listed case.
  it.each([
    ["en", "Escalated: overdue", "Escalated: due within 48 hours"],
    ["es", "Escalado: vencido", "Escalado: vence en menos de 48 horas"],
  ])("marks the escalated deadlines from one read in %s", async (lang, overdue, critical) => {
    const listEscalationFlags = vi.fn().mockResolvedValue(new Map([
      ["late", { reason: "overdue", dueHours: 48 }], ["soon", { reason: "critical_deadline", dueHours: 48 }],
    ]));
    renderCoordinator(lang, { api: { ...clockApi(vi.fn().mockResolvedValue([
      { id: "late", caseId: "coord-case-2", kind: "response", label: "Answer due", dueAt: "2026-07-01T16:00:00Z", status: "missed" },
      { id: "soon", caseId: "coord-case-3", kind: "response", label: "Hearing request", dueAt: "2026-07-25T16:00:00Z", status: "active" },
      { id: "plain", caseId: "coord-case-3", kind: "response", label: "Records reply", dueAt: "2026-07-29T16:00:00Z", status: "active" },
    ])), listEscalationFlags } });
    const card = await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] });
    const row = (name) => within(card).findByRole("button", { name });
    await waitFor(async () => expect(await row(/Answer due/)).toHaveTextContent(overdue));
    expect(await row(/Answer due/)).toHaveAccessibleName(expect.stringContaining(overdue));
    expect(await row(/Hearing request/)).toHaveTextContent(critical);
    expect(await row(/Records reply/)).not.toHaveTextContent(/Escalad?ed|Escalado/);
    expect(listEscalationFlags).toHaveBeenCalledTimes(1);
    expect(listEscalationFlags).toHaveBeenCalledWith(["coord-case-2", "coord-case-3"]);
  });

  it("keeps the deadlines when their escalation flags cannot be read", async () => {
    renderCoordinator("en", { api: { ...clockApi(vi.fn().mockResolvedValue([
      { id: "late", caseId: "coord-case-2", kind: "response", label: "Answer due", dueAt: "2026-07-25T16:00:00Z", status: "active" },
    ])), listEscalationFlags: vi.fn().mockRejectedValue(new Error("down")) } });
    const card = await screen.findByRole("region", { name: "Upcoming deadlines" });
    expect(await within(card).findByRole("button", { name: /Answer due/ })).not.toHaveTextContent("Escalated");
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
  });

  // #9530 (B-49): once group zones are released, the desk reads the
  // coordinator's open chapter clock (their unit clock inside that chapter),
  // with the zone named; date-only deadlines and update times keep the year.
  const releasedZones = (memberClock) => normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/Chicago" },
    chapters: [{ chapterId: "tamarack", timeZone: "America/Denver" }, { chapterId: "cedar", timeZone: "Asia/Kolkata" }],
    ...(memberClock ? { memberClock } : {}) });

  it("lists procedural clocks beside case deadlines, each named by its source", async () => {
    const listOpenCaseDeadlines = vi.fn().mockResolvedValue([
      { id: "clock-1", caseId: "coord-case-2", kind: "response", label: "County answer due", dueAt: "2026-07-25T16:00:00Z", status: "active" },
      { id: "clock-2", caseId: "coord-case-3", kind: "follow_up", label: "", dueAt: "2026-07-26", status: "extended" },
      { id: "clock-3", caseId: "not-on-this-desk", kind: "filing", label: "Elsewhere", dueAt: "2026-07-20", status: "active" },
      // A stored legacy kind reads as a plain deadline, never as its raw token
      // or a hearing/step name Union Ground does not offer.
      { id: "clock-4", caseId: "coord-case-1", kind: "hearing", label: "Old session", dueAt: "2026-07-27", status: "active" },
    ]);
    renderCoordinator("en", { api: clockApi(listOpenCaseDeadlines) });
    const card = await screen.findByRole("region", { name: "Upcoming deadlines" });
    expect(await within(card).findByText("Response · County answer due")).toBeInTheDocument();
    expect(within(card).getByText("Follow-up")).toBeInTheDocument();
    // No grievance procedure, so no clock is ever named a step deadline.
    expect(within(card).queryByText("Step deadline")).not.toBeInTheDocument();
    expect(within(card).getByText("Deadline · Old session")).toBeInTheDocument();
    expect(within(card).queryByText(/Hearing/)).not.toBeInTheDocument();
    expect(within(card).getAllByText("Issue deadline").length).toBeGreaterThan(0);
    expect(within(card).queryByText(/Elsewhere/)).not.toBeInTheDocument();
    const activeIds = fallbackData.coordinatorDesk.cases.filter((item) => item.status === "active").map((item) => item.id).sort();
    expect(listOpenCaseDeadlines).toHaveBeenCalledWith(activeIds);
    expect(within(card).queryByText("Supervisor interrogation after a huddle")).not.toBeInTheDocument();
    // Clocks first, case dates second (#9165), whatever their dates.
    const clocksGroup = within(card).getByRole("group", { name: "Procedural clocks" });
    const datesGroup = within(card).getByRole("group", { name: "Issue dates" });
    expect(within(clocksGroup).getByRole("button", { name: /County answer due/ })).toBeInTheDocument();
    expect(within(datesGroup).getByRole("button", { name: /ISS-2418:.* Issue deadline/ })).toBeInTheDocument();
    expect(clocksGroup.compareDocumentPosition(datesGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // UX-UG-COORDINATOR-UPCOMING-DEADLINES-SPLIT-CLOCKS-FROM-CASE-DATES-20261118
  // (#9165): only a clock can be extended, so the card splits the two kinds,
  // and a case date gives up its slot to a same-day clock of the same case
  // only while that clock is shown.
  describe("clocks and case dates (#9165)", () => {
    const day = deskDay;
    const at = deskAt;
    beforeEach(atEastern11pm);
    afterEach(() => { vi.useRealTimers(); });
    function deskApi(deadlines, clockRows) {
      const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
      const template = seed.cases[0];
      seed.cases = deadlines.map((deadline, index) => ({ ...JSON.parse(JSON.stringify(template)), id: `dc-${index}`, reference: `G-8${String(index).padStart(3, "0")}`, memberName: `Dated Member ${index}`, status: "active", deadline, deadlineValue: deadline, deadlineLabel: deadline }));
      return {
        loadDesk: vi.fn(async () => JSON.parse(JSON.stringify(seed))),
        loadCases: vi.fn(async () => ({ cases: JSON.parse(JSON.stringify(seed)).cases, nextCursor: null })),
        listOpenCaseDeadlines: vi.fn().mockResolvedValue(clockRows),
      };
    }

    const mixedDeadlines = () => deskApi([day(-1), day(2), day(-2), day(3)], [
      { id: "c-next", caseId: "dc-1", kind: "hearing", label: "Clock A", dueAt: at(1, 10), status: "active" },
      { id: "c-missed", caseId: "dc-3", kind: "filing", label: "Clock B", dueAt: at(4, 10), status: "missed" },
    ]);


    it.each([["en", "Overdue"], ["es", "Vencido"]])(
      "shows the overdue status in visible row text in %s",
      async (lang, status) => {
        renderCoordinator(lang, { api: mixedDeadlines() });
        const card = await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] });
        await within(card).findByRole("button", { name: /G-8003:.*Clock B/ });
        const rows = within(card).getAllByRole("button");
        expect(rows.filter((row) => within(row).queryByText(status))).toHaveLength(3);
        for (const row of rows) {
          if (deadlineRowLead(row).includes(status)) expect(within(row).getByText(status)).toBeVisible();
          else expect(within(row).queryByText(status)).not.toBeInTheDocument();
        }
      },
    );

    it.each([
      ["en", "Issue deadlines due today or in the next 6 days: 31", "Deadlines shown: 6"],
      ["es", "Plazos de asuntos que vencen hoy o en los próximos 6 días: 31", "Plazos mostrados: 6"],
    ])("distinguishes the rolling issue deadline count from the displayed rows in %s", async (lang, header, badge) => {
      const api = mixedDeadlines();
      const desk = await api.loadDesk();
      api.loadDesk.mockResolvedValue({ ...desk, kpis: { ...desk.kpis, dueThisWeek: 31 } });
      renderCoordinator(lang, { api });
      const card = await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] });
      expect(screen.getByText(header, { exact: false })).toBeVisible();
      expect(await within(card).findByText(badge)).toBeVisible();
    });

    it.each([
      ["en", "No deadlines to show. This list shows upcoming and overdue issue dates, step deadlines, and custom deadlines for open issues loaded on this page."],
      ["es", "No hay plazos para mostrar. Esta lista muestra las fechas de los asuntos, los plazos de cada paso y los plazos personalizados, tanto próximos como vencidos, de los asuntos abiertos cargados en esta página."],
    ])("explains which deadlines appear when the queue has an open case with no dates in %s", async (lang, empty) => {
      renderCoordinator(lang, { api: deskApi([null], []) });
      const card = await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] });
      const queue = screen.getByRole("region", { name: catalogue[lang]["coordinator.actionTitle"] });
      expect(within(queue).getByRole("button", { name: /Dated Member 0.*G-8000/ })).toBeVisible();
      expect(await within(card).findByText(empty)).toBeVisible();
      expect(within(card).queryByText(catalogue[lang]["coordinator.empty"])).not.toBeInTheDocument();
    });



    it("never hides a case date when the clocks did not load, and names the groups in Spanish", async () => {
      renderCoordinator("es", { api: deskApi([day(2), day(3)], []) });
      const card = await screen.findByRole("region", { name: catalogue.es["coordinator.deadlinesTitle"] });
      const datesGroup = await within(card).findByRole("group", { name: catalogue.es["coordinator.groupCaseDates"] });
      expect(within(datesGroup).getAllByRole("button")).toHaveLength(2);
      expect(within(card).queryByRole("group", { name: catalogue.es["coordinator.groupClocks"] })).not.toBeInTheDocument();
      cleanup();
      const api = deskApi([day(2)], [{ id: "c-same", caseId: "dc-0", kind: "filing", label: "Presentar", dueAt: at(2, 10), status: "active" }]);
      api.listOpenCaseDeadlines = vi.fn().mockRejectedValue(new Error("refused"));
      renderCoordinator("es", { api });
      const failed = await screen.findByRole("region", { name: catalogue.es["coordinator.deadlinesTitle"] });
      expect(await within(failed).findByText(catalogue.es["coordinator.clocksUnavailable"])).toBeInTheDocument();
      expect(within(failed).getByRole("button", { name: new RegExp(`G-8000:.* ${catalogue.es["coordinator.clockCase"]}`) })).toBeInTheDocument();
    });

    it.each([
      ["en", "Due tomorrow (PST)", "Nov 20, 2026, 1:15 AM MST"],
      ["es", "Vence mañana (PST)", "20 nov 2026, 1:15 a. m. MST"],
    ])("identifies the original zone beside the cross-midnight status in %s", async (lang, status, viewerTime) => {
      const api = deskApi(["2026-11-21"], [
        { id: "c-hearing", caseId: "dc-0", kind: "hearing", label: "Local deadline hearing", dueAt: "2026-11-20T08:15:00Z", status: "active", timeZone: "America/Los_Angeles" },
      ]);
      const zones = normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/Denver" } });
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-20T07:30:00Z"));
      try {
        renderCoordinator(lang, { api, wrapper: ({ children }) => <GroupTimeZonesProvider value={{ zones, ready: true }}>{children}</GroupTimeZonesProvider> });
        const card = await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] });
        const row = await within(card).findByRole("button", { name: /Local deadline hearing/ });
        expect.soft(row).toHaveAccessibleName(expect.stringContaining(status));
        expect(within(row).getByText(status)).toBeVisible();
        expect(within(row).getByText(viewerTime)).toBeVisible();
      } finally {
        vi.useRealTimers();
      }
    });

    it("gives a hidden case date's slot to the next row, and shows the case date when its clock is not among the ten", async () => {
      // Nine overdue case dates outside the window, more recent than the
      // pair, rank ahead; another case's clock sits between the pair's case
      // date and its clock on the same old day, so that clock is eleventh.
      const recent = Array.from({ length: 9 }, (_, index) => day(-20 - index));
      const api = deskApi([...recent, day(-60), day(-90)], [
        { id: "pair-clock", caseId: "dc-9", kind: "response", label: "Answer due", dueAt: at(-60, 9), status: "missed" },
        { id: "between", caseId: "dc-10", kind: "appeal", label: "Appeal filed", dueAt: at(-60, 18), status: "missed" },
      ]);
      renderCoordinator("en", { api });
      const card = await screen.findByRole("region", { name: "Upcoming deadlines" });
      const datesGroup = await within(card).findByRole("group", { name: "Issue dates" });
      expect(within(card).getAllByRole("button", { name: /: / })).toHaveLength(10);
      expect(within(card).queryByRole("button", { name: /G-8009:.* Response · Answer due/ })).not.toBeInTheDocument();
      expect(within(datesGroup).getByRole("button", { name: /G-8009:.* Issue deadline/ })).toBeInTheDocument();
    });

    it.each([
      ["en", "More deadlines (15 remaining)", "More deadlines (5 remaining)", "Deadlines shown: 25"],
      ["es", "Más plazos (15 restantes)", "Más plazos (5 restantes)", "Plazos mostrados: 25"],
    ])("reaches every deadline past the first ten, and keeps focus in the list, in %s", async (lang, first, second, all) => {
      renderCoordinator(lang, { api: deskApi(Array.from({ length: 25 }, (_, index) => day(index + 1)), []) });
      const card = await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] });
      const rows = () => within(card).getAllByRole("button", { name: /G-8\d{3}: / });
      const more = await within(card).findByRole("button", { name: first });
      expect(rows()).toHaveLength(10);
      fireEvent.click(more);
      expect(rows()).toHaveLength(20);
      fireEvent.click(within(card).getByRole("button", { name: second }));
      expect(rows()).toHaveLength(25);
      expect(within(card).getByText(all)).toBeVisible();
      expect(within(card).getAllByRole("button")).toHaveLength(25);
      expect(card).toHaveFocus();
    });
});

  it("sorts a timed clock due earlier on the same day ahead of that day's issue deadline", async () => {
    const sameDay = new Date(2026, 6, 24, 15, 0, 0).toISOString();
    renderCoordinator("en", { api: clockApi(vi.fn().mockResolvedValue([
      { id: "clock-1", caseId: "coord-case-2", kind: "response", label: "County answer due", dueAt: sameDay, status: "active" },
    ])) });
    const card = await screen.findByRole("region", { name: "Upcoming deadlines" });
    await within(card).findByText("Response · County answer due");
    const rows = within(card).getAllByRole("button").map(deadlineRowLead);
    expect(rows.findIndex((label) => /County answer due/.test(label))).toBeLessThan(rows.findIndex((label) => /ISS-2418: Issue deadline/.test(label)));
  });

  // Grade of December 24, 2026: a voice user could not press a row by the
  // words on it.
  it.each(["en", "es"])("speaks every word a deadline row and a case row show, in %s", async (lang) => {
    const { container } = renderCoordinator(lang);
    const card = await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] });
    await waitFor(() => expect(card.querySelectorAll(".gq-duerow").length).toBeGreaterThan(0));
    const shown = (row) => {
      const copy = row.cloneNode(true);
      copy.querySelectorAll(".visually-hidden, [aria-hidden]").forEach((node) => node.remove());
      return copy.textContent.replace(/\s+/g, " ").trim();
    };
    const rows = [...card.querySelectorAll(".gq-duerow"), ...container.querySelectorAll(".gq-row__btn")];
    expect(container.querySelectorAll(".gq-row__btn .gq-reason").length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toHaveAccessibleName(expect.stringContaining(shown(row)));
  });

  it("keeps upcoming clocks on the card when older missed clocks pile up", async () => {
    const missed = Array.from({ length: 12 }, (_, index) => ({ id: `missed-${index}`, caseId: `coord-case-${(index % 4) + 1}`, kind: "procedure", label: `Old clock ${index}`, dueAt: `2026-06-${String(index + 1).padStart(2, "0")}T15:00:00Z`, status: "missed" }));
    const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    renderCoordinator("en", { api: clockApi(vi.fn().mockResolvedValue([...missed, { id: "next", caseId: "coord-case-2", kind: "response", label: "Management answer due", dueAt: future, status: "active" }])) });
    const card = await screen.findByRole("region", { name: "Upcoming deadlines" });
    expect(await within(card).findByText("Response · Management answer due")).toBeInTheDocument();
    expect(within(card).getAllByRole("button", { name: /: / })).toHaveLength(10);
    // Overdue rows that remain are the most recent ones.
    expect(within(card).queryByText("Step deadline · Old clock 0")).not.toBeInTheDocument();
  });

  it("keeps a recently overdue issue deadline and a clock missed yesterday ahead of ten far-future deadlines", async () => {
    const day = (offset) => { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const template = seed.cases[0];
    const make = (index, deadline) => ({ ...JSON.parse(JSON.stringify(template)), id: `far-${index}`, reference: `G-7${String(index).padStart(3, "0")}`, memberName: `Far Member ${index}`, status: "active", deadline, deadlineValue: deadline, deadlineLabel: deadline });
    seed.cases = [
      ...Array.from({ length: 10 }, (_, index) => make(index, day(30 + index * 5))),
      { ...make(10, day(-1)), reference: "G-7900" },
      { ...make(11, ""), reference: "G-7901" },
    ];
    const yesterdayNoon = new Date(); yesterdayNoon.setDate(yesterdayNoon.getDate() - 1); yesterdayNoon.setHours(12, 0, 0, 0);
    const api = {
      loadDesk: vi.fn(async () => JSON.parse(JSON.stringify(seed))),
      loadCases: vi.fn(async () => ({ cases: JSON.parse(JSON.stringify(seed)).cases, nextCursor: null })),
      listOpenCaseDeadlines: vi.fn().mockResolvedValue([{ id: "missed-yesterday", caseId: "far-11", kind: "response", label: "Answer due", dueAt: yesterdayNoon.toISOString(), status: "missed" }]),
    };
    renderCoordinator("en", { api });
    const card = await screen.findByRole("region", { name: "Upcoming deadlines" });
    expect(await within(card).findByRole("button", { name: /G-7901:.* Response · Answer due/ })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: /G-7900:.* Issue deadline/ })).toBeInTheDocument();
    expect(within(card).getAllByRole("button", { name: /: / })).toHaveLength(10);
  });

  it("names a missed or passed clock overdue even when it is due today", async () => {
    const later = new Date(Date.now() + 60 * 1000).toISOString();
    renderCoordinator("en", { api: clockApi(vi.fn().mockResolvedValue([
      { id: "clock-missed", caseId: "coord-case-2", kind: "response", label: "Swept", dueAt: later, status: "missed" },
    ])) });
    expect(await screen.findByRole("button", { name: /Open Overdue deadline for ISS-2431:.* Response · Swept/i })).toBeInTheDocument();
  });

  it.each([
    ["en", "Loading step and custom deadlines…", "Deadlines shown: 0"],
    ["es", "Cargando los plazos de pasos y personalizados…", "Plazos mostrados: 0"],
  ])("shows an empty deadline list only after a successful clock read (%s)", async (lang, loading, zeroCount) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    for (const item of seed.cases) { item.deadline = ""; item.deadlineValue = ""; item.deadlineLabel = ""; }
    const firstRead = Promise.withResolvers();
    const retry = Promise.withResolvers();
    const listOpenCaseDeadlines = vi.fn().mockReturnValueOnce(firstRead.promise).mockReturnValueOnce(retry.promise);
    const api = { loadDesk: vi.fn().mockResolvedValue({ ...seed, nextCursor: "page-2" }), listOpenCaseDeadlines };
    renderCoordinator(lang, { api });
    const card = within(await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] }));
    const empty = catalogue[lang]["coordinator.deadlinesEmpty"];
    const unavailable = catalogue[lang]["coordinator.clocksUnavailable"];
    const assertUnknown = () => {
      expect(card.queryAllByText(zeroCount, { exact: false })).toHaveLength(0);
      expect(card.queryByText(empty)).not.toBeInTheDocument();
    };

    await waitFor(() => expect(listOpenCaseDeadlines).toHaveBeenCalledTimes(1));
    assertUnknown();
    expect(card.getByText(loading)).toHaveAttribute("role", "status");

    await act(async () => { firstRead.reject(new Error("refused")); });
    expect(card.getByText(unavailable)).toHaveAttribute("role", "status");
    assertUnknown();

    fireEvent.click(card.getByRole("button", { name: catalogue[lang]["app.tryAgain"] }));
    await waitFor(() => expect(listOpenCaseDeadlines).toHaveBeenCalledTimes(2));
    expect(card.queryByText(unavailable)).not.toBeInTheDocument();
    expect(card.getByText(loading)).toBeVisible();
    assertUnknown();

    await act(async () => { retry.resolve([]); });
    expect(card.getByText(zeroCount)).toBeVisible();
    expect(card.getByText(empty)).toBeVisible();
    expect(card.queryByText(loading)).not.toBeInTheDocument();
  });

  it("reads the clocks again when a case write reloads the desk", async () => {
    const listOpenCaseDeadlines = vi.fn().mockResolvedValueOnce([])
      .mockResolvedValue([{ id: "clock-new", caseId: "coord-case-1", kind: "response", label: "County answer due", dueAt: "2026-07-23T16:00:00Z", status: "active" }]);
    const api = {
      ...clockApi(listOpenCaseDeadlines),
      // Each server read is a new object, as in production.
      loadDesk: vi.fn(async () => JSON.parse(JSON.stringify(fallbackData.coordinatorDesk))),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([{ userId: "c1", fullName: "Jordan Patel", roles: ["coordinator"] }]),
      assignCase: vi.fn().mockResolvedValue(undefined),
    };
    const { container } = renderCoordinator("en", { api });
    await screen.findByRole("button", { name: renataCaseName });
    await waitFor(() => expect(listOpenCaseDeadlines).toHaveBeenCalledTimes(1));
    fireEvent.click([...container.querySelectorAll(".gq-row__btn")].find((row) => row.textContent.includes("Renata Cole")));
    expect(await screen.findByRole("heading", { name: "Issue assignment" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Assigned campaign lead"), { target: { value: "c1" } });
    fireEvent.click(screen.getByLabelText(/I confirm/));
    fireEvent.click(screen.getByRole("button", { name: "Save assignment" }));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    const card = screen.getByRole("region", { name: "Upcoming deadlines" });
    expect(await within(card).findByText("Response · County answer due")).toBeInTheDocument();
    expect(listOpenCaseDeadlines).toHaveBeenCalledTimes(2);
  });

  it("opens the case a procedural clock belongs to", async () => {
    renderCoordinator("en", { api: clockApi(vi.fn().mockResolvedValue([
      { id: "clock-1", caseId: "coord-case-2", kind: "response", label: "Management answer due", dueAt: "2026-07-25T16:00:00Z", status: "active" },
    ])) });
    fireEvent.click(await screen.findByRole("button", { name: /ISS-2431:.* Response · Management answer due/ }));
    expect(screen.getByRole("button", { name: caseListOpenerName(fallbackData.coordinatorDesk.cases.find((item) => item.reference === "ISS-2431")) })).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps case deadlines and says so when procedural clocks cannot load", async () => {
    renderCoordinator("es", { api: clockApi(vi.fn().mockRejectedValue(new Error("refused"))) });
    expect(await screen.findByText(catalogue.es["coordinator.clocksUnavailable"])).toBeInTheDocument();
    expect(screen.getAllByText(catalogue.es["coordinator.clockCase"]).length).toBeGreaterThan(0);
  });

  it("filters the queue client-side and shows the filtered empty state", async () => {
    renderCoordinator();
    const input = await screen.findByRole("searchbox");
    fireEvent.change(input, { target: { value: "card talk" } });
    expect(screen.getByText("Priya Nair")).toBeInTheDocument();
    expect(screen.queryByText("Renata Cole")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "zzz-no-match" } });
    expect(screen.getByText("No issues match your filter.")).toBeInTheDocument();
  });

  it("pages the queue client-side instead of rendering hundreds of rows at once", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const template = seed.cases[0];
    seed.cases = Array.from({ length: 35 }, (_, index) => ({
      ...JSON.parse(JSON.stringify(template)),
      id: `bulk-${index}`,
      reference: `G-9${String(index).padStart(3, "0")}`,
      memberName: `Issue Worker ${index}`,
    }));
    const { container } = renderCoordinator("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    await screen.findByText("Issue Worker 0");
    expect(container.querySelectorAll(".gq-row__btn")).toHaveLength(30);
    const more = container.querySelector(".gq-cases .gq-more");
    expect(more).not.toBeNull();
    fireEvent.click(more);
    expect(container.querySelectorAll(".gq-row__btn")).toHaveLength(35);
    expect(container.querySelector(".gq-cases .gq-more")).toBeNull();
  });

  it("opens the chapter-work tool from the plane header", async () => {
    const onOpenTasks = vi.fn();
    renderCoordinator("en", { onOpenTasks });
    fireEvent.click(await screen.findByRole("button", { name: "Tasks" }));
    expect(onOpenTasks).toHaveBeenCalledTimes(1);
  });

  it("renders fully in Spanish — no hardcoded English chrome remains", async () => {
    renderCoordinator("es", { api: { loadDesk: vi.fn().mockResolvedValue(legacyDesk()) } });
    expect(await screen.findByText("Cola de asuntos")).toBeInTheDocument();
    expect(screen.getByText("Asuntos abiertos en tu cola")).toBeInTheDocument();
    expect(screen.getByText("Agenda de hoy")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: catalogue.es["coordinator.deadlinesTitle"] })).getAllByText("Vencido").length).toBeGreaterThan(0);
    // The escalation funnel and the by-article panel are gone in every language.
    expect(screen.queryByText("Embudo de escalamiento")).not.toBeInTheDocument();
    expect(document.querySelector("#coordinator-funnel")).toBeNull();
    expect(document.querySelector("#coordinator-articles")).toBeNull();
  });

  it("classifies a date-only deadline falling today as due today, not overdue", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    // Ledger 1058: "today" is the desk's Eastern day, checked at 11 PM Eastern.
    atEastern11pm();
    try {
      seed.cases = [{ ...seed.cases[0], id: "today-1", reference: "G-8001", deadline: deskDay(0), deadlineLabel: "Today", updates: [] }];
      renderCoordinator("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
      expect((await screen.findAllByText("Due today")).length).toBeGreaterThan(0);
      expect(screen.queryByText("Deadline overdue")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  // #12790 (U10-24, U10-31): a timed deadline chip breaks once, after the day
  // ("Dec 12, 2026," over "10:00 AM EST"), not wherever a narrow chip ran out;
  // its text stays the one label the other tests read.
  it.each([
    ["en", /^[A-Z][a-z]{2} \d{1,2}, \d{4},\s*$/u, /^\d{1,2}:\d{2}\s?[AP]M [A-Z]{2,5}$/u],
    ["es", /^\d{1,2} [a-z]{3}\.? \d{4},\s*$/u, /^\d{1,2}:\d{2}/u],
  ])("breaks a timed deadline chip once, after its day (%s)", async (lang, dayPattern, timePattern) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const due = new Date(Date.now() + 3 * 86_400_000);
    due.setUTCHours(17, 0, 0, 0);
    seed.cases = [{ ...seed.cases[0], id: "timed-1", reference: "G-8003", deadline: due.toISOString(), deadlineLabel: "In 3 days", updates: [] }];
    const view = renderCoordinator(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed) }, data: { member: { initials: "JP" } } });
    await screen.findAllByText("G-8003", { exact: false });
    const chip = await waitFor(() => {
      const node = view.container.querySelector(".gq-duechip");
      expect(node?.querySelector("br")).not.toBeNull();
      return node;
    });
    const [before, after] = [...chip.childNodes].reduce((parts, node) => {
      if (node.nodeName === "BR") parts.push("");
      else parts[parts.length - 1] += node.textContent;
      return parts;
    }, [""]);
    expect(chip.querySelectorAll("br")).toHaveLength(1);
    expect(before).toMatch(dayPattern);
    expect(after).toMatch(timePattern);
  });

  // REQ-UG-CONFIGURABLE-THRESHOLDS-20261001: deadline chip colours follow
  // the organization's red/amber thresholds (old defaults 5/14) and the queue
  // ranking follows its risk windows and lookahead (old defaults 0/7/14, 7).
  it("colours deadline chips with the organization's red and amber thresholds", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const due = new Date();
    due.setDate(due.getDate() + 3);
    const iso = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
    seed.cases = [{ ...seed.cases[0], id: "soon-1", reference: "G-8002", deadline: iso, deadlineLabel: "In 3 days", updates: [] }];
    const chipTone = async (switches) => {
      const view = renderCoordinator("en", {
        api: { loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(seed))) },
        data: { member: { initials: "JP" }, organizationConfiguration: switches ? { switches } : null },
      });
      await screen.findAllByText("G-8002", { exact: false });
      const chip = await waitFor(() => {
        const node = view.container.querySelector(".gq-duechip");
        expect(node).not.toBeNull();
        return node;
      });
      const tone = [...chip.classList].find((name) => name.startsWith("gq-duechip--"));
      view.container.remove();
      return tone;
    };
    expect(await chipTone(null)).toBe("gq-duechip--danger");
    expect(await chipTone({ "limits.casework.deadline_red_days": 1, "limits.casework.deadline_amber_days": 4 })).toBe("gq-duechip--gold");
    expect(await chipTone({ "limits.casework.deadline_red_days": 0, "limits.casework.deadline_amber_days": 2 })).toBe("gq-duechip--quiet");
  });

  it("notes when a case detail shows only the recent slice of its history", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].totalUpdates = 12;
    renderCoordinator("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    expect(screen.getByText("Showing the 2 most recent updates of 12 logged.")).toBeInTheDocument();
    // A genuinely complete history carries no note.
    expect(screen.queryByText(/most recent updates of 2 logged/)).not.toBeInTheDocument();
  });

  it("fetches focus drilldowns from the server so contents match the chapter-wide counts", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    // A case beyond the loaded queue page: only the server-filtered drilldown
    // can know about it.
    const beyond = { ...JSON.parse(JSON.stringify(seed.cases[0])), id: "beyond-1", reference: "G-7777", memberName: "Farah Deep", memberInitials: "FD" };
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(async () => ({ cases: [beyond], nextCursor: null })),
    };
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: /Due this week/ }));
    const breakdown = screen.getByRole("region", { name: "Due-this-week breakdown" });
    const mini = await within(breakdown).findByRole("button", { name: /Farah Deep/ });
    expect(api.loadCases).toHaveBeenCalledWith({ focus: "due", limit: 30 });
    expect(api.loadCases).not.toHaveBeenCalledWith(expect.objectContaining({ focus: "arbitration" }));
    // Opening a case that lives beyond the loaded queue merges it in and
    // expands it — it must not vanish.
    fireEvent.click(mini);
    const row = [...container.querySelectorAll(".gq-row__btn")].find((btn) => btn.textContent.includes("Farah Deep"));
    expect(row).toHaveAttribute("aria-expanded", "true");
  });

  it("walks the chapter with the keyset cursor when the local queue is exhausted", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const template = seed.cases[0];
    seed.cases = Array.from({ length: 30 }, (_, index) => ({
      ...JSON.parse(JSON.stringify(template)),
      id: `bulk-${index}`,
      reference: `G-9${String(index).padStart(3, "0")}`,
      memberName: `Issue Worker ${index}`,
    }));
    seed.nextCursor = { deadline: "2026-07-24", id: "bulk-29" };
    const nextPage = [{ ...JSON.parse(JSON.stringify(template)), id: "srv-1", reference: "G-9500", memberName: "Server Page Member" }];
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(async () => ({ cases: nextPage, nextCursor: null })),
    };
    const { container } = renderCoordinator("en", { api });
    await screen.findByText("Issue Worker 0");
    // The cursor lands one commit after the desk (effect-seeded), so the
    // controls must be awaited, not queried synchronously. The chapter-wide
    // notice and the queue-local control have distinct accessible names.
    expect(await screen.findByRole("complementary", { name: "More issues available" }))
      .toHaveTextContent("Showing 30 loaded issues.");
    expect(screen.getByRole("button", { name: "Load the next page" })).toBeInTheDocument();
    const more = await screen.findByRole("button", { name: "Load more issues" });
    fireEvent.click(more);
    expect(api.loadCases).toHaveBeenCalledWith({ focus: "all", cursor: { deadline: "2026-07-24", id: "bulk-29" } });
    expect(await screen.findByText("Server Page Member")).toBeInTheDocument();
    // The appended page fits the widened window and the cursor is spent.
    expect(container.querySelector(".gq-cases .gq-more")).toBeNull();
  });

  it("does not advance the queue window when load-more fails", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const template = seed.cases[0];
    seed.cases = Array.from({ length: 30 }, (_, index) => ({
      ...JSON.parse(JSON.stringify(template)),
      id: `bulk-${index}`,
      reference: `G-9${String(index).padStart(3, "0")}`,
      memberName: `Issue Worker ${index}`,
    }));
    seed.nextCursor = { deadline: "2026-07-24", id: "bulk-29" };
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(async () => { throw new Error("chapter page unavailable"); }),
    };
    const { container } = renderCoordinator("en", { api });
    await screen.findByText("Issue Worker 0");
    const more = await screen.findByRole("button", { name: "Load more issues" });
    fireEvent.click(more);
    await waitFor(() => expect(api.loadCases).toHaveBeenCalledWith({ focus: "all", cursor: { deadline: "2026-07-24", id: "bulk-29" } }));
    await waitFor(() => expect(api.loadCases).toHaveBeenCalledTimes(1));
    // Retry appears only after the rejected page request settles. Read the
    // parity key then, with no fallback: unwritten stays undefined, and any
    // stored count, including the page size, fails.
    expect(await screen.findByRole("button", { name: "Try loading again" })).toBeInTheDocument();
    expect(deviceParityValue("coordinator.visibleCount")).toBeUndefined();
    expect(container.querySelectorAll(".gq-row")).toHaveLength(30);
    expect(screen.getByRole("button", { name: "Load more issues" })).toBeInTheDocument();
  });

  // #13918: the breakdown the Resolution rate tile opens states
  // the tile's own period, rate and counts, never the all-time read's.
  it("states the tile's own period, rate and counts inside the resolution-rate breakdown", async () => {
    renderCoordinator();
    fireEvent.click(await screen.findByRole("button", { name: /Resolution rate/ }));
    const breakdown = await screen.findByRole("region", { name: "Resolution context" });
    expect(within(breakdown).getByText("25%")).toBeInTheDocument();
    expect(within(breakdown).getByText("This month: 28 resolved out of 113, the issues resolved this month plus those still open at its end")).toBeInTheDocument();
    expect(within(breakdown).queryByText(/33%|2 resolved of 6/)).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Show by" })).getByRole("button", { name: "Week" }));
    expect(await within(breakdown).findByText(/^This week: 28 resolved out of 113/)).toBeInTheDocument();
  });

  it.each([
    ["small_group", "Hidden", "Hidden to protect a small group."],
    ["history_unavailable", "History unavailable", "The records do not go back to this period."],
  ])("says why the period's resolution basis is withheld (%s)", async (reason, rate, basis) => {
    const trends = demoDeskTrends("coordinator", "month");
    const withheld = { ...trends, figures: { ...trends.figures,
      resolved: { ...trends.figures.resolved, history: [...trends.figures.resolved.history.slice(0, -1), null], reasons: [...(trends.figures.resolved.reasons ?? trends.figures.resolved.history.map(() => null)).slice(0, -1), reason] },
      resolutionRate: { ...trends.figures.resolutionRate, history: [...trends.figures.resolutionRate.history.slice(0, -1), null], reasons: [...(trends.figures.resolutionRate.reasons ?? trends.figures.resolutionRate.history.map(() => null)).slice(0, -1), reason] },
    } };
    renderCoordinator("en", { api: {
      loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.coordinatorDesk))),
      loadTrends: vi.fn(async () => withheld),
    } });
    fireEvent.click(await screen.findByRole("button", { name: /Resolution rate/ }));
    const breakdown = await screen.findByRole("region", { name: "Resolution context" });
    expect(await within(breakdown).findByText(basis)).toBeInTheDocument();
    expect(within(breakdown).getByText(rate)).toBeInTheDocument();
    expect(within(breakdown).queryByText(/\d+%/)).toBeNull();
  });

  // Step values no longer reach any coordinator surface, in either language:
  // not the queue, the docket, the deadline card, the case facts, the
  // timeline or the outreach cards.
  it.each([
    ["en", "Step 2", "Intake"],
    ["es", "Paso 2", "Admisión"],
  ])("shows no grievance step on any %s coordinator surface", async (lang, stepTwo, intake) => {
    const seed = legacyDesk();
    seed.cases[0].step = "Intake";
    seed.cases[1].step = "Step 2";
    const { container } = renderCoordinator(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    // The overview docket names the same issue; open the queue row.
    const row = (await screen.findAllByRole("button", { name: /Renata Cole/ })).find((button) => !button.classList.contains("gq-docket__case"));
    fireEvent.click(row);
    await waitFor(() => expect(container.querySelector(".gq-detail")).not.toBeNull());
    // A step reads as its own " · "-separated segment wherever it used to be
    // appended; free text that merely mentions a word (an update body) is not
    // a step.
    const stepValues = new Set(["Step 2", stepTwo, "Intake", intake, "Organizer follow-up", "Committee review", "Logged"]);
    const leaks = () => [...container.querySelectorAll("button, .gq-detail strong, .gq-docket__due, small, span")]
      .filter((node) => node.textContent.split(/\s*·\s*/).some((segment) => stepValues.has(segment.trim())) || /\b(Step 2|Paso 2)\b/.test(node.textContent));
    expect(leaks()).toEqual([]);
    for (const tab of within(screen.getByRole("navigation", { name: lang === "es" ? "Vistas del seguimiento de asuntos" : "Issue work views" })).getAllByRole("button")) {
      fireEvent.click(tab);
      expect(leaks()).toEqual([]);
    }
  });

  it("clears the search filter when a drilldown opens a filtered-out issue", async () => {
    const { container } = renderCoordinator();
    const input = await screen.findByRole("searchbox");
    fireEvent.change(input, { target: { value: "card talk" } });
    expect(screen.queryByText("Renata Cole")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Open issues/ }));
    const breakdown = screen.getByRole("region", { name: "Open-issue breakdown" });
    fireEvent.click(await within(breakdown).findByRole("button", { name: /Renata Cole/ }));
    // The breakdown closes, the filter clears, and the real queue row expands.
    expect(screen.queryByRole("region", { name: "Open-issue breakdown" })).not.toBeInTheDocument();
    const row = [...container.querySelectorAll(".gq-row__btn")].find((btn) => btn.textContent.includes("Renata Cole"));
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Issue facts")).toBeInTheDocument();
  });

  it("shows an inline error card with retry instead of blanking on load failure", async () => {
    const api = { loadDesk: vi.fn().mockRejectedValueOnce(new Error("Issue queue: permission denied")).mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.coordinatorDesk))) };
    renderCoordinator("en", { api });
    expect(await screen.findByText("Load failed")).toBeInTheDocument();
    expect(screen.queryByText("Issue queue: permission denied")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    // Poll the whole assertion: the recovered desk re-renders the queue rows
    // a beat after the first paint, and a node captured by a bare findBy can
    // detach before its expect runs.
    await waitFor(() => expect(screen.getByText("Renata Cole")).toBeInTheDocument());
  });

  it.each(["en", "es"])("reports a lost contact as saved and does not log it again, in %s", async (lang) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const stored = { id: "contact-1", type: "phone", direction: "outbound", summary: "Reviewed deadline", contactedAtValue: "2026-08-13T14:30:00+00:00" };
    seed.cases[0].loadContacts = vi.fn().mockResolvedValue([stored]);
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      updateCase: vi.fn(),
      logCaseContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    };
    const { container } = renderCoordinator(lang, { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    await within(detail).findByRole("region", { name: catalogue[lang]["coordinator.contactLog"] });
    fireEvent.change(within(detail).getByLabelText(catalogue[lang]["coordinator.contactWith"]), { target: { value: "management" } });
    fireEvent.change(within(detail).getByLabelText(catalogue[lang]["coordinator.contactTime"]), { target: { value: "2026-08-13T10:30" } });
    fireEvent.change(within(detail).getByLabelText(catalogue[lang]["coordinator.contactSummary"]), { target: { value: "Reviewed deadline" } });
    fireEvent.click(within(detail).getByRole("button", { name: catalogue[lang]["coordinator.logContact"] }));
    expect(await within(detail).findByText(catalogue[lang]["coordinator.writeSaved"])).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("button", { name: catalogue[lang]["coordinator.logContact"] }));
    await waitFor(() => expect(seed.cases[0].loadContacts).toHaveBeenCalled());
    expect(api.logCaseContact).toHaveBeenCalledOnce();
  });

  // #15869: the first press and its check both fail, then the connection is
  // back. The second press must send, not say Saved over an empty form.
  it.each(["en", "es"])("sends the contact again when the first press stored nothing, in %s", async (lang) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    let online = false;
    seed.cases[0].loadContacts = vi.fn(() => (online ? Promise.resolve([]) : Promise.reject(new TypeError("Failed to fetch"))));
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      updateCase: vi.fn(),
      logCaseContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    };
    const { container } = renderCoordinator(lang, { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    await within(detail).findByRole("region", { name: catalogue[lang]["coordinator.contactLog"] });
    fireEvent.change(within(detail).getByLabelText(catalogue[lang]["coordinator.contactWith"]), { target: { value: "management" } });
    fireEvent.change(within(detail).getByLabelText(catalogue[lang]["coordinator.contactTime"]), { target: { value: "2026-08-13T10:30" } });
    fireEvent.change(within(detail).getByLabelText(catalogue[lang]["coordinator.contactSummary"]), { target: { value: "Reviewed deadline" } });
    fireEvent.click(within(detail).getByRole("button", { name: catalogue[lang]["coordinator.logContact"] }));
    expect(await within(detail).findByText(catalogue[lang]["offline.unconfirmed"])).toBeInTheDocument();
    online = true;
    api.logCaseContact.mockResolvedValue({ id: "contact-2" });
    fireEvent.click(within(detail).getByRole("button", { name: catalogue[lang]["coordinator.logContact"] }));
    await waitFor(() => expect(api.logCaseContact).toHaveBeenCalledTimes(2));
    expect(within(detail).getByLabelText(catalogue[lang]["coordinator.contactSummary"]).value).toBe("");
  });

  it.each(["en", "es"])("sends the outcome again when the first press stored nothing, in %s", async (lang) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].updatedAt = "2026-12-08T12:00:00Z";
    // The page has shown that no outcome is stored; the connection goes after that (#16058).
    let online = true;
    seed.cases[0].loadOutcome = vi.fn(() => (online ? Promise.resolve(null) : Promise.reject(new TypeError("Failed to fetch"))));
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      updateCase: vi.fn(),
      readCaseChange: vi.fn(async () => ({ status: "active", updatedAt: seed.cases[0].updatedAt })),
      recordCaseOutcome: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    };
    const { container } = renderCoordinator(lang, { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    const outcomeForm = (await within(detail).findByRole("heading", { name: catalogue[lang]["coordinator.recordOutcome"] })).closest("form");
    const outcome = within(outcomeForm);
    fireEvent.change(outcome.getByLabelText(catalogue[lang]["coordinator.outcomeType"]), { target: { value: "settled" } });
    fireEvent.change(outcome.getByLabelText(catalogue[lang]["coordinator.outcomeSummary"]), { target: { value: "Settled with back pay" } });
    fireEvent.click(outcome.getByRole("checkbox"));
    online = false;
    fireEvent.click(within(detail).getByRole("button", { name: catalogue[lang]["coordinator.recordOutcome"] }));
    expect(await within(detail).findByText(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"))).toBeInTheDocument();
    online = true;
    api.recordCaseOutcome.mockResolvedValue({ caseId: seed.cases[0].id, outcome: "settled", summary: "Settled with back pay" });
    fireEvent.click(within(detail).getByRole("button", { name: catalogue[lang]["coordinator.recordOutcome"] }));
    await waitFor(() => expect(api.recordCaseOutcome).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(outcomeForm.elements.summary).toHaveValue(""));
  });

  it.each(["en", "es"])("stops a second contact press when the check fails, in %s", async (lang) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].loadContacts = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      updateCase: vi.fn(),
      logCaseContact: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    };
    const { container } = renderCoordinator(lang, { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    await within(detail).findByRole("region", { name: catalogue[lang]["coordinator.contactLog"] });
    fireEvent.change(within(detail).getByLabelText(catalogue[lang]["coordinator.contactWith"]), { target: { value: "management" } });
    fireEvent.change(within(detail).getByLabelText(catalogue[lang]["coordinator.contactTime"]), { target: { value: "2026-08-13T10:30" } });
    fireEvent.change(within(detail).getByLabelText(catalogue[lang]["coordinator.contactSummary"]), { target: { value: "Reviewed deadline" } });
    fireEvent.click(within(detail).getByRole("button", { name: catalogue[lang]["coordinator.logContact"] }));
    expect(await within(detail).findByText(catalogue[lang]["offline.unconfirmed"])).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("button", { name: catalogue[lang]["coordinator.logContact"] }));
    await waitFor(() => expect(seed.cases[0].loadContacts).toHaveBeenCalled());
    expect(api.logCaseContact).toHaveBeenCalledOnce();
    expect(within(detail).getByText(catalogue[lang]["offline.unconfirmed"])).toBeInTheDocument();
  });

  it.each(["en", "es"])("keeps a lost outcome unconfirmed even when those words are already stored, in %s", async (lang) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].loadOutcome = vi.fn().mockResolvedValue({ kind: "upheld", summary: "Settlement signed" });
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      updateCase: vi.fn(),
      recordCaseOutcome: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    };
    const { container } = renderCoordinator(lang, { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    await within(container).findByText(catalogue[lang]["coordinator.outcomeRecorded"]);
    const form = container.querySelector(".gq-write__form--outcome");
    fireEvent.change(form.querySelector("textarea"), { target: { value: "Settlement signed" } });
    fireEvent.click(form.querySelector("input[type=checkbox]"));
    fireEvent.submit(form);
    expect(await within(container).findByText(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"))).toBeVisible();
    expect(form.elements.summary).toHaveValue("Settlement signed");
    expect(within(container).queryByText(catalogue[lang]["coordinator.writeSaved"])).toBeNull();
    expect(api.recordCaseOutcome).toHaveBeenCalledOnce();
    expect(seed.cases[0].loadOutcome).toHaveBeenCalled();
  });

  it("writes case facts, notes, contact, outcome, and document actions through the scoped API", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].files = [{ id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 }];
    let openerWhenRequested;
    const popup = { location: "", opener: window, close: vi.fn() };
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([]),
      updateCase: vi.fn().mockResolvedValue({}),
      addCaseNote: vi.fn().mockResolvedValue({}),
      logCaseContact: vi.fn().mockResolvedValue({}),
      recordCaseOutcome: vi.fn().mockResolvedValue({ caseId: seed.cases[0].id, outcome: "upheld", summary: "Settlement signed" }),
      addCaseFile: vi.fn().mockResolvedValue({}),
      openCaseFile: vi.fn().mockImplementation(() => {
        openerWhenRequested = popup.opener;
        return Promise.resolve(new Blob(["%PDF"]));
      }),
      removeCaseFile: vi.fn().mockResolvedValue({}),
    };
    vi.spyOn(window, "open").mockImplementation(() => popup);
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");

    fireEvent.change(within(detail).getByLabelText("Reason for change"), { target: { value: "Member update" } });
    fireEvent.change(container.querySelector(".gq-write__form select[name=status]"), { target: { value: "pending" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.updateCase).toHaveBeenCalledWith(seed.cases[0].id, expect.objectContaining({ reason: "Member update" })));

    fireEvent.change(within(detail).getByLabelText("Issue note"), { target: { value: "Called member" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Add issue note" }));
    await waitFor(() => expect(api.addCaseNote).toHaveBeenCalledWith(seed.cases[0].id, "Called member", expect.any(String)));

    fireEvent.change(within(detail).getByLabelText("With whom"), { target: { value: "management" } });
    fireEvent.change(within(detail).getByLabelText("Contacted at"), { target: { value: "2026-08-13T10:30" } });
    fireEvent.change(within(detail).getByLabelText("Contact summary"), { target: { value: "Reviewed deadline" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Log contact" }));
    await waitFor(() => expect(api.logCaseContact).toHaveBeenCalledWith(seed.cases[0].id, expect.objectContaining({ summary: "Reviewed deadline" })));

    fireEvent.change(within(detail).getByLabelText("Outcome summary"), { target: { value: "Settlement signed" } });
    // #7195: the coordinator is told the member will read what they record.
    expect(within(detail).getByLabelText("I confirm this outcome will resolve the issue. The worker will see the outcome and summary.")).toBeInTheDocument();
    fireEvent.click(within(detail).getByLabelText(/I confirm/));
    fireEvent.click(within(detail).getByRole("button", { name: "Record outcome" }));
    await waitFor(() => expect(api.recordCaseOutcome).toHaveBeenCalledWith(seed.cases[0].id, expect.objectContaining({ summary: "Settlement signed" })));

    const upload = within(detail).getByLabelText("Add a document");
    const file = new File(["case note"], "case-note.txt", { type: "text/plain" });
    fireEvent.change(upload, { target: { files: [file] } });
    await confirmEvidenceUpload();
    await waitFor(() => expect(api.addCaseFile).toHaveBeenCalledWith(seed.cases[0].id, file, { onPhase: expect.any(Function) }));
    // A pending control stays enabled (record 8435): wait for its busy state to clear.
    await waitFor(() => { const button = within(detail).getByRole("button", { name: /^Open(?:: |$)/ }); expect(button).toBeEnabled(); expect(button).not.toHaveAttribute("aria-disabled"); });
    fireEvent.click(within(detail).getByRole("button", { name: /^Open(?:: |$)/ }));
    // The placeholder tab opens synchronously on the click, before the signed
    // URL resolves, so Safari/iOS keeps the tap's transient user activation.
    await waitFor(() => expect(window.open).toHaveBeenCalledWith("", "_blank"));
    expect(openerWhenRequested).toBeNull();
    expect(popup.opener).toBeNull();
    await waitFor(() => expect(popup.location).toBe("blob:coordinator-file"));
    fireEvent.click(within(detail).getByRole("button", { name: /^Remove(?:: |$)/ }));
    await waitFor(() => expect(api.removeCaseFile).toHaveBeenCalledWith(seed.cases[0].files[0]));
    window.open.mockRestore();
  });

  // Found on the walk of the grievance journeys, December 24, 2026: the outcome
  // closes the case, the queue drops its row, and the Saved line went with it.
  it.each([
    ["en", "outcome", /is saved and closed\. It is no longer in Active issues\. This page can’t say who was told\. Tell the worker and the committee member yourself\.$/], ["es", "outcome", /se guardó y quedó cerrado\. Ya no aparece en Asuntos activos\. Esta página no puede decir quién recibió un aviso\. Avisa tú al trabajador y a su miembro del comité\.$/], ["en", "note", null],
  ])("says that a case it closed was saved, and nothing of the kind for a note (%s, %s)", async (lang, write, words) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const without = { ...seed, cases: seed.cases.slice(1) };
    const loadDesk = vi.fn().mockResolvedValueOnce(seed).mockResolvedValue(without);
    const onNotice = vi.fn();
    const { container } = renderCoordinator(lang, { onNotice, api: { loadDesk, loadCases: vi.fn(), updateCase: vi.fn().mockResolvedValue({}), addCaseNote: vi.fn().mockResolvedValue({}), recordCaseOutcome: vi.fn().mockResolvedValue({ caseId: seed.cases[0].id, outcome: "upheld", summary: "Settlement signed" }) } });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const form = write === "outcome" ? container.querySelector(".gq-write__form--outcome") : screen.getByLabelText("Issue note").closest("form");
    fireEvent.change(form.querySelector("textarea"), { target: { value: "Settlement signed" } });
    const confirm = form.querySelector("input[type=checkbox]");
    if (confirm) fireEvent.click(confirm);
    fireEvent.submit(form);
    await waitFor(() => expect(container.querySelector(".gq-write")).toBeNull());
    if (words) await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.stringMatching(words)));
    else expect(onNotice).not.toHaveBeenCalled();
    if (words) expect(onNotice.mock.lastCall[0]).toContain(seed.cases[0].reference);
  });

  it("keeps the line about a closed case away once the desk that sent it is no longer the one in use", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    let current = true, answer;
    const onNotice = vi.fn(), recordCaseOutcome = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    const { container } = renderCoordinator("en", { onNotice, caseIntakeScope: { generation: 1, isScopeCurrent: () => current, retainedDraft: null }, api: { loadDesk: vi.fn().mockResolvedValue(seed), loadCases: vi.fn(), updateCase: vi.fn(), recordCaseOutcome } });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const form = container.querySelector(".gq-write__form--outcome");
    fireEvent.change(form.querySelector("textarea"), { target: { value: "Settlement signed" } });
    fireEvent.click(form.querySelector("input[type=checkbox]"));
    fireEvent.submit(form);
    await waitFor(() => expect(recordCaseOutcome).toHaveBeenCalledOnce());
    current = false;
    await act(async () => { answer({ caseId: seed.cases[0].id, outcome: "upheld", summary: "Settlement signed" }); });
    await waitFor(() => expect(screen.queryByText("Settlement signed")).toBeNull());
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("closes the placeholder tab and surfaces the inline error when the signed URL fails", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].files = [{ id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 }];
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([]),
      openCaseFile: vi.fn().mockRejectedValue(new Error("Signed URL expired")),
    };
    const popup = { location: "", close: vi.fn() };
    vi.spyOn(window, "open").mockImplementation(() => popup);
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");

    fireEvent.click(within(detail).getByRole("button", { name: /^Open(?:: |$)/ }));

    expect(await within(detail).findByRole("alert")).toHaveTextContent(catalogue.en["cases.fileFailed"]);
    expect(popup.close).toHaveBeenCalledTimes(1);
    expect(popup.location).toBe("");
    window.open.mockRestore();
  });

  it("surfaces the inline error without calling the API when the browser blocks the popup", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].files = [{ id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 }];
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([]),
      openCaseFile: vi.fn().mockResolvedValue(new Blob(["%PDF"])),
    };
    vi.spyOn(window, "open").mockImplementation(() => null);
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");

    fireEvent.click(within(detail).getByRole("button", { name: /^Open(?:: |$)/ }));

    expect(await within(detail).findByRole("alert")).toHaveTextContent("Allow pop-ups for this site to open the document.");
    expect(api.openCaseFile).not.toHaveBeenCalled();
    window.open.mockRestore();
  });

  // SOL-20260813-07: the coordinator is authorized to read the President's
  // review record but had no surface for it. The line is attribution from real
  // loader data — never a placeholder, and never a "not reviewed" claim.
  describe("President review attribution", () => {
    async function openDetail(seed, lang = "en") {
      const { container } = renderCoordinator(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
      await screen.findByRole("button", { name: caseListOpenerName(seed.cases[0]) });
      fireEvent.click([...container.querySelectorAll(".gq-row__btn")][0]);
      return container;
    }

    it("renders the reviewer and date from the case's review record", async () => {
      const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
      seed.cases = [{
        ...seed.cases[0],
        review: { reviewerName: "Taylor Morgan", reviewedAt: "2026-07-23T15:00:00Z" },
      }];
      const container = await openDetail(seed);
      const note = container.querySelector(".gq-review-note");
      expect(note).not.toBeNull();
      expect(note.textContent).toBe("Reviewed by President Taylor Morgan · Jul 23");
      // It belongs to the facts panel, not floating loose in the detail.
      expect(note.closest(".gq-panel")).not.toBeNull();
    });

    it("renders nothing at all when the case carries no review", async () => {
      const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
      seed.cases = [{ ...seed.cases[0], review: null }];
      const container = await openDetail(seed);
      expect(container.querySelector(".gq-review-note")).toBeNull();
      expect(screen.queryByText(/Reviewed by President/)).toBeNull();
    });

    it("localizes the attribution copy in Spanish", async () => {
      const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
      seed.cases = [{
        ...seed.cases[0],
        review: { reviewerName: "Taylor Morgan", reviewedAt: "2026-07-23T15:00:00Z" },
      }];
      const container = await openDetail(seed, "es");
      expect(container.querySelector(".gq-review-note").textContent)
        .toBe("Revisado por la Presidencia: Taylor Morgan · 23 jul");
    });
  });

  it.each([
    ["en", "Open issues in your queue", "Open issues and issues due this week cover your issue queue, including shared issues."],
    ["es", "Asuntos abiertos en tu cola", "Los asuntos abiertos y los que vencen esta semana corresponden a tu Cola de asuntos, incluidos los compartidos contigo."],
  ])("names the count population in %s", async (lang, metric, scope) => {
    renderCoordinator(lang);
    expect(await screen.findByRole("button", { name: new RegExp(`^${metric}`) })).toBeVisible();
    expect(screen.getByText(scope, { exact: false })).toBeVisible();
  });

  it.each([
    ["en", "Jun 18, 2026, 11:00 AM EDT"],
    ["es", "18 jun 2026, 11:00 a. m. EDT"],
  ])("keeps case update times on Eastern with the zone and year while group zones are held in %s", async (lang, updated) => {
    renderCoordinator(lang, { data: { member: { initials: "JP", chapterId: "tamarack" } } });
    await screen.findByRole("region", { name: catalogue[lang]["coordinator.deadlinesTitle"] });
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${catalogue[lang]["coordinator.viewTimeline"]}`) }));
    const timeline = screen.getByRole("region", { name: catalogue[lang]["coordinator.practicalTimelineTitle"] });
    expect(timeline).toHaveTextContent(updated);
  });
});

// UX-UG-CASE-LIST-FACET-COUNTS-LOADED-WINDOW-20260917. The window
// qualifier is only honest if it is on the FIRST list the coordinator sees.
// The queue's cursor arrives with the desk payload and the rows it describes
// are painted in that same commit, so the cursor must reach the list before
// the browser paints — otherwise a deep link lands on bare counts that look
// like chapter totals and correct themselves a frame later, which is the
// misreading this record exists to remove.
describe("coordinator queue window qualifier", () => {
  afterEach(() => window.history.replaceState({}, "", "/m/coordinator"));

  function caseTypeOptions() {
    return [...screen.getByLabelText("Issue type").options].map((option) => option.textContent);
  }

  function withCursor(cursor) {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    return {
      loadDesk: vi.fn().mockResolvedValue({ ...seed, nextCursor: cursor }),
      loadCases: vi.fn().mockResolvedValue({ cases: [], nextCursor: null }),
    };
  }

  it("qualifies the facet counts on the first painted queue when the chapter continues past it", async () => {
    renderCoordinator("en", { api: withCursor("cursor-1") });
    await screen.findByRole("button", { name: renataCaseName });
    expect(caseTypeOptions().length).toBeGreaterThan(1);
    expect(caseTypeOptions().slice(1).every((label) => /\(\d+ in the loaded window\)$/.test(label))).toBe(true);
  });

  // A pasted ?step= link from before the removal neither filters the queue nor
  // brings back a step facet; the remaining facet counts are still qualified.
  it("ignores a ?step= deep link and offers no step facet on the first paint", async () => {
    window.history.replaceState({}, "", "/m/coordinator?step=Step%204");
    const { container } = renderCoordinator("en", { api: withCursor("cursor-1") });
    await screen.findByRole("button", { name: renataCaseName });
    expect(screen.queryByLabelText("Step")).not.toBeInTheDocument();
    expect(container.querySelector("#case-list-facet-step")).toBeNull();
    expect(container.querySelectorAll(".gq-row__btn")).toHaveLength(4);
    expect(caseTypeOptions().slice(1).every((label) => /\(\d+ in the loaded window\)$/.test(label))).toBe(true);
  });

  it("leaves the counts unqualified when the desk is the whole campaign", async () => {
    renderCoordinator("en", { api: withCursor(null) });
    await screen.findByRole("button", { name: renataCaseName });
    expect(caseTypeOptions().length).toBeGreaterThan(1);
    expect(caseTypeOptions().some((label) => /loaded window/.test(label))).toBe(false);
  });

  // BUG-UG-COORDINATOR-DEADLINES-SHOWS-A-RAW-TEXT-KEY-AND-HIDES-OVERDUE-20261122
  // (#9512, B-49): the deadlines card printed its own text key when the chapter
  // continued past the loaded cases.
  it.each([
    ["en", "Upcoming deadlines", /Deadlines shown: \d+\. Issues loaded: (\d+)\. Issues not yet loaded are not included\./],
    ["es", "Próximos plazos", /Plazos mostrados: \d+\. Asuntos cargados: (\d+)\. No se incluyen los asuntos que aún no se han cargado\./],
  ])("says in words (%s) what the deadlines card counts when the chapter continues past the loaded issues", async (lang, title, sentence) => {
    renderCoordinator(lang, { api: withCursor("cursor-1") });
    const card = await screen.findByRole("region", { name: title });
    expect(card).not.toHaveTextContent("coordinator.deadlinesSliceSub");
    const loaded = card.textContent.match(sentence);
    expect(loaded, card.textContent).not.toBeNull();
    expect(Number(loaded[1])).toBe(fallbackData.coordinatorDesk.cases.length);
  });
});

// Lane 5.6 (#2115): the note box becomes a mention composer only when the
// scoped API can both name the audience and post mentions. These cover the
// audience load, its failure fallback, and the composer's submit path, which
// the write-panel test above never reaches because it exercises addCaseNote.
function mentionApi(seed, loadMentionCandidates) {
  return {
    loadDesk: vi.fn().mockResolvedValue(seed),
    loadCases: vi.fn(),
    loadAssignmentCandidates: vi.fn().mockResolvedValue([]),
    updateCase: vi.fn().mockResolvedValue({}),
    addCaseNote: vi.fn().mockResolvedValue({}),
    addCaseNoteWithMentions: vi.fn().mockResolvedValue({}),
    loadMentionCandidates,
    logCaseContact: vi.fn().mockResolvedValue({}),
    recordCaseOutcome: vi.fn().mockResolvedValue({}),
  };
}

describe("coordinator case note mentions", () => {
  it.each(["resolved", "rejected"])("ignores a %s audience request from the previously selected issue", async (outcome) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    let resolvePrevious;
    let rejectPrevious;
    const api = mentionApi(seed, vi.fn()
      .mockImplementationOnce(() => new Promise((resolve, reject) => { resolvePrevious = resolve; rejectPrevious = reject; }))
      .mockResolvedValueOnce([{ userId: "u-ben", fullName: "Ben Cho" }]));
    const { container } = renderCoordinator("en", { api });
    // The overview docket names the same issues; open the queue rows.
    const queueRow = (buttons) => buttons.find((button) => !button.classList.contains("gq-docket__case"));
    fireEvent.click(queueRow(await screen.findAllByRole("button", { name: new RegExp(seed.cases[0].reference) })));
    await waitFor(() => expect(api.loadMentionCandidates).toHaveBeenCalledWith(seed.cases[0].id));
    fireEvent.click(queueRow(screen.getAllByRole("button", { name: new RegExp(seed.cases[1].reference) })));
    await waitFor(() => expect(api.loadMentionCandidates).toHaveBeenCalledWith(seed.cases[1].id));
    const detail = within(container.querySelector(".gq-detail"));
    const note = detail.getByLabelText("Issue note");
    fireEvent.change(note, { target: { value: "Private B note for @Be" } });
    expect(await detail.findByRole("option", { name: "@Ben Cho" })).toBeInTheDocument();
    await act(async () => {
      if (outcome === "resolved") resolvePrevious([{ userId: "u-dana", fullName: "Dana Reyes" }]);
      else rejectPrevious(new Error("Previous case audience unavailable"));
    });
    expect(note).toHaveValue("Private B note for @Be");
    expect(detail.getByRole("option", { name: "@Ben Cho" })).toBeInTheDocument();
    expect(detail.queryByText(catalogue.en["coordinator.mentionsUnavailable"])).toBeNull();
    fireEvent.submit(note.closest("form"));
    await waitFor(() => expect(api.addCaseNoteWithMentions).toHaveBeenCalledWith(seed.cases[1].id, "Private B note for @Be", [], expect.any(String)));
  });


  it("loads the case's mention audience and posts the note with the ids it names", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const api = mentionApi(seed, vi.fn().mockResolvedValue([
      { userId: "u-dana", fullName: "Dana Reyes" },
      { userId: "u-ben", fullName: "Ben Cho" },
    ]));
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    await waitFor(() => expect(api.loadMentionCandidates).toHaveBeenCalledWith(seed.cases[0].id));

    fireEvent.change(within(detail).getByLabelText("Issue note"), { target: { value: "Handed to @Dana Reyes for the hearing" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Add issue note" }));
    await waitFor(() => expect(api.addCaseNoteWithMentions)
      .toHaveBeenCalledWith(seed.cases[0].id, "Handed to @Dana Reyes for the hearing", ["u-dana"], expect.any(String)));
    // The mention path replaces the plain note write; it never double-posts.
    expect(api.addCaseNote).not.toHaveBeenCalled();
    // A saved note refreshes the desk so the timeline shows it.
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    expect(await within(detail).findByText(catalogue.en["coordinator.writeSaved"])).toHaveAttribute("role", "status");
  });

  it("names the failed mention load and still posts the note without notifying anyone", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const api = mentionApi(seed, vi.fn().mockRejectedValue(new Error("audience unavailable")));
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    await waitFor(() => expect(api.loadMentionCandidates).toHaveBeenCalledWith(seed.cases[0].id));

    const unavailable = await within(detail).findByText(catalogue.en["coordinator.mentionsUnavailable"]);
    expect(unavailable).toHaveAttribute("role", "status");
    const note = within(detail).getByLabelText("Issue note");
    expect(note).toBeTruthy();
    fireEvent.change(note, { target: { value: "Waiting on @Dana Reyes" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Add issue note" }));
    await waitFor(() => expect(api.addCaseNoteWithMentions).toHaveBeenCalledWith(seed.cases[0].id, "Waiting on @Dana Reyes", [], expect.any(String)));
    expect(api.addCaseNote).not.toHaveBeenCalled();
    expect(await within(detail).findByText(catalogue.en["coordinator.writeSaved"])).toHaveAttribute("role", "status");
    expect(within(detail).getByText(catalogue.en["coordinator.mentionsUnavailable"])).toHaveAttribute("role", "status");
  });

  it("does not claim mentions are unavailable when the audience loads empty", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const api = mentionApi(seed, vi.fn().mockResolvedValue([]));
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    await waitFor(() => expect(api.loadMentionCandidates).toHaveBeenCalledWith(seed.cases[0].id));

    expect(within(detail).queryByText(catalogue.en["coordinator.mentionsUnavailable"])).toBeNull();
    expect(within(detail).getByLabelText("Issue note")).toBeTruthy();
    fireEvent.change(within(detail).getByLabelText("Issue note"), { target: { value: "Filed without a mention" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Add issue note" }));
    await waitFor(() => expect(api.addCaseNoteWithMentions).toHaveBeenCalledWith(seed.cases[0].id, "Filed without a mention", [], expect.any(String)));
    expect(await within(detail).findByText(catalogue.en["coordinator.writeSaved"])).toHaveAttribute("role", "status");
    expect(within(detail).queryByText(catalogue.en["coordinator.mentionsUnavailable"])).toBeNull();
  });

  it("keeps a half-typed note after the mention audience load fails", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    let rejectLoad;
    const api = mentionApi(seed, vi.fn(() => new Promise((_, reject) => { rejectLoad = reject; })));
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    const note = await within(detail).findByLabelText("Issue note");
    fireEvent.change(note, { target: { value: "@Ana please follow up" } });
    expect(note).toHaveValue("@Ana please follow up");
    rejectLoad(new Error("audience unavailable"));
    expect(await within(detail).findByText(catalogue.en["coordinator.mentionsUnavailable"])).toHaveAttribute("role", "status");
    expect(within(detail).getByLabelText("Issue note")).toHaveValue("@Ana please follow up");
  });

  it("carries the mentions-unavailable copy in English and Spanish", () => {
    expect(catalogue.en["coordinator.mentionsUnavailable"]).toMatch(/mentions are unavailable/i);
    expect(catalogue.en["coordinator.mentionsUnavailable"]).toMatch(/without notifying anyone/i);
    expect(catalogue.es["coordinator.mentionsUnavailable"]).toMatch(/menciones no están disponibles/i);
    expect(catalogue.es["coordinator.mentionsUnavailable"]).toMatch(/sin notificar/i);
  });
});

const caseWritePayload = {
  scope: { id: "case-1", organization_id: "org-a", chapter_id: "ch-1", step: "Intake", status: "active", is_restricted: false },
  strength: [],
  deadlines: [],
  checklists: [],
  transitions: [],
  alerts: [],
  management: [],
  retaliation: [],
  links: [],
  reminders: [],
};

it("leaves the issue's stored step key out of the saved handoff", async () => {
  const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
  const item = seed.cases[0];
  item.step = "informal-review";
  const api = {
    loadDesk: vi.fn().mockResolvedValue(seed),
    loadCaseworkCase: vi.fn().mockResolvedValue({ ...caseWritePayload, scope: { ...caseWritePayload.scope, step: item.step } }),
    updateCase: vi.fn().mockResolvedValue({}),
    addCaseNote: vi.fn().mockResolvedValue({}),
  };
  const { container } = renderCoordinator("en", { api });
  fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
  const detail = within(container.querySelector(".gq-detail"));
  await detail.findByRole("tablist", { name: "Issue tools sections" });
  fireEvent.click(detail.getByRole("button", { name: "Insert template" }));
  fireEvent.click(detail.getByRole("button", { name: "Handoff summary" }));
  fireEvent.click(detail.getByRole("button", { name: "Add issue note" }));

  await waitFor(() => expect(api.addCaseNote).toHaveBeenCalledTimes(1));
  const [caseId, body] = api.addCaseNote.mock.calls[0];
  expect(caseId).toBe(item.id);
  expect(body).not.toContain(item.step);
  expect(body).not.toContain("Current step:");
});

describe("coordinator case-tools writes and the access history", () => {
  // #14598: the write records the member's updated_case entry in its own
  // transaction; the desk shows its saved notice, rereads and sends nothing.
  it("keeps the saved notice and sends no updated_case after a case-tools write", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].subjectUserId = "member-renata";
    const actor = { userId: "coordinator-jordan", selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" };
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      recordAccess: vi.fn(async (_actor, event) => ({ ok: event.action === "viewed_case" })),
      loadCaseworkCase: vi.fn().mockResolvedValue(caseWritePayload),
      createCaseDeadline: vi.fn().mockResolvedValue({}),
    };
    // #14158: a write here, a restriction too, can end an open offer between Stewards: the offer is read again.
    const rpc = vi.fn(async () => ({ data: null, error: { code: "PGRST202", message: "not found" } }));
    const handoffReads = () => rpc.mock.calls.filter(([name]) => name === "get_case_handoff").length;
    renderCoordinator("en", { api, accessActor: actor, payProofClient: { rpc } });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    expect(await screen.findByText("Issue tools")).toBeInTheDocument();

    await openCaseToolsTab("steps");
    const deadline = screen.getByRole("heading", { name: "Deadline center" }).closest("article");
    openCaseToolsForm("New deadline", deadline);
    fireEvent.change(within(deadline).getByLabelText("Deadline label"), { target: { value: "Arbitration filing" } });
    fireEvent.change(within(deadline).getByLabelText("Due date and time"), { target: { value: "2026-09-10T12:00" } });
    fireEvent.click(within(deadline).getByRole("button", { name: "Add deadline" }));

    const deskReads = api.loadDesk.mock.calls.length;
    const offersRead = handoffReads();
    expect(offersRead).toBeGreaterThan(0);
    await waitFor(() => expect(api.createCaseDeadline).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Issue tools updated.")).toBeInTheDocument();
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(deskReads));
    await waitFor(() => expect(handoffReads()).toBeGreaterThan(offersRead));
    expect(api.recordAccess.mock.calls.filter(([, event]) => event.action === "updated_case")).toEqual([]);
  });

  it("keeps a typed mentioned note and shows catalogue mention-failure copy when the write is refused", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const api = mentionApi(seed, vi.fn().mockResolvedValue([
      { userId: "u-dana", fullName: "Dana Reyes" },
    ]));
    api.addCaseNoteWithMentions = vi.fn().mockRejectedValue(new MemberApiError("Add mentioned case note", {
      message: "new row violates row-level security policy for table member_case_notes",
    }));
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    await waitFor(() => expect(api.loadMentionCandidates).toHaveBeenCalledWith(seed.cases[0].id));

    const box = within(detail).getByLabelText("Issue note");
    fireEvent.change(box, { target: { value: "Handed to Dana for the hearing" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Add issue note" }));
    const alert = await within(detail).findByRole("alert");
    expect(alert).toHaveTextContent(catalogue.en["caseMentions.failed"]);
    expect(alert.textContent).not.toMatch(/Add mentioned case note|row-level security|member_case_notes/);
    expect(box).toHaveValue("Handed to Dana for the hearing");
  });
});

describe("coordinator write-panel catalogue copy", () => {
  it("shows catalogue write-failure copy for a refused update, note, contact and outcome", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([]),
      updateCase: vi.fn().mockRejectedValue(new MemberApiError("Update coordinator case", { message: "deadline may only be extended" })),
      addCaseNote: vi.fn().mockRejectedValue(new MemberApiError("Add coordinator case note", { message: "new row violates row-level security policy" })),
      logCaseContact: vi.fn().mockRejectedValue(new MemberApiError("Log coordinator case contact", { message: "permission denied" })),
      recordCaseOutcome: vi.fn().mockRejectedValue(new MemberApiError("Record coordinator case outcome", { message: "check constraint" })),
    };
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    const expected = catalogue.en["coordinator.writeFailed"];

    fireEvent.change(within(detail).getByLabelText("Reason for change"), { target: { value: "Member update" } });
    fireEvent.change(container.querySelector(".gq-write__form select[name=status]"), { target: { value: "pending" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Save changes" }));
    // An error without a code may come from in between: the change may be stored (#16739).
    expect(await within(detail).findByRole("alert")).toHaveTextContent(sharedEditText("en", "caseReplyLost"));
    expect(within(detail).getByRole("alert").textContent).not.toMatch(/Update coordinator issue|deadline may only be extended/);

    fireEvent.change(within(detail).getByLabelText("Issue note"), { target: { value: "Called member" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Add issue note" }));
    await waitFor(() => expect(api.addCaseNote).toHaveBeenCalled());
    expect(within(detail).getByRole("alert")).toHaveTextContent(expected);
    expect(within(detail).getByRole("alert").textContent).not.toMatch(/Add coordinator case note|row-level security/);

    fireEvent.change(within(detail).getByLabelText("With whom"), { target: { value: "management" } });
    fireEvent.change(within(detail).getByLabelText("Contacted at"), { target: { value: "2026-08-13T10:30" } });
    fireEvent.change(within(detail).getByLabelText("Contact summary"), { target: { value: "Reviewed deadline" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Log contact" }));
    await waitFor(() => expect(api.logCaseContact).toHaveBeenCalled());
    // A MemberApiError with no code may have reached the server (#15869): the
    // contact is read back, and the line asks the person to check first.
    expect(within(detail).getByRole("alert")).toHaveTextContent(catalogue.en["offline.unconfirmed"]);
    expect(within(detail).getByRole("alert").textContent).not.toMatch(/Log coordinator case contact|permission denied/);

    fireEvent.change(within(detail).getByLabelText("Outcome summary"), { target: { value: "Settlement signed" } });
    fireEvent.click(within(detail).getByLabelText(/I confirm/));
    fireEvent.click(within(detail).getByRole("button", { name: "Record outcome" }));
    await waitFor(() => expect(api.recordCaseOutcome).toHaveBeenCalled());
    expect(within(detail).getByRole("alert")).toHaveTextContent(coordinatorOutcomeT("en", "coordinatorOutcome.unconfirmed"));
    expect(within(detail).getByRole("alert").textContent).not.toMatch(/Record coordinator case outcome|check constraint/);
  });

  it("shows Spanish write-failure copy for a deadline-shortening refusal and never the English server sentence", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([]),
      updateCase: vi.fn().mockRejectedValue(new MemberApiError("Update coordinator case", { message: "deadline may only be extended" })),
    };
    const { container } = renderCoordinator("es", { api });
    fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(seed.cases[0]) }));
    const detail = container.querySelector(".gq-detail");
    fireEvent.change(within(detail).getByLabelText("Motivo del cambio"), { target: { value: "Acortar plazo" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Guardar cambios" }));
    const alert = await within(detail).findByRole("alert");
    expect(alert).toHaveTextContent(catalogue.es["coordinator.writeFailed"]);
    expect(alert.textContent).not.toMatch(/Update coordinator issue/);
    expect(alert.textContent).not.toMatch(/deadline may only be extended/);
  });

  it("shows catalogue file-failure copy for an unmapped coordinator vault error", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].files = [{ id: "file-1", filename: "grievance.pdf", sizeBytes: 2048 }];
    const popup = { location: "", close: vi.fn() };
    vi.spyOn(window, "open").mockImplementation(() => popup);
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn(),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([]),
      openCaseFile: vi.fn().mockRejectedValue(new MemberApiError("Open coordinator case file", {
        message: "permission denied for table storage.objects",
      })),
    };
    const { container } = renderCoordinator("en", { api });
    fireEvent.click(await screen.findByRole("button", { name: renataCaseName }));
    const detail = container.querySelector(".gq-detail");
    fireEvent.click(within(detail).getByRole("button", { name: /^Open(?:: |$)/ }));
    const alert = await within(detail).findByRole("alert");
    expect(alert).toHaveTextContent(catalogue.en["cases.fileFailed"]);
    expect(alert.textContent).not.toMatch(/Open coordinator case file|permission denied|storage\.objects/);
    window.open.mockRestore();
  });

  it("never renders raw driver error text from coordinator writes, vaults, or mentions", () => {
    for (const file of [
      "src/views/CoordinatorView.jsx",
      "src/views/CasesView.jsx",
      "src/components/CaseMentions.jsx",
    ]) {
      // #2929: the case vault keeps copy the app authored itself (demo vault),
      // but only after a MemberApiError has been turned into catalogue copy.
      const source = readFileSync(resolve(process.cwd(), file), "utf8")
        .replace('error instanceof MemberApiError ? t("cases.fileFailed") : (error?.message', "");
      expect(source, file).not.toMatch(/\b(error|cause)\??\.message/);
    }
  });
});

// On the case board (and the timeline and outreach views)
// the case detail's panels are not remounted per case (the upload control
// keeps each case's write lock across a switch). A message
// raised on case A, or written by a write on case A that finishes after the
// switch, must not show under case B.
describe("per-case messages after the coordinator switches issues", () => {
  const actor = { userId: "coordinator-jordan", selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" };
  // #14598 retired the "access-history entry could not be logged" notice these
  // cases used as their probe; the pop-up and case tools messages stand in.
  const blockedText = new RegExp(catalogue.en["uploads.popupBlocked"].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const updatedCase = (api) => api.recordAccess.mock.calls.filter(([, event]) => event.action === "updated_case");
  function seeded() {
    const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    seed.cases[0].files = [];
    seed.cases[1].files = [];
    seed.cases[0].subjectUserId = "member-a";
    seed.cases[1].subjectUserId = "member-b";
    return seed;
  }
  // Opens a case from the Practical timeline. The timeline (like outreach)
  // keeps one case detail mounted across cases (the queue gives each row its
  // own), which is where a late message could land under the wrong case. The
  // procedure Case board this test used upstream is left out of this edition.
  const pressCase = async (item) => fireEvent.click(within(await screen.findByRole("region", { name: "Practical timeline" }))
    .getAllByRole("button", { name: new RegExp(item.reference) })[0]);
  const openCase = async (item, { leaving = false } = {}) => {
    if (!screen.queryByRole("heading", { name: "Practical timeline" })) {
      const viewNav = await screen.findByRole("navigation", { name: "Issue work views" });
      fireEvent.click(within(viewNav).getAllByRole("button")[1]);
      await screen.findByRole("heading", { name: "Practical timeline" });
    }
    await pressCase(item);
    if (leaving) fireEvent.click(screen.getByRole("button", { name: "Discard and leave" }));
    await waitFor(() => expect(document.querySelector(".gq-detail")).not.toBeNull());
    await waitFor(() => expect(within(document.querySelector(".gq-detail")).getAllByText(item.memberName).length).toBeGreaterThan(0));
  };
  const detail = (container) => container.querySelector(".gq-detail");
  // Every DOM state between two awaits, not only the last: the #8892 CI run
  // caught case B's first frame still carrying case A's message, which a
  // check after the switch settles can miss. Records each state in which the
  // detail shows `item` together with `text`.
  function watchFrames(container, item, text) {
    const seen = [];
    const check = () => {
      const panel = detail(container);
      if (panel && panel.textContent.includes(item.memberName) && text.test(panel.textContent)) seen.push(panel.textContent.slice(0, 120));
    };
    const observer = new MutationObserver(check);
    observer.observe(container, { childList: true, subtree: true, characterData: true });
    return { seen, stop: () => { check(); observer.disconnect(); } };
  }
  async function upload(container) {
    const file = new File(["case note"], "case-note.txt", { type: "text/plain" });
    fireEvent.change(within(detail(container)).getByLabelText("Add a document"), { target: { files: [file] } });
    await confirmEvidenceUpload();
  }

  it("does not show case A's document message under case B", async () => {
    const seed = seeded();
    seed.cases[0].files = [{ id: "file-a", filename: "a-statement.pdf", sizeBytes: 2048 }];
    vi.spyOn(window, "open").mockReturnValue(null);
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      recordAccess: vi.fn(async () => ({ ok: true })),
      addCaseFile: vi.fn().mockResolvedValue({}),
      openCaseFile: vi.fn(),
    };
    const { container } = renderCoordinator("en", { api, accessActor: actor });
    await openCase(seed.cases[0]);
    const openA = await within(detail(container)).findByRole("button", { name: `${catalogue.en["cases.openDocument"]}: a-statement.pdf` });
    await waitFor(() => expect(openA).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(openA);
    expect(await within(detail(container)).findByText(blockedText)).toBeInTheDocument();
    const frames = watchFrames(container, seed.cases[1], blockedText);
    await openCase(seed.cases[1]);
    frames.stop();
    expect(within(detail(container)).queryByText(blockedText)).toBeNull();
    expect(frames.seen).toEqual([]);
  });

  it("puts nothing under case B when a case A upload lands late, and sends no access entry", async () => {
    const seed = seeded();
    let finishUpload;
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      recordAccess: vi.fn(async (_actor, event) => ({ ok: event.action === "viewed_case" })),
      addCaseFile: vi.fn(() => new Promise((resolve) => { finishUpload = () => resolve({}); })),
      openCaseFile: vi.fn(),
    };
    const { container } = renderCoordinator("en", { api, accessActor: actor });
    await openCase(seed.cases[0]);
    await upload(container);
    await waitFor(() => expect(finishUpload).toBeTypeOf("function"));
    await openCase(seed.cases[1]);
    const deskReads = api.loadDesk.mock.calls.length;
    await act(async () => { finishUpload(); });
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(deskReads));
    await act(async () => { await Promise.resolve(); });
    expect(updatedCase(api)).toEqual([]);
    expect(within(detail(container)).queryByRole("alert")).toBeNull();
  });

  it("does not show case A's assignment message under case B", async () => {
    const seed = seeded();
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([{ userId: "u-steward", fullName: "Sam Ortiz", roles: ["steward"] }]),
      assignCase: vi.fn().mockResolvedValue({}),
    };
    const { container } = renderCoordinator("en", { api });
    await openCase(seed.cases[0]);
    await waitFor(() => expect(detail(container).querySelector("form.gq-assignment")).not.toBeNull());
    const form = detail(container).querySelector("form.gq-assignment");
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.submit(form);
    expect(await within(detail(container)).findByText(catalogue.en["coordinator.assignmentSaved"])).toBeInTheDocument();
    const frames = watchFrames(container, seed.cases[1], /Assignment saved and the desk was refreshed/);
    await openCase(seed.cases[1]);
    await waitFor(() => expect(api.loadAssignmentCandidates).toHaveBeenCalledWith(seed.cases[1].id));
    frames.stop();
    expect(within(detail(container)).queryByText(catalogue.en["coordinator.assignmentSaved"])).toBeNull();
    expect(frames.seen).toEqual([]);
  });

  it("rereads after each case's upload and sends no access entry for either", async () => {
    const seed = seeded();
    const { api, pending } = heldUploads(seed);
    const { container } = renderCoordinator("en", { api, accessActor: actor });
    await openCase(seed.cases[0]);
    await upload(container);
    await waitFor(() => expect(pending).toHaveLength(1));
    await openCase(seed.cases[1]);
    let deskReads = api.loadDesk.mock.calls.length;
    await act(async () => { pending[0].finish(); });
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(deskReads));
    await upload(container);
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[1].caseId).toBe(seed.cases[1].id);
    deskReads = api.loadDesk.mock.calls.length;
    await act(async () => { pending[1].finish(); });
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(deskReads));
    expect(updatedCase(api)).toEqual([]);
    expect(within(detail(container)).queryByRole("alert")).toBeNull();
  });

  // #8892: the "not dropped" cases and a late assignment save.
  function heldUploads(seed) {
    const pending = [];
    return {
      pending,
      api: {
        loadDesk: vi.fn().mockResolvedValue(seed),
        loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
        recordAccess: vi.fn(async (_actor, event) => ({ ok: event.action === "viewed_case" })),
        addCaseFile: vi.fn((caseId) => new Promise((resolve) => { pending.push({ caseId, finish: () => resolve({}) }); })),
        openCaseFile: vi.fn(),
      },
    };
  }

  it("does not show a late case A assignment save under case B, and shows it back on case A", async () => {
    const seed = seeded();
    let finishAssign;
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      loadAssignmentCandidates: vi.fn().mockResolvedValue([{ userId: "u-steward", fullName: "Sam Ortiz", roles: ["steward"] }]),
      assignCase: vi.fn(() => new Promise((resolve) => { finishAssign = () => resolve({}); })),
    };
    const { container } = renderCoordinator("en", { api });
    const saved = catalogue.en["coordinator.assignmentSaved"];
    await openCase(seed.cases[0]);
    await waitFor(() => expect(detail(container).querySelector("form.gq-assignment")).not.toBeNull());
    const form = detail(container).querySelector("form.gq-assignment");
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.submit(form);
    await waitFor(() => expect(finishAssign).toBeTypeOf("function"));
    await openCase(seed.cases[1]);
    await act(async () => { finishAssign(); });
    await waitFor(() => expect(api.assignCase).toHaveBeenCalledWith(seed.cases[0].id, expect.any(Object)));
    await act(async () => { await Promise.resolve(); });
    expect(within(detail(container)).queryByText(saved)).toBeNull();
    await openCase(seed.cases[0]);
    expect(await within(detail(container)).findByText(saved)).toBeInTheDocument();
  });

  // One message per case, so a late write for case A never
  // replaces the message case B is showing.
  it("keeps case B's pop-up message when case A's late upload result lands", async () => {
    const seed = seeded();
    seed.cases[1].files = [{ id: "file-b", filename: "b-statement.pdf", sizeBytes: 2048 }];
    const { api, pending } = heldUploads(seed);
    vi.spyOn(window, "open").mockReturnValue(null);
    const blocked = catalogue.en["uploads.popupBlocked"];
    const { container } = renderCoordinator("en", { api, accessActor: actor });
    await openCase(seed.cases[0]);
    await upload(container);
    await waitFor(() => expect(pending).toHaveLength(1));
    await openCase(seed.cases[1]);
    // The upload control frees the panel once the case changes; click B's
    // Open only when it is usable (on a loaded runner that takes a moment).
    const openB = await within(detail(container)).findByRole("button", { name: `${catalogue.en["cases.openDocument"]}: b-statement.pdf` });
    await waitFor(() => expect(openB).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(openB);
    expect(await within(detail(container)).findByText(blocked)).toBeInTheDocument();
    const deskReads = api.loadDesk.mock.calls.length;
    await act(async () => { pending[0].finish(); });
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(deskReads));
    await act(async () => { await Promise.resolve(); });
    expect(within(detail(container)).getByText(blocked)).toBeInTheDocument();
    expect(updatedCase(api)).toEqual([]);
  });

  it("keeps case B's assignee load failure and its Try again when case A's late save fails", async () => {
    const seed = seeded();
    let failAssign;
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      loadCases: vi.fn().mockResolvedValue({ cases: seed.cases, nextCursor: null }),
      loadAssignmentCandidates: vi.fn(async (caseId) => {
        if (caseId === seed.cases[1].id) throw new Error("offline");
        return [{ userId: "u-steward", fullName: "Sam Ortiz", roles: ["steward"] }];
      }),
      assignCase: vi.fn(() => new Promise((_resolve, reject) => { failAssign = () => reject(new Error("refused")); })),
    };
    const { container } = renderCoordinator("en", { api });
    const loadFailed = catalogue.en["coordinator.assignmentLoadError"];
    await openCase(seed.cases[0]);
    await waitFor(() => expect(detail(container).querySelector("form.gq-assignment")).not.toBeNull());
    const form = detail(container).querySelector("form.gq-assignment");
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.submit(form);
    await waitFor(() => expect(failAssign).toBeTypeOf("function"));
    await openCase(seed.cases[1]);
    expect(await within(detail(container)).findByText(loadFailed)).toBeInTheDocument();
    await act(async () => { failAssign(); });
    await act(async () => { await Promise.resolve(); });
    expect(within(detail(container)).getByText(loadFailed)).toBeInTheDocument();
    expect(within(detail(container)).getByRole("button", { name: catalogue.en["app.tryAgain"] })).toBeInTheDocument();
    expect(within(detail(container)).queryByText(catalogue.en["coordinator.assignmentLoading"])).toBeNull();
  });

  // Tooling ledger 335, then #14598: a case tools write that commits after the
  // coordinator opened another case records its own entry in its write; the
  // desk sends none and no notice shows under the case on screen. Since #15831
  // the other case opens only once the write is answered.
  it("sends no access entry for a case tools write the coordinator left mid-write", async () => {
    const seed = seeded();
    let finishDeadline;
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      recordAccess: vi.fn(async () => ({ ok: true })),
      loadCaseworkCase: vi.fn().mockResolvedValue(caseWritePayload),
      createCaseDeadline: vi.fn(() => new Promise((resolve) => { finishDeadline = () => resolve({}); })),
    };
    const { container } = renderCoordinator("en", { api, accessActor: actor });
    await openCase(seed.cases[0]);
    expect(await screen.findByText("Issue tools")).toBeInTheDocument();
    await openCaseToolsTab("steps");
    const deadline = screen.getByRole("heading", { name: "Deadline center" }).closest("article");
    openCaseToolsForm("New deadline", deadline);
    fireEvent.change(within(deadline).getByLabelText("Deadline label"), { target: { value: "Arbitration filing" } });
    fireEvent.change(within(deadline).getByLabelText("Due date and time"), { target: { value: "2026-09-10T12:00" } });
    fireEvent.click(within(deadline).getByRole("button", { name: "Add deadline" }));
    await waitFor(() => expect(finishDeadline).toBeTypeOf("function"));
    await pressCase(seed.cases[1]);
    expect(within(deadline).getByLabelText("Deadline label")).toHaveValue("Arbitration filing");
    expect(screen.queryByRole("dialog")).toBeNull();
    const deskReads = api.loadDesk.mock.calls.length;
    await act(async () => { finishDeadline(); });
    await waitFor(() => expect(api.loadDesk.mock.calls.length).toBeGreaterThan(deskReads));
    await screen.findByText("Issue tools updated.");
    await openCase(seed.cases[1]);
    expect(updatedCase(api)).toEqual([]);
    expect(within(detail(container)).queryByText("Issue tools updated.")).toBeNull();
  });

  it("does not show case A's case tools notice under case B", async () => {
    const seed = seeded();
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed),
      recordAccess: vi.fn(async (_actor, event) => ({ ok: event.action === "viewed_case" })),
      loadCaseworkCase: vi.fn().mockResolvedValue(caseWritePayload),
      createCaseDeadline: vi.fn().mockResolvedValue({}),
    };
    const { container } = renderCoordinator("en", { api, accessActor: actor });
    await openCase(seed.cases[0]);
    expect(await screen.findByText("Issue tools")).toBeInTheDocument();
    await openCaseToolsTab("steps");
    const deadline = screen.getByRole("heading", { name: "Deadline center" }).closest("article");
    openCaseToolsForm("New deadline", deadline);
    fireEvent.change(within(deadline).getByLabelText("Deadline label"), { target: { value: "Arbitration filing" } });
    fireEvent.change(within(deadline).getByLabelText("Due date and time"), { target: { value: "2026-09-10T12:00" } });
    fireEvent.click(within(deadline).getByRole("button", { name: "Add deadline" }));
    expect(await within(detail(container)).findByText("Issue tools updated.")).toBeInTheDocument();
    const frames = watchFrames(container, seed.cases[1], /Issue tools updated\./);
    await openCase(seed.cases[1]);
    frames.stop();
    expect(within(detail(container)).queryByText("Issue tools updated.")).toBeNull();
    expect(frames.seen).toEqual([]);
  });
});
