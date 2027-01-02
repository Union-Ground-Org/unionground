import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESK_PRACTICE_READS, caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { createGrievancePrivacyApi } from "../src/lib/chapterAccessApi.js";
import { catalogue } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { openCaseToolsTab } from "./helpers/caseToolsTabs.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
// #14636: a shared
// demo persona's steward desk and grievance coordinator desk send no case write. Each surface reads the seeded cases as before, a refused change
// answers in the demo's practice words, and an ordinary staff session still
// sends its writes.

const PRACTICE = { en: "Practice only. The demo did not keep this.", es: "Solo para practicar. La demostración no guardó esto." };
const actor = { userId: "staff-1" };

beforeEach(() => {
  window.history.replaceState({}, "", "/m/tasks");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("caseDeskPracticeWrites", () => {
  it("is closed by default: every routine off the read list is refused and sends nothing", async () => {
    // Writers once missed, and one that does not exist yet.
    const writes = ["updateCase", "advanceCaseStep", "removeCaseFile", "restoreCaseFile", "saveProcedure", "setHolidays",
      "createBargainingWorkspace", "saveIntakeDraft", "saveMacro", "triage", "aRoutineAddedLater"];
    const live = Object.fromEntries(writes.map((name) => [name, vi.fn(async () => ({ ok: true }))]));
    const practice = caseDeskPracticeWrites(live);
    for (const name of writes) {
      await expect(practice[name]("case-1"), name).rejects.toMatchObject({ code: "42501", hint: "shared-demo-practice-only" });
      expect(live[name], name).not.toHaveBeenCalled();
    }
    expect(catalogue.en["rpcError.sharedDemoPracticeOnly"]).toBe(PRACTICE.en);
    expect(catalogue.es["rpcError.sharedDemoPracticeOnly"]).toBe(PRACTICE.es);
  });

  it("passes every read on its list and the export receipt, and names reads only", () => {
    const live = Object.fromEntries([...DESK_PRACTICE_READS].map((name) => [name, vi.fn()]));
    const practice = caseDeskPracticeWrites(live);
    for (const name of DESK_PRACTICE_READS) {
      expect(practice[name], name).toBe(live[name]);
      expect(name, name).toMatch(/^(load|list|get|search|read|find|preview|open|can|suggest|slots$|archiveStates$|formFilingStatus$|recordCaseExport$|scopedIntakeInstalled$)/);
    }
  });

  it("lets a demo visitor read the deadline preview and the Steward list, not a refusal about their access", async () => {
    const live = { getIntakeDeadlineConfig: vi.fn(async () => null), listIntakeStewards: vi.fn(async () => ({ candidates: [], has_more: false })), assignIntakeSteward: vi.fn() };
    const practice = caseDeskPracticeWrites(live);
    await expect(practice.getIntakeDeadlineConfig({ role: "steward" })).resolves.toBeNull();
    await expect(practice.listIntakeStewards("case-1", 0)).resolves.toMatchObject({ has_more: false });
    await expect(practice.assignIntakeSteward("case-1", "s1")).rejects.toMatchObject({ code: "42501" });
    expect(live.assignIntakeSteward).not.toHaveBeenCalled();
  });

  // #15639: the reads answer; turning a report into a case stays practice only.
  it("lets a demo visitor read the open reports and the escalation flags, and refuses the conversion", async () => {
    const live = { listOpenReports: vi.fn(async () => ({ state: "ready", rows: [], more: false })), listEscalationFlags: vi.fn(async () => new Map()),
      scopedIntakeInstalled: vi.fn(async () => true), convertReport: vi.fn() };
    const practice = caseDeskPracticeWrites(live);
    await expect(practice.listOpenReports("tamarack")).resolves.toMatchObject({ state: "ready" });
    await expect(practice.listEscalationFlags(["case-1"])).resolves.toBeInstanceOf(Map);
    await expect(practice.scopedIntakeInstalled()).resolves.toBe(true);
    await expect(practice.convertReport({ reportId: "r1" })).rejects.toMatchObject({ hint: "shared-demo-practice-only" });
    expect(live.convertReport).not.toHaveBeenCalled();
  });

  it("refuses every write the grievance privacy routines spread onto both desks, and passes their reads", async () => {
    const rpc = vi.fn(async () => ({ data: {}, error: null }));
    const privacy = createGrievancePrivacyApi({ rpc });
    const reads = ["loadIdentityVisibility", "loadCaseRowTopic"];
    expect(Object.keys(privacy).sort()).toEqual([...reads, "setCaseRowTopic", "setIdentityPrivate"].sort());
    const practice = caseDeskPracticeWrites(privacy);
    for (const name of Object.keys(privacy).filter((key) => !reads.includes(key))) {
      await expect(practice[name]("case-1", true), name).rejects.toMatchObject({ code: "42501", hint: "shared-demo-practice-only" });
    }
    expect(rpc).not.toHaveBeenCalled();
    for (const name of reads) expect(practice[name], name).toBe(privacy[name]);
  });

  it("keeps an access record on the page, passes reads and values, and refuses the rest of the desk", async () => {
    const live = { recordAccess: vi.fn(), loadDesk: vi.fn(async () => "desk"), reply: vi.fn(), staffIntakeReads: { search: vi.fn() } };
    const practice = caseDeskPracticeWrites(live);
    await expect(practice.recordAccess(actor, { action: "viewed_case" })).resolves.toEqual({ ok: true, practice: true });
    expect(live.recordAccess).not.toHaveBeenCalled();
    await expect(practice.loadDesk()).resolves.toBe("desk");
    await expect(practice.reply("thread-1", "Hi")).rejects.toMatchObject({ hint: "shared-demo-practice-only" });
    expect(live.reply).not.toHaveBeenCalled();
    expect(practice.staffIntakeReads).toBe(live.staffIntakeReads);
    // No routine the desk lacks is invented, and one wrapper serves each API.
    expect(practice).not.toHaveProperty("updateCase");
    expect(caseDeskPracticeWrites(live)).toBe(practice);
    expect(caseDeskPracticeWrites(null)).toBeNull();
  });
});

describe("the steward desk", () => {
  const item = { id: "case-1", subjectUserId: "member-1", reference: "GR-PRACTICE", title: "Schedule review", memberName: "Test member", memberInitials: "TM", caseType: "other", articles: "Article 12", status: "active", step: "Intake", deadline: null, updates: [] };
  const desk = { caseload: [item], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [], kpis: {} };
  const liveApi = () => ({ loadDesk: vi.fn(async () => desk), recordAccess: vi.fn(async () => ({ ok: true })), addStewardCaseNote: vi.fn(async () => ({ id: "note-1", body: "Corrected" })) });
  const openAndSave = async (api, lang) => {
    window.history.replaceState({}, "", "/m/steward");
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { initials: "TS" } }} accessActor={actor} api={api} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /GR-PRACTICE/ }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByRole("textbox", { name: lang === "es" ? "Nota" : "Note" }), { target: { value: "Corrected" } });
    fireEvent.click(dialog.getByRole("button", { name: lang === "es" ? "Guardar nota" : "Save note" }));
    return dialog;
  };

  it.each(["en", "es"])("opens a seeded case and answers an edit with Practice only in %s, sending no write", async (lang) => {
    const live = liveApi();
    const dialog = await openAndSave(caseDeskPracticeWrites(live), lang);
    expect(await dialog.findByText(PRACTICE[lang])).toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: lang === "es" ? "Nota" : "Note" })).toHaveValue("Corrected");
    expect(live.loadDesk).toHaveBeenCalled();
    expect(live.recordAccess).not.toHaveBeenCalled();
    expect(live.addStewardCaseNote).not.toHaveBeenCalled();
  });

  it("still records the access and saves the edit for an ordinary staff session", async () => {
    const live = liveApi();
    await openAndSave(live, "en");
    await waitFor(() => expect(live.addStewardCaseNote).toHaveBeenCalledWith("case-1", "Corrected", expect.anything(), expect.anything()));
    expect(live.recordAccess).toHaveBeenCalledWith(actor, expect.objectContaining({ action: "viewed_case", entityId: "case-1" }));
  });
});

describe("the grievance coordinator desk", () => {
  const seed = () => {
    const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    desk.cases[0].subjectUserId = "member-1";
    return desk;
  };
  const liveApi = () => ({
    loadDesk: vi.fn(async () => seed()),
    loadCases: vi.fn(async () => ({ cases: seed().cases, nextCursor: null })),
    loadAssignmentCandidates: vi.fn(async () => []),
    recordAccess: vi.fn(async () => ({ ok: true })),
    updateCase: vi.fn(async () => ({})), addCaseNote: vi.fn(), logCaseContact: vi.fn(), recordCaseOutcome: vi.fn(),
  });
  const openAndSave = async (api) => {
    window.history.replaceState({}, "", "/m/coordinator");
    const { container } = render(<LanguageProvider lang="en"><CoordinatorView data={{ member: { initials: "JP" } }} accessActor={actor} api={api} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(fallbackData.coordinatorDesk.cases[0]) }));
    await waitFor(() => expect(container.querySelector(".gq-detail")).not.toBeNull());
    const detail = within(container.querySelector(".gq-detail"));
    fireEvent.change(detail.getByLabelText("Status"), { target: { value: "resolved" } });
    fireEvent.change(detail.getByLabelText("Reason for change"), { target: { value: "worker update" } });
    fireEvent.click(detail.getByRole("button", { name: "Save changes" }));
    return detail;
  };

  it("opens a seeded case and answers an edit with Practice only, sending no write", async () => {
    const live = liveApi();
    const detail = await openAndSave(caseDeskPracticeWrites(live));
    expect(await detail.findByRole("alert")).toHaveTextContent(PRACTICE.en);
    expect(detail.getByLabelText("Reason for change")).toHaveValue("worker update");
    for (const name of ["recordAccess", "updateCase", "addCaseNote", "logCaseContact", "recordCaseOutcome"]) expect(live[name], name).not.toHaveBeenCalled();
  });

  it("still records the access and saves the edit for an ordinary staff session", async () => {
    const live = liveApi();
    await openAndSave(live);
    await waitFor(() => expect(live.updateCase).toHaveBeenCalled());
    expect(live.recordAccess).toHaveBeenCalledWith(actor, expect.objectContaining({ action: "viewed_case" }));
  });
});

// The assigned steward's identity privacy switch and the case's row topic
// switch live in the case tools' Access tab on both desks. They come onto the
// desk APIs from createGrievancePrivacyApi (#14756).
describe("the Access tab's case switches on both desks", () => {
  const SWITCHES = [["setIdentityPrivate", "access.identityPrivate"], ["setCaseRowTopic", "access.caseRowTopicCase"]];
  const caseTools = (caseId) => ({
    loadCaseworkCase: vi.fn(async () => ({
      scope: { id: caseId, organization_id: "org-1", chapter_id: "ch-1", title: "Issue", step: "Intake", status: "active", is_restricted: false },
      strength: [], deadlines: [], checklists: [], transitions: [], alerts: [], management: [], retaliation: [], links: [], reminders: [], accessGrants: [],
    })),
    loadIdentityVisibility: vi.fn(async () => ({ canChange: true, private: false })),
    loadCaseRowTopic: vi.fn(async () => ({ canChange: true, shown: false })),
    setIdentityPrivate: vi.fn(async () => ({})),
    setCaseRowTopic: vi.fn(async () => ({})),
  });
  const stewardItem = { id: "case-1", subjectUserId: "member-1", reference: "GR-PRACTICE", title: "Schedule review", memberName: "Test member", memberInitials: "TM", caseType: "other", articles: "Article 12", status: "active", step: "Intake", deadline: null, updates: [] };
  const stewardDesk = { caseload: [stewardItem], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [], kpis: {} };
  const coordinatorSeed = () => {
    const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    desk.cases[0].subjectUserId = "member-1";
    return desk;
  };
  const coordinatorCaseId = fallbackData.coordinatorDesk.cases[0].id;
  const desks = {
    steward: {
      api: () => ({ loadDesk: vi.fn(async () => stewardDesk), recordAccess: vi.fn(async () => ({ ok: true })), ...caseTools("case-1") }),
      open: async (api, lang) => {
        window.history.replaceState({}, "", "/m/steward");
        render(<LanguageProvider lang={lang}><StewardView data={{ member: { initials: "TS" } }} accessActor={actor} api={api} /></LanguageProvider>);
        fireEvent.click(await screen.findByRole("button", { name: /GR-PRACTICE/ }));
        return screen.findByRole("dialog");
      },
    },
    coordinator: {
      api: () => ({
        loadDesk: vi.fn(async () => coordinatorSeed()), loadCases: vi.fn(async () => ({ cases: coordinatorSeed().cases, nextCursor: null })),
        loadAssignmentCandidates: vi.fn(async () => []), recordAccess: vi.fn(async () => ({ ok: true })), updateCase: vi.fn(), ...caseTools(coordinatorCaseId),
      }),
      open: async (api, lang) => {
        window.history.replaceState({}, "", "/m/coordinator");
        const { container } = render(<LanguageProvider lang={lang}><CoordinatorView data={{ member: { initials: "JP" } }} accessActor={actor} api={api} /></LanguageProvider>);
        fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(fallbackData.coordinatorDesk.cases[0], lang) }));
        await waitFor(() => expect(container.querySelector(".gq-detail")).not.toBeNull());
        return container.querySelector(".gq-detail");
      },
    },
  };
  const flipBoth = async (desk, lang) => {
    await openCaseToolsTab("access", desk);
    for (const [, label] of SWITCHES) fireEvent.click(await within(desk).findByRole("checkbox", { name: catalogue[lang][label] }));
  };

  describe.each(["steward", "coordinator"])("the %s desk", (hat) => {
    it.each(["en", "es"])("answers both switches with Practice only in %s and sends neither", async (lang) => {
      const live = desks[hat].api();
      const desk = await desks[hat].open(caseDeskPracticeWrites(live), lang);
      await flipBoth(desk, lang);
      await waitFor(() => expect(within(desk).getAllByText(PRACTICE[lang])).toHaveLength(2));
      for (const [name] of SWITCHES) expect(live[name], name).not.toHaveBeenCalled();
      expect(live.loadIdentityVisibility).toHaveBeenCalled();
      expect(live.loadCaseRowTopic).toHaveBeenCalled();
    }, 60_000);

    it("still saves both switches for an ordinary staff session", async () => {
      const live = desks[hat].api();
      const desk = await desks[hat].open(live, "en");
      await flipBoth(desk, "en");
      const caseId = hat === "steward" ? "case-1" : coordinatorCaseId;
      await waitFor(() => expect(live.setIdentityPrivate).toHaveBeenCalledWith(caseId, true));
      await waitFor(() => expect(live.setCaseRowTopic).toHaveBeenCalledWith(caseId, true));
      expect(within(desk).queryByText(PRACTICE.en)).toBeNull();
    }, 60_000);
  });
});

describe("what the app hands the two desks", () => {
  const app = readFileSync("src/App.jsx", "utf8");

  it("wraps a shared persona's steward and coordinator desk APIs, and leaves staff and the fixture demo as they were", () => {
    expect(app).toContain("const practiceStewardApi = useMemo(() => sharedPersonaSession ? {\n    ...caseDeskPracticeWrites(stewardGuideApi),");
    expect(app).toContain("return sharedPersonaSession ? caseDeskPracticeWrites(guided) : guided;");
    expect(app).toContain("api={fixtureDemo ? demoStewardApi : practiceStewardApi}");
    expect(app).toContain("api={fixtureDemo ? demoCoordinatorApi : coordinatorGuideApi}");
  });
});
