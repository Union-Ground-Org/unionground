import { checklist, resolved as resolveReceipt, sentAlert, wire } from "./helpers/emergencyResolveFixture";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { StrictMode } from "react";
import { fireEvent, render, screen, waitFor, within, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { formatGroupMoment } from "../src/lib/i18n/zonedDates.js";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { App } from "../src/App.jsx";
import { EMERGENCY_SCENARIOS, MEMBER_SUPPORT_TABS } from "../src/features/memberSupport/contract.js";
import { qaRetaliationGuideOpener } from "../src/features/qa/retaliationGuide.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";
import { isStaffOnlyWorkspaceTabPath, STAFF_ONLY_WORKSPACE_TAB_PATHS } from "../src/lib/workspacePages.js";
import { primeDemoHat } from "./helpers/demoHat.js";
import { PHONE_HOME_GREETING } from "./helpers/homeGreeting.js";
import { afterRenderingUpdate, enableFocusFixup } from "./helpers/focusFixup.js";

// Record 12758 area 11: Fern and Proxy both draw the Fern layout. These tests
// keep the plain surface with no workspace theme until area 15 removes it.
const plainLook = ({ children }) => <WorkspaceThemeContext.Provider value={null}>{children}</WorkspaceThemeContext.Provider>;
const renderPlain = (ui, options = {}) => render(ui, { wrapper: plainLook, ...options });

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const actor = {
  userId: USER,
  selectedOrganizationId: ORG,
  membershipStatus: "active",
  selectedHat: "member",
  mfaSatisfied: true,
};

function workspace(overrides = {}) {
  return {
    state: "ready",
    organizationId: ORG,
    staff: false,
    emergencyChecklists: [],
    accommodations: [],
    accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 },
    hrDirectory: null,
    hrContacts: [],
    onboardingProgram: [],
    onboardingPlan: null,
    onboardingRoster: [],
    mentorshipPairs: [],
    mentorshipDirectory: [],
    ...overrides,
  };
}

function clientFor(model) {
  // #15526: the HR directory form reads the stored row before it saves.
  const storedDirectory = { eq: () => ({ maybeSingle: async () => ({ data: model.hrDirectory ?? null, error: null }) }) };
  return { from: () => ({ select: () => storedDirectory }), rpc: vi.fn(async (name) => {
    if (name === "get_member_support_workspace") return { data: model, error: null };
    if (name === wire.resolve) return resolveReceipt;
    // #13805: the alert's answer names how many people were notified.
    if (name === "alert_member_emergency_steward") return { data: { ...sentAlert, stewardsNotified: 1 }, error: null };
    return { data: { saved: true }, error: null };
  }) };
}

const staffActor = {
  ...actor,
  selectedHat: "steward",
  organizationRoles: ["steward"],
};

function richWorkspace(overrides = {}) {
  return workspace({
    staff: true,
    emergencyChecklists: [
      { id: "checklist-own", memberUserId: USER, memberLabel: "Morgan Member", scenario: "disciplinary_meeting", status: "draft", completedSteps: [0], notes: "Private draft" },
      { id: checklist, attemptId: wire.a, memberUserId: "member-2", memberLabel: "Alex Member", scenario: "unsafe_work", status: "alerted", completedSteps: [0, 1], notes: "Needs a call", stewardsNotified: 1 },
    ],
    accommodations: [
      { id: "request-own", memberUserId: USER, memberLabel: "Morgan Member", canReview: true, requestType: "schedule", description: "Earlier shift", status: "submitted", submittedAt: "2026-08-01T12:00:00.000Z" },
      { id: "request-other", memberUserId: "member-2", memberLabel: "Alex Member", canReview: true, requestType: "remote_work", description: "Remote mornings", status: "approved", staffNote: "Approved", submittedAt: null },
    ],
    accommodationSummary: { total: 2, open: 1, approved: 1, denied: 0, withdrawn: 0 },
    hrDirectory: { id: "directory-1", name: "People Support", title: "HR partner", department: "People", email: "hr@example.test", phone: "555 0100", hours: "Weekdays", notes: "Call first", enabled: true },
    hrContacts: [
      { id: "contact-1", memberUserId: USER, memberLabel: "Morgan Member", channel: "email", purpose: "Schedule", disposition: "planned", note: "Drafted", occurredAt: "2026-08-01T12:00:00.000Z", followUpOn: "2026-08-02" },
      { id: "contact-2", memberUserId: "member-2", memberLabel: "Alex Member", channel: "phone", purpose: "Update", disposition: "completed", note: "", occurredAt: null, followUpOn: null },
    ],
    onboardingProgram: [
      { id: "step-1", title: "Welcome", description: "Meet the team", position: 1, active: true },
      { id: "step-2", title: "Rights", description: "Review rights", position: 2, active: true },
      { id: "step-3", title: "Archived", description: "Old", position: 3, active: false },
    ],
    onboardingPlan: { id: "plan-1", memberUserId: USER, status: "active", completedStepIds: ["step-1"], assignedByLabel: "Sam" },
    onboardingRoster: [{ id: "plan-2", memberLabel: "Alex Member", status: "active", completedStepIds: ["step-1"] }],
    mentorshipPairs: [{
      id: "pair-1",
      mentorUserId: USER,
      menteeUserId: "member-2",
      mentorLabel: "Morgan Member",
      menteeLabel: "Alex Member",
      status: "active",
      startedOn: "2026-01-01",
      outcome: "Early progress",
      goals: [
        { id: "goal-1", title: "Prepare filing", completed: false },
        { id: "goal-2", title: "Meet steward", completed: true },
      ],
      notes: [{ id: "note-1", authorLabel: "Morgan", body: "First meeting", createdAt: "2026-01-02" }],
    }],
    mentorshipDirectory: [
      { userId: USER, label: "Morgan Member" },
      { userId: "member-2", label: "Alex Member" },
    ],
    // #14011: the members this steward covers, for the HR contact picker.
    hrTargets: ["member-2"],
    ...overrides,
  });
}

async function waitForMutation(client, name, count = 1) {
  await waitFor(() => expect(client.rpc.mock.calls.filter(([rpc]) => rpc === name)).toHaveLength(count));
  await waitFor(() => expect(screen.getByRole("status")).not.toHaveTextContent("^$"));
}

const copyWorkspace = () => workspace({
  memberCopyAvailable: true, memberUserId: USER, memberDisplayName: "Ana Díaz", organizationName: "Tamarack",
  supportAccess: { mode: "member" },
  emergencyChecklists: [{ ...richWorkspace().emergencyChecklists[0], updatedAt: "2026-08-01T12:00:00Z" }],
  hrContacts: [{ ...richWorkspace().hrContacts[0], writtenByMe: false }],
});

// #14158: under who can read a worker's support records, a
// worker whose rights guide holds the retaliation guide can open it, as
// Member questions, Voting and Collective actions offer it.
describe("Member support retaliation guide link", () => {
  const link = () => screen.queryByRole("link", { name: "Read what the rights guide says about retaliation" });
  const memberModel = () => workspace({ supportAccess: { mode: "member", hasCoveringSteward: true } });

  it("opens the rights guide's retaliation lesson from the worker's access line", async () => {
    const openRights = vi.fn();
    const opener = qaRetaliationGuideOpener({ lessonRecords: [{ id: "retaliation", label: "Retaliation" }] }, openRights);
    renderPlain(<MemberSupportView actor={actor} client={clientFor(memberModel())} onOpenRetaliationGuide={opener} />);
    await screen.findByText(t("en", "altHelpPages.supportAccessMember"));
    expect(screen.getByText("The rights guide is general information, not legal advice.")).toBeInTheDocument();
    fireEvent.click(link());
    expect(openRights).toHaveBeenCalledExactlyOnceWith({ view: "rights", path: "/m/rights", lessonLabel: "Retaliation" });
  });

  it("shows no link where the worker's rights guide has no retaliation guide", async () => {
    const opener = qaRetaliationGuideOpener({ lessonRecords: [] }, vi.fn());
    expect(opener).toBeNull();
    renderPlain(<MemberSupportView actor={actor} client={clientFor(memberModel())} onOpenRetaliationGuide={opener} />);
    await screen.findByText(t("en", "altHelpPages.supportAccessMember"));
    expect(link()).toBeNull();
  });

  it("shows no link on the steward view of covered members", async () => {
    renderPlain(<MemberSupportView actor={staffActor} client={clientFor(workspace({ staff: true, supportAccess: { mode: "steward" } }))} onOpenRetaliationGuide={vi.fn()} />);
    await screen.findByText(t("en", "altHelpPages.supportAccessSteward"));
    expect(link()).toBeNull();
  });

  it("is wired from the app with the shared opener", () => {
    const appSource = readFileSync("src/App.jsx", "utf8");
    expect(appSource).toMatch(/memberSupport: <MemberSupportView[^\n]*onOpenRetaliationGuide=\{qaRetaliationGuideOpener\(guideRights,/);
  });
});

describe("Member support personal PDFs", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("downloads only the latest saved notes and revokes the URL without saving or alerting", async () => {
    const client = clientFor(copyWorkspace());
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:copy");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    const button = await screen.findByRole("button", { name: "Save my copy: My emergency notes" });
    fireEvent.change(screen.getByLabelText(/^Private incident notes/), { target: { value: "UNSAVED" } });
    const fresh = copyWorkspace();
    fresh.emergencyChecklists[0].notes = "UPDATED";
    client.rpc.mockResolvedValueOnce({ data: fresh, error: null });
    fireEvent.click(button);
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    const blob = create.mock.calls[0][0];
    expect(blob.type).toBe("application/pdf");
    const pdf = new TextDecoder("windows-1252").decode(await blob.arrayBuffer());
    expect(pdf).toContain("UPDATED");
    expect(pdf).not.toMatch(/UNSAVED|Private draft|Drafted/);
    expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["get_member_support_workspace", "get_member_support_workspace"]);
    await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:copy"), { timeout: 2000 });
  });

  it("keeps an older response hidden and refuses a rollback during a Spanish download", async () => {
    const data = copyWorkspace();
    const client = clientFor(data);
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const page = (refreshKey) => <LanguageProvider lang="es"><MemberSupportView actor={actor} client={client} refreshKey={refreshKey} /></LanguageProvider>;
    const { rerender } = renderPlain(page(0));
    const button = await screen.findByRole("button", { name: "Guardar mi copia: Mis notas de emergencia" });
    data.memberCopyAvailable = false;
    fireEvent.click(button);
    expect(await screen.findByText("No pudimos crear tu copia. Inténtalo de nuevo.")).toBeVisible();
    rerender(page(1));
    await waitFor(() => expect(button).not.toBeInTheDocument());
    expect(click).not.toHaveBeenCalled();
  });

  it("retires an in-flight copy when the chapter changes", async () => {
    const client = clientFor(copyWorkspace());
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { rerender } = renderPlain(<MemberSupportView actor={actor} client={client} />);
    const button = await screen.findByRole("button", { name: "Save my copy: My emergency notes" });
    let finish;
    client.rpc.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(button);
    rerender(<MemberSupportView actor={{ ...actor, chapterId: "another" }} client={client} />);
    await act(async () => finish({ data: copyWorkspace() }));
    expect(click).not.toHaveBeenCalled();
  });

  it("retires an in-flight download when a reload withdraws copy eligibility out of order", async () => {
    const client = clientFor(copyWorkspace());
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:copy");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { rerender } = renderPlain(<MemberSupportView actor={actor} client={client} refreshKey={0} />);
    const button = await screen.findByRole("button", { name: "Save my copy: My emergency notes" });
    let finishCopyRead;
    client.rpc
      .mockReturnValueOnce(new Promise((resolve) => { finishCopyRead = resolve; }))
      .mockResolvedValueOnce({ data: { ...copyWorkspace(), memberCopyAvailable: false }, error: null });
    fireEvent.click(button);
    await waitFor(() => expect(finishCopyRead).toBeTypeOf("function"));
    rerender(<MemberSupportView actor={actor} client={client} refreshKey={1} />);
    await waitFor(() => expect(button).not.toBeInTheDocument());
    await act(async () => finishCopyRead({ data: copyWorkspace(), error: null }));
    expect(create).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it("keeps a retired web download invalid if eligibility returns before the older response arrives", async () => {
    const client = clientFor(copyWorkspace());
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:copy");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { rerender } = renderPlain(<MemberSupportView actor={actor} client={client} refreshKey={0} />);
    const button = await screen.findByRole("button", { name: "Save my copy: My emergency notes" });
    let finishCopyRead;
    client.rpc
      .mockReturnValueOnce(new Promise((resolve) => { finishCopyRead = resolve; }))
      .mockResolvedValueOnce({ data: { ...copyWorkspace(), memberCopyAvailable: false }, error: null })
      .mockResolvedValueOnce({ data: copyWorkspace(), error: null });
    fireEvent.click(button);
    await waitFor(() => expect(finishCopyRead).toBeTypeOf("function"));
    rerender(<MemberSupportView actor={actor} client={client} refreshKey={1} />);
    await waitFor(() => expect(button).not.toBeInTheDocument());
    rerender(<MemberSupportView actor={actor} client={client} refreshKey={2} />);
    const restored = await screen.findByRole("button", { name: "Save my copy: My emergency notes" });
    expect(restored).not.toHaveAttribute("aria-busy", "true");
    await act(async () => finishCopyRead({ data: copyWorkspace(), error: null }));
    expect(create).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it("retires an in-flight download when a reload refuses the session", async () => {
    const client = clientFor(copyWorkspace());
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:copy");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { rerender } = renderPlain(<MemberSupportView actor={actor} client={client} refreshKey={0} />);
    const button = await screen.findByRole("button", { name: "Save my copy: My emergency notes" });
    let finishCopyRead;
    client.rpc
      .mockReturnValueOnce(new Promise((resolve) => { finishCopyRead = resolve; }))
      .mockResolvedValueOnce({ data: null, error: { code: "42501", message: "forbidden" } });
    fireEvent.click(button);
    await waitFor(() => expect(finishCopyRead).toBeTypeOf("function"));
    rerender(<MemberSupportView actor={actor} client={client} refreshKey={1} />);
    await waitFor(() => expect(button).not.toBeInTheDocument());
    await act(async () => finishCopyRead({ data: copyWorkspace(), error: null }));
    expect(create).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it("keeps the two copy actions separate from the forms and staff contacts", async () => {
    const client = clientFor(copyWorkspace());
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    const notes = await screen.findByRole("button", { name: "Save my copy: My emergency notes" });
    expect(notes.closest("form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "HR contact" }));
    expect(screen.getByRole("button", { name: "Save my copy: My HR contacts" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("You have no HR entries of your own to copy.")).toBeVisible();
    expect(screen.getByText("Drafted")).toBeVisible();
  });
});

describe("Member Support history clock", () => {
  it.each([
    ["en", "Accommodations", "HR contact", "Handoffs", /Nov 19/],
    ["es", "Adaptaciones", "Contacto de RR. HH.", "Traspasos", /19 nov/],
  ])("uses the reader’s group date for history in %s", async (lang, accommodations, hr, handoffs, date) => {
    const at = "2026-11-20T05:30:00Z";
    const zones = normalizeGroupTimeZones({
      released: true,
      organization: { timeZone: "Europe/Berlin" },
      chapters: [{ chapterId: "ch-1", timeZone: "America/Chicago" }],
      memberClock: { chapterId: "ch-1", timeZone: "America/Los_Angeles" },
    });
    const data = richWorkspace();
    data.emergencyChecklists[0] = { ...data.emergencyChecklists[0], status: "alerted", alertedAt: at, stewardsNotified: 1 };
    data.accommodations[0].submittedAt = at;
    data.hrContacts[0].occurredAt = at;
    const client = { rpc: vi.fn(async (name) => name === "list_member_handoffs_v2"
      ? { data: { items: [{ id: "handoff-1", memberId: USER, memberName: "Morgan Member", status: "pending", createdAt: at }], nextCursor: null }, error: null }
      : { data, error: null }) };
    renderPlain(<LanguageProvider lang={lang}>
      <GroupTimeZonesProvider value={{ zones }}>
        <MemberSupportView actor={{ ...staffActor, chapterId: "ch-1" }} client={client} />
      </GroupTimeZonesProvider>
    </LanguageProvider>);
    const clock = new RegExp(`${date.source}.*9:30.*PST$`);
    expect(await screen.findByText(date)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: accommodations }));
    expect(await screen.findByText(date)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: hr }));
    expect(await screen.findByText(clock)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: handoffs }));
    expect(await screen.findByText(clock)).toBeVisible();
  });
});

async function renderReadyChecklist(client, alt, lang) {
  // The form appears before the effect that initializes its draft has run.
  await act(async () => {
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} alt={alt} /></LanguageProvider>);
  });
}

describe("worker support web workspace", () => {
  // #12333 (Hardening): a value with no catalogue label reads as the translated
  // "Not listed", never as the stored value with underscores swapped for
  // spaces. The row normalizers in features/memberSupport/authorization.js
  // already coerce every such field to a known value, so this guards the view
  // itself: no fallback may print the stored value.
  it("never prints a stored value with its underscores swapped for spaces", () => {
    const source = readFileSync("src/views/MemberSupportView.jsx", "utf8");
    expect(source).not.toMatch(/replaceAll\(\s*["']_["']\s*,\s*["'] ["']\s*\)/);
    expect(source).not.toMatch(/\|\|\s*label\(/);
    expect(source).toMatch(/function machineLabel\(map, value, unlisted\) \{\n {2}return map\?\.\[value\] \|\| unlisted;/);
    for (const call of source.match(/machineLabel\((?:[^()]|\([^()]*\))*\)/g).filter((call) => !call.startsWith("machineLabel(map,"))) {
      expect(call, call).toMatch(/unlisted\)$/);
    }
    expect(source).toContain('unlisted: "Not listed",');
    expect(source).toContain('unlisted: "Sin especificar",');
  });

  it("shows saved mentorship notes beyond the fourth", async () => {
    const seed = richWorkspace();
    seed.mentorshipPairs[0].notes = Array.from({ length: 6 }, (_, index) => ({
      id: `note-${index + 1}`, authorLabel: "Morgan", body: `Mentorship note ${index + 1}`,
    }));
    renderPlain(<LanguageProvider lang="en"><MemberSupportView actor={staffActor} client={clientFor(seed)} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Mentorship" }));
    expect(screen.getAllByText(/^Mentorship note \d$/)).toHaveLength(6);
    expect(screen.getByText("Mentorship note 6")).toBeVisible();
  });

  it.each([
    ["en", "Mentorship", "Next", "Previous", "Showing 6–7 of 7", "New note for Mentee 1"],
    ["es", "Mentoría", "Siguiente", "Anterior", "Mostrando 6–7 de 7", "Nueva nota para Mentee 1"],
  ])("limits the full mentorship cards and keeps a pair's draft when paging (%s)", async (lang, tab, next, previous, range, noteLabel) => {
    const seed = richWorkspace();
    seed.mentorshipPairs = Array.from({ length: 7 }, (_, index) => ({
      ...seed.mentorshipPairs[0], id: `pair-${index + 1}`, menteeLabel: `Mentee ${index + 1}`,
    }));
    const client = clientFor(seed);
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={staffActor} client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    const first = "Morgan Member → Mentee 1";
    expect(screen.getByText(first)).toBeInTheDocument();
    expect(screen.queryByText("Morgan Member → Mentee 6")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: noteLabel }), { target: { value: "A draft for this pair" } });
    const pager = within(screen.getByRole("navigation"));
    fireEvent.click(pager.getByRole("button", { name: next }));
    expect(screen.getByText("Morgan Member → Mentee 7")).toBeInTheDocument();
    expect(screen.queryByText(first)).not.toBeInTheDocument();
    expect(pager.getByText(range)).toBeInTheDocument();
    fireEvent.click(pager.getByRole("button", { name: previous }));
    expect(screen.getByRole("textbox", { name: noteLabel })).toHaveValue("A draft for this pair");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps rows and the selected tab across an equal-actor re-render", async () => {
    const model = workspace({
      accommodations: [
        { id: "request-own", memberUserId: USER, memberLabel: "Morgan Member", canReview: true, requestType: "schedule", description: "Earlier shift", status: "submitted", submittedAt: "2026-08-01T12:00:00.000Z" },
      ],
      accommodationSummary: { total: 1, open: 1, approved: 0, denied: 0, withdrawn: 0 },
    });
    const client = clientFor(model);
    const { rerender } = renderPlain(<MemberSupportView actor={{ ...actor }} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "Accommodations" }));
    expect(screen.getByText("Earlier shift")).toBeInTheDocument();
    expect(client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace")).toHaveLength(1);

    rerender(<MemberSupportView actor={{ ...actor }} client={client} />);
    await Promise.resolve();
    expect(client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace")).toHaveLength(1);
    expect(screen.getByText("Earlier shift")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Accommodation requests" })).toBeInTheDocument();

    rerender(<MemberSupportView actor={{ ...actor, userId: "99999999-9999-4999-8999-999999999999" }} client={client} />);
    await waitFor(() => expect(client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace")).toHaveLength(2));
  });

  // BUG-UG-MEMBER-SUPPORT-RPCS-REQUIRE-HOME-CHAPTER-FOR-CHAPTERLESS-STAFF-20260921.
  // An organization administrator with no chapter membership reaches the desk
  // with chapterId null. Once get_my_chapter_memberships reports the
  // organization-level selected row, the desk must open rather than paint
  // "Organization setup is still empty".
  it("opens the desk for chapterless single-organization staff", async () => {
    const chapterlessStaff = {
      ...actor,
      chapterId: null,
      selectedHat: "admin",
      organizationRoles: ["admin"],
      mfaSatisfied: true,
    };
    const client = clientFor(workspace({ staff: true }));
    renderPlain(<MemberSupportView actor={chapterlessStaff} client={client} />);
    expect(await screen.findByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
    expect(screen.queryByText("Organization setup is still empty")).not.toBeInTheDocument();
    expect(screen.queryByText("Worker support could not be loaded")).not.toBeInTheDocument();
    expect(client.rpc).toHaveBeenCalledWith("get_member_support_workspace", { p_selected_hat: "admin" });
  });

  // The workspace opening does not make a handoff possible: a handoff writes a
  // chapter. The server now says so, and the desk must repeat that sentence
  // instead of the generic "That change could not be saved."
  it("repeats the server's chapter-required refusal verbatim", async () => {
    const chapterRequired = Object.assign(
      new Error("A handoff records a chapter. Select a chapter before transferring responsibility for a member."),
      { code: "42501" },
    );
    const client = {
      rpc: vi.fn(async (name) => {
        if (name === "get_member_support_workspace") return { data: workspace(), error: null };
        return { data: null, error: chapterRequired };
      }),
    };
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    const save = screen.getByRole("button", { name: "Save progress" });
    fireEvent.click(save);
    expect(await within(save.closest("form")).findByRole("alert")).toHaveTextContent(
      "Select a campaign before transferring responsibility for a worker.",
    );
    expect(screen.queryByText("That change could not be saved.")).not.toBeInTheDocument();
  });

  it.each([
    { lang: "en", tab: "Handoffs", expected: "A handoff records a campaign. Select a campaign before transferring responsibility for a worker." },
    { lang: "es", tab: "Traspasos", expected: "Un traspaso se registra en una campaña. Selecciona una campaña antes de transferir la responsabilidad de un trabajador." },
  ])("uses the reader's chapter wording when the handoff cannot be sent ($lang)", async ({ lang, tab, expected }) => {
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") return { data: { items: [], nextCursor: null }, error: null };
      if (name === "search_handoff_members") return { data: [{ userId: "member-2", displayName: "Alex Rivera" }], error: null };
      if (name === "search_handoff_stewards") return { data: [{ userId: "steward-2", displayName: "Taylor Park" }], error: null };
      if (name === "initiate_member_handoff") return {
        data: null, error: { code: "42501", message: "A handoff records a chapter. Select a chapter before transferring responsibility for a member." },
      };
      throw new Error(`Unexpected RPC ${name}`);
    }) };
    renderPlain(<LanguageProvider lang={lang} labelOverrides={{}}>
      <MemberSupportView actor={staffActor} client={client} />
    </LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    const inputs = screen.getAllByRole("textbox");
    for (const [input, name] of [[inputs[0], "Alex"], [inputs[1], "Taylor"]]) {
      fireEvent.change(input, { target: { value: name } });
      fireEvent.submit(input.closest("form"));
    }
    for (const [name, id] of [["Alex Rivera", "member-2"], ["Taylor Park", "steward-2"]]) {
      const option = await screen.findByRole("option", { name });
      fireEvent.change(option.closest("select"), { target: { value: id } });
    }
    fireEvent.submit(screen.getByRole("option", { name: "Alex Rivera" }).closest("form"));
    expect(await screen.findByText(expected)).toBeVisible();
  });

  // BUG-UG-MEMBER-SUPPORT-RAW-ERROR-TEXT-20261018: a failed save
  // shows the translated failure text, never the database's own message.
  it.each([
    ["en", "That change could not be saved."],
    ["es", "No se pudo guardar ese cambio."],
  ])("shows translated failure text, not a raw database message, after a failed save (%s)", async (lang, expected) => {
    const raw = 'duplicate key value violates unique constraint "member_support_progress_pkey"';
    const client = {
      rpc: vi.fn(async (name) => {
        if (name === "get_member_support_workspace") return { data: workspace(), error: null };
        return { data: null, error: Object.assign(new Error(raw), { code: "23505" }) };
      }),
    };
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} /></LanguageProvider>);
    const save = await screen.findAllByRole("button", { name: lang === "en" ? "Save progress" : "Guardar progreso" });
    fireEvent.click(save[0]);
    expect(await within(save[0].closest("form")).findByRole("alert")).toHaveTextContent(expected);
    expect(screen.queryByText(/duplicate key|member_support_progress_pkey/)).toBeNull();
  });

  it("renders all five workflows with honest empty states", async () => {
    renderPlain(<MemberSupportView actor={actor} client={clientFor(workspace())} />);
    expect(await screen.findByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);

    fireEvent.click(screen.getByRole("button", { name: "Accommodations" }));
    expect(screen.getByRole("heading", { name: "Accommodation requests" })).toBeInTheDocument();
    expect(screen.getByText("No requests yet")).toBeInTheDocument();
    expect(screen.getByText("After you send a request, you can check its status here.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "HR contact" }));
    expect(screen.getByText("HR directory is not configured")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Onboarding" }));
    // REQ-UG-DEFAULT-NEW-MEMBER-ONBOARDING-PROGRAM-20261006: no
    // organization steps means the Union Ground starting list, not an empty page.
    expect(screen.queryByText("No onboarding program is configured")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Getting started" })).toBeInTheDocument();
    for (const step of ["Welcome", "Finish your profile", "Meet your committee contact", "Read the organizing guide"]) expect(screen.getByText(step)).toBeInTheDocument();
    for (const step of ["Meet your steward", "Read the member guide"]) expect(screen.queryByText(step)).toBeNull();
    expect(screen.getByText(/When your campaign turns on its own steps, they replace this list/)).toBeInTheDocument();
    // The chapter is checked where each platform shows
    // it, and the last step names the seeded lesson.
    expect(screen.getByText(/Then check your campaign \(in Settings on the web, at the top of Home in the app\)/)).toBeInTheDocument();
    expect(screen.getByText(/Open Organizing rights and start with the first lesson/)).toBeInTheDocument();
    // Content only: nothing to start or complete, so nothing is written for it.
    expect(screen.queryByRole("button", { name: "Start my onboarding plan" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Mentorship" }));
    expect(screen.getByText("No mentorship pair yet")).toBeInTheDocument();
  });

  it.each([
    ["en", "Onboarding", "Getting started", ["Welcome", "Finish your profile", "Meet your committee contact", "Read the organizing guide"], "Open Organizing rights and start with the first lesson", "Use Find my committee contact on Home"],
    ["es", "Incorporación", "Primeros pasos", ["Bienvenida", "Completa tu perfil", "Conoce a tu contacto del comité", "Lee la guía de organización"], "Abre Derechos de organización y empieza por la primera lección", "Usa Encontrar mi contacto del comité en Inicio"],
  ])("links every built-in onboarding step in %s without creating a plan", async (lang, tab, eyebrow, titles, guideInstruction, stewardInstruction) => {
    const client = clientFor(workspace());
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} /></LanguageProvider>);
    const onboardingTab = await screen.findByRole("button", { name: tab });
    fireEvent.click(onboardingTab);
    const panel = document.querySelector('[aria-labelledby="member-support-onboarding-title"]');
    expect(panel.querySelector(".member-support-eyebrow")).toHaveTextContent(eyebrow);
    const destinations = ["/m", "/m/settings", "/m", "/m/rights"];
    expect(within(panel).getAllByRole("link")).toHaveLength(4);
    titles.forEach((title, index) => {
      expect(within(panel).getByRole("link", { name: new RegExp(`^${title}`) })).toHaveAttribute("href", destinations[index]);
    });
    expect(within(panel).getByRole("link", { name: new RegExp(`^${titles[2]}`) })).toHaveTextContent(stewardInstruction);
    expect(within(panel).getByRole("link", { name: new RegExp(`^${titles.at(-1)}`) })).toHaveTextContent(guideInstruction);
    expect(client.rpc.mock.calls.every(([name]) => name === "get_member_support_workspace")).toBe(true);
  });

  // BUG-UG-ONBOARDING-LINKS-PRESERVE-WORKSPACE-CONTEXT-20261020: the
  // built-in steps hop in place through the shell's navigate and keep the demo
  // query in their hrefs; a modified click stays the browser's.
  it("opens built-in onboarding steps in place and keeps the workspace context", async () => {
    window.history.replaceState({}, "", "/m/support/onboarding?demo=1");
    try {
      const onNavigate = vi.fn();
      renderPlain(<LanguageProvider lang="en"><MemberSupportView actor={actor} client={clientFor(workspace())} onNavigate={onNavigate} /></LanguageProvider>);
      fireEvent.click(await screen.findByRole("button", { name: "Onboarding" }));
      const panel = document.querySelector('[aria-labelledby="member-support-onboarding-title"]');
      const links = within(panel).getAllByRole("link");
      expect(links.map((link) => link.getAttribute("href"))).toEqual(["/m?demo=1", "/m/settings?demo=1", "/m?demo=1", "/m/rights?demo=1"]);
      const plain = fireEvent.click(links[1]);
      expect(plain).toBe(false);
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith("settings", "/m/settings");
      const modified = fireEvent.click(links[3], { ctrlKey: true });
      expect(modified).toBe(true);
      expect(onNavigate).toHaveBeenCalledTimes(1);
      expect(fireEvent.click(links[0])).toBe(false);
      expect(onNavigate).toHaveBeenLastCalledWith("today", "/m");
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("submits a canonical accommodation RPC without client-supplied tenant scope", async () => {
    const client = clientFor(workspace());
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "Accommodations" }));
    fireEvent.change(screen.getByLabelText("Request type"), { target: { value: "remote_work" } });
    fireEvent.change(screen.getByLabelText(/^What change or support are you requesting\?/), { target: { value: "Two remote mornings during recovery." } });
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith(
      "create_member_accommodation_request",
      expect.objectContaining({
        p_request_type: "remote_work",
        p_description: "Two remote mornings during recovery.",
      }),
    ));
    const mutationArgs = client.rpc.mock.calls.find(([name]) => name === "create_member_accommodation_request")[1];
    expect(mutationArgs).not.toHaveProperty("organization_id");
    expect(mutationArgs).not.toHaveProperty("p_organization_id");
    expect(mutationArgs).not.toHaveProperty("p_member_user_id");
    expect(await screen.findByText("Accommodation request submitted.")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByLabelText(/^What change or support are you requesting\?/)).toHaveValue("");
    expect(client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace")).toHaveLength(2);
  });

  it.each([
    [false, "en", "Accommodations", "Submit request", "That change could not be saved.", "Accommodation request submitted."],
    [true, "es", "Abrir Adaptaciones", "Enviar solicitud", "No se pudo guardar ese cambio.", "Solicitud de adaptación enviada."],
  ])("keeps the accommodation request result in its form (alternate=%s, %s)", async (alt, lang, tab, label, refusal, receipt) => {
    const model = workspace();
    const submit = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "fixture", message: "refused" } })
      .mockResolvedValue({ data: { saved: true }, error: null });
    const client = { rpc: vi.fn((name, args) => name === "create_member_accommodation_request"
      ? submit(args)
      : Promise.resolve({ data: model, error: null })) };
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} alt={alt} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    const button = screen.getByRole("button", { name: label });
    const form = within(button.closest("form"));
    const description = form.getByRole("textbox");
    const draft = "A later start would help with my commute.";
    fireEvent.change(description, { target: { value: draft } });
    button.focus();
    fireEvent.click(button);

    expect(await form.findByRole("alert")).toHaveTextContent(refusal);
    expect(screen.getAllByText(refusal)).toHaveLength(1);
    expect(description).toHaveValue(draft);
    expect(button).toHaveFocus();

    fireEvent.click(button);
    expect(await form.findByText(receipt)).toHaveAttribute("aria-live", "polite");
    expect(screen.getAllByText(receipt)).toHaveLength(1);
    expect(form.queryByRole("alert")).not.toBeInTheDocument();
    expect(description).toHaveValue("");
    expect(button).toHaveFocus();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
  });

  it("shows staff-only operation controls only for an explicitly selected authorized hat", async () => {
    const model = workspace({
      staff: true,
      hrDirectory: { id: ORG, name: "People Support", enabled: true },
      mentorshipDirectory: [
        { userId: USER, label: "Morgan Member" },
        { userId: "33333333-3333-4333-8333-333333333333", label: "Alex Staff" },
      ],
    });
    const { unmount } = renderPlain(<MemberSupportView actor={actor} client={clientFor(model)} />);
    fireEvent.click(await screen.findByRole("button", { name: "HR contact" }));
    expect(screen.queryByText("Configure HR directory")).not.toBeInTheDocument();
    unmount();

    renderPlain(<MemberSupportView actor={staffActor} client={clientFor(model)} />);
    expect(await screen.findByRole("heading", { name: "Open committee member alerts" })).toBeInTheDocument();
    expect(screen.getByText("No open alerts")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "HR contact" }));
    expect(screen.getByText("Configure HR directory")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mentorship" }));
    expect(screen.getByRole("heading", { name: "Create a pairing" })).toBeInTheDocument();
  });

  it("renders every bounded unavailable state and retries a missing deployment", async () => {
    const cases = [
      [{ data: { state: "empty" }, error: null }, "Organization setup is still empty"],
      [{ data: { state: "ready", organizationId: "other" }, error: null }, "Worker support isn't open to this role"],
      [{ data: null, error: { code: "42501", message: "MFA required" } }, "Two-step sign-in required"],
      [{ data: null, error: { code: "PGRST202" } }, "Worker support isn't available right now"],
      [{ data: null, error: new Error("offline") }, "Worker support could not be loaded"],
    ];

    for (const [result, heading] of cases) {
      const client = { rpc: vi.fn().mockResolvedValue(result) };
      const { unmount } = renderPlain(<MemberSupportView actor={actor} client={client} />);
      expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
      unmount();
    }

    const retryClient = { rpc: vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } })
      .mockResolvedValue({ data: workspace(), error: null }) };
    renderPlain(<MemberSupportView actor={actor} client={retryClient} />);
    expect(await screen.findByRole("heading", { name: "Worker support isn't available right now" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
  });

  it("announces a failed load assertively and keeps the other bounded states polite", async () => {
    const polite = [
      [{ data: { state: "empty" }, error: null }, "Organization setup is still empty"],
      [{ data: { state: "ready", organizationId: "other" }, error: null }, "Worker support isn't open to this role"],
      [{ data: null, error: { code: "42501", message: "MFA required" } }, "Two-step sign-in required"],
      [{ data: null, error: { code: "PGRST202" } }, "Worker support isn't available right now"],
    ];
    for (const [result, heading] of polite) {
      const { unmount } = renderPlain(<MemberSupportView actor={actor} client={{ rpc: vi.fn().mockResolvedValue(result) }} />);
      const card = (await screen.findByRole("heading", { name: heading })).closest("section");
      expect(card).toHaveAttribute("role", "status");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      unmount();
    }

    // A mapped load failure and an unmapped state that falls back to the error
    // copy (a 22023 reply becomes "invalid_input") both interrupt the reader.
    const failures = [
      { data: null, error: new Error("offline") },
      { data: null, error: { code: "22023", message: "invalid input syntax" } },
    ];
    for (const result of failures) {
      const { unmount } = renderPlain(<MemberSupportView actor={actor} client={{ rpc: vi.fn().mockResolvedValue(result) }} />);
      const loadingCard = screen.getByText("Loading worker support…").closest("section");
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Worker support could not be loaded");
      expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
      // A role swapped onto the element the polite loading card already owned
      // is not announced, so the failure card must be a freshly inserted node.
      expect(alert).not.toBe(loadingCard);
      unmount();
    }
  });

  it.each([
    [false, "en", "Save progress", "Emergency scenario", "That change could not be saved.", "Checklist progress saved."],
    [true, "es", "Guardar progreso", "Escenario de emergencia", "No se pudo guardar ese cambio.", "Progreso de la lista guardado."],
  ])("keeps the checklist save result beside its controls (alternate=%s, %s)", async (alt, lang, label, scenarios, refusal, receipt) => {
    let model = workspace();
    const save = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "fixture", message: "refused" } })
      .mockImplementation(async (args) => {
        model = workspace({ emergencyChecklists: [{ id: "saved", memberUserId: USER, scenario: args.p_scenario,
          completedSteps: args.p_completed_steps, notes: args.p_notes, status: "draft" }] });
        return { data: { saved: true }, error: null };
      });
    const client = { rpc: vi.fn((name, args) => name === "save_member_emergency_checklist"
      ? save(args) : Promise.resolve({ data: model, error: null })) };
    await renderReadyChecklist(client, alt, lang);
    const button = await screen.findByRole("button", { name: label });
    const form = within(button.closest("form"));
    const note = form.getByRole("textbox");
    const step = form.getAllByRole("checkbox")[0];
    fireEvent.change(note, { target: { value: "My meeting notes." } });
    fireEvent.click(step);
    button.focus();
    fireEvent.click(button);
    expect(await form.findByRole("alert")).toHaveTextContent(refusal);
    expect(screen.getAllByText(refusal)).toHaveLength(1);
    expect(note).toHaveValue("My meeting notes.");
    expect(step).toBeChecked();
    expect(button).toHaveFocus();

    fireEvent.click(button);
    expect(await form.findByText(receipt)).toHaveAttribute("aria-live", "polite");
    expect(screen.getAllByText(receipt)).toHaveLength(1);
    expect(form.queryByRole("alert")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
    fireEvent.click(within(screen.getByRole("group", { name: scenarios })).getAllByRole("button")[1]);
    expect(screen.queryByText(receipt)).not.toBeInTheDocument();
  });

  it.each([
    [false, "en", "Alert a committee member now", "Committee member alerted", "Mark alert resolved", "Your alert could not be confirmed. A committee member may not have it. Check your connection, then press Check my alert.", "Urgent committee member alert sent."],
    [true, "es", "Alertar a un miembro del comité ahora", "Alerta enviada a un miembro del comité", "Marcar alerta como resuelta", "No pudimos confirmar tu alerta. Es posible que ningún miembro del comité la tenga. Revisa tu conexión y toca Comprobar mi alerta.", "Alerta urgente enviada a un miembro del comité."],
  ])("keeps an emergency steward alert result with its action (alternate=%s, %s)", async (alt, lang, label, alerted, resolve, refusal, receipt) => {
    let model = workspace();
    const send = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "fixture", message: "refused" } })
      .mockImplementation(async (args) => {
        model = workspace({ emergencyChecklists: [{ id: checklist, attemptId: wire.a, memberUserId: USER, scenario: args.p_scenario,
          completedSteps: args.p_completed_steps, notes: args.p_notes, status: "alerted", stewardsNotified: 2 }] });
        return { data: { ...sentAlert, stewardsNotified: 2 }, error: null };
      });
    const client = { rpc: vi.fn(async (name, args) => {
      if (name === "alert_member_emergency_steward") return send(args);
      if (name === wire.resolve) {
        model = workspace({ emergencyChecklists: model.emergencyChecklists.map((item) => ({ ...item, status: "resolved" })) });
        return resolveReceipt;
      }
      return { data: model, error: null };
    }) };
    await renderReadyChecklist(client, alt, lang);
    const button = await screen.findByRole("button", { name: label });
    const form = within(button.closest("form"));
    const note = form.getByRole("textbox");
    const step = form.getAllByRole("checkbox")[0];
    fireEvent.change(note, { target: { value: "My meeting notes." } });
    fireEvent.click(step);
    button.focus();
    fireEvent.click(button);

    const alert = await screen.findByText(refusal);
    expect(alert).toHaveAttribute("role", "alert");
    expect(button.closest("form")).toContainElement(alert);
    expect(screen.getAllByText(refusal)).toHaveLength(1);
    expect(note).toHaveValue("My meeting notes.");
    expect(step).toBeChecked();
    expect(button).toHaveFocus();

    fireEvent.click(button);
    const confirmed = await form.findByText(receipt);
    expect(confirmed).toHaveAttribute("aria-live", "polite");
    await waitFor(() => expect(form.getByRole("button", { name: alerted })).toBeDisabled());
    expect(confirmed).toHaveFocus();
    expect(screen.getAllByText(receipt)).toHaveLength(1);
    expect(form.queryByRole("alert")).not.toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(2);
    // Each press says which saved text the notes were written over, and the
    // second one names the first, whose answer may have been lost (#16060).
    const expected = (sent) => ({ p_scenario: "disciplinary_meeting", p_completed_steps: [0], p_notes: "My meeting notes.",
      p_idempotency_key: expect.any(String), p_expected: { notes: "", completed_steps: [], sent } });
    expect(send).toHaveBeenNthCalledWith(1, expected([]));
    expect(send).toHaveBeenNthCalledWith(2, expected([{ notes: "My meeting notes.", completed_steps: [0] }]));

    const resolveButton = await form.findByRole("button", { name: resolve });
    await waitFor(() => expect(resolveButton).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(resolveButton);
    await waitFor(() => expect(screen.queryByText(receipt)).not.toBeInTheDocument());
  });

  // #13805 (standards W1, W2, 2.1): the server's notice reaches only the
  // stewards who cover the member, so an alert can reach nobody. The page then
  // says so at once, with what to say and who else to reach; it never reads
  // "Steward alerted" or "Urgent Steward alert sent.", and the alert can be
  // sent again.
  it.each([
    [false, "en", {
      button: "Alert a committee member now", sent: "Urgent committee member alert sent.", alerted: "Committee member alerted", saved: "Checklist progress saved.",
      title: "No committee member could be notified.", told: "Your checklist and notes are saved, but nobody was told about this alert.",
      say: "Read the script out loud and ask for a coworker to be present; the employer may say no. Reach an organizer or, if a union is already recognized, its representative. Your campaign Admin can name a committee member.",
      chip: "No committee member notified",
    }],
    [true, "es", {
      button: "Alertar a un miembro del comité ahora", sent: "Alerta urgente enviada a un miembro del comité.", alerted: "Alerta enviada a un miembro del comité", saved: "Progreso de la lista guardado.",
      title: "No se pudo avisar a nadie con el rol de miembro del comité.", told: "Tu lista y tus notas están guardadas, pero nadie recibió esta alerta.",
      say: "Lee el guion en voz alta y pide que te acompañe alguien de tu trabajo; el empleador puede negarse. Contacta a un organizador o, si ya hay un sindicato reconocido, a su representante. Cualquier Administrador/a de tu campaña puede nombrar a alguien como miembro del comité.",
      chip: "Sin aviso a un miembro del comité",
    }],
  ])("tells the member at once when no steward could be notified (alternate=%s, %s)", async (alt, lang, text) => {
    let model = workspace();
    const send = vi.fn(async (args) => {
      model = workspace({ emergencyChecklists: [{ id: checklist, attemptId: wire.a, memberUserId: USER, scenario: args.p_scenario,
        completedSteps: args.p_completed_steps, notes: args.p_notes, status: "alerted", stewardsNotified: 0 }] });
      return { data: { ...sentAlert, alertedAt: "2026-12-10T20:00:00Z", stewardsNotified: 0 }, error: null };
    });
    const client = { rpc: vi.fn(async (name, args) => (name === "alert_member_emergency_steward" ? send(args) : { data: model, error: null })) };
    await renderReadyChecklist(client, alt, lang);
    const button = await screen.findByRole("button", { name: text.button });
    const form = within(button.closest("form"));
    fireEvent.click(button);

    const notice = await form.findByRole("alert");
    expect(notice).toHaveTextContent(text.title);
    expect(notice).toHaveTextContent(text.told);
    expect(notice).toHaveTextContent(text.say);
    expect(await form.findByText(text.saved)).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByText(text.sent)).toBeNull();
    expect(screen.queryByText(text.alerted)).toBeNull();
    await waitFor(() => expect(form.getByRole("button", { name: text.button })).toBeEnabled());
    const chip = button.closest("section").querySelector(".member-support-panel__heading .member-support-status");
    expect(chip.textContent.startsWith(text.chip)).toBe(true);

    fireEvent.click(form.getByRole("button", { name: text.button }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });

  it("shows the no-steward answer at once even when the reloaded page does not carry the count", async () => {
    let model = workspace();
    const client = { rpc: vi.fn(async (name, args) => {
      if (name !== "alert_member_emergency_steward") return { data: model, error: null };
      model = workspace({ emergencyChecklists: [{ id: checklist, attemptId: wire.a, memberUserId: USER, scenario: args.p_scenario,
        completedSteps: [], notes: "", status: "alerted" }] });
      return { data: { ...sentAlert, stewardsNotified: 0 }, error: null };
    }) };
    await renderReadyChecklist(client, false, "en");
    fireEvent.click(await screen.findByRole("button", { name: "Alert a committee member now" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No committee member could be notified.");
    expect(screen.queryByText("Committee member alerted")).toBeNull();
    expect(screen.queryByText("Urgent committee member alert sent.")).toBeNull();
  });

  // #13988: the answer comes from the alert call itself, keyed by its
  // scenario. A reload that never answers, or fails and puts the error card
  // above the checklist, does not hide it (#16060: the checklist stays).
  it.each(["held", "rejected"])("tells the member nobody was notified when the reload after the alert is %s", async (kind) => {
    let reads = 0;
    const client = { rpc: vi.fn((name) => {
      if (name === "alert_member_emergency_steward") {
        return Promise.resolve({ data: { ...sentAlert, alertedAt: "2026-12-10T20:00:00Z", stewardsNotified: 0 }, error: null });
      }
      reads += 1;
      if (reads === 1) return Promise.resolve({ data: workspace(), error: null });
      return kind === "held" ? new Promise(() => {}) : Promise.resolve({ data: null, error: { message: "offline" } });
    }) };
    await renderReadyChecklist(client, false, "en");
    fireEvent.click(await screen.findByRole("button", { name: "Alert a committee member now" }));

    const title = await screen.findByText("No committee member could be notified.");
    const block = title.closest("[data-alert-reach]");
    expect(block).toHaveAttribute("role", "alert");
    expect(block).toHaveAttribute("data-scenario", "disciplinary_meeting");
    expect(within(block).getByText("Your checklist and notes are saved, but nobody was told about this alert.")).toBeInTheDocument();
    expect(within(block).getByText(/ask for a coworker to be present; the employer may say no/)).toBeInTheDocument();
    expect(screen.queryByText("Committee member alerted")).toBeNull();
    expect(screen.queryByText("Urgent committee member alert sent.")).toBeNull();
    if (kind === "rejected") await waitFor(() => expect(document.querySelector('.member-support-state[data-state="error"]')).not.toBeNull());
    // The panel still shows the stale read; its chip follows the alert's answer, said once.
    const panel = screen.getByRole("heading", { name: "Emergency rights checklist" }).closest("section");
    expect(panel.querySelector(".member-support-panel__heading .member-support-status").textContent.startsWith("No committee member notified")).toBe(true);
    expect(panel.contains(screen.getByText("No committee member could be notified."))).toBe(true);
    expect(screen.getByRole("button", { name: "Alert a committee member now" })).toBeEnabled();
    expect(reads).toBe(2);
  });

  // #13988: sending a resolved checklist again answers
  // with the new attempt's time, later than the old resolved state, so the
  // stale read still on screen does not hide that nobody was notified.
  it("tells the member nobody was notified when a resolved checklist is sent again and the reload is held", async () => {
    let reads = 0;
    const resolved = workspace({ emergencyChecklists: [{ id: checklist, attemptId: wire.b, memberUserId: USER, scenario: "disciplinary_meeting",
      status: "resolved", completedSteps: [0], notes: "", alertedAt: "2026-12-10T18:00:00Z", resolvedAt: "2026-12-10T19:00:00Z", stewardsNotified: 1 }] });
    const client = { rpc: vi.fn((name) => {
      if (name === "alert_member_emergency_steward") {
        return Promise.resolve({ data: { ...sentAlert, alertedAt: "2026-12-10T20:00:00Z", stewardsNotified: 0 }, error: null });
      }
      reads += 1;
      return reads === 1 ? Promise.resolve({ data: resolved, error: null }) : new Promise(() => {});
    }) };
    await renderReadyChecklist(client, false, "en");
    const panel = (await screen.findByRole("heading", { name: "Emergency rights checklist" })).closest("section");
    const chip = panel.querySelector(".member-support-panel__heading .member-support-status");
    expect(chip.textContent.startsWith("Alert resolved")).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "Alert a committee member now" }));

    const block = (await within(panel).findByText("No committee member could be notified.")).closest("[data-alert-reach]");
    expect(block).toHaveAttribute("role", "alert");
    expect(chip.textContent.startsWith("No committee member notified")).toBe(true);
    expect(screen.queryByText("Committee member alerted")).toBeNull();
    expect(reads).toBe(2);
  });

  // #13988: once a successful read has shown the alert's own
  // state (here, resolved after it), a later failed read does not bring the
  // old no-steward warning back beside the error card.
  it("does not bring back a no-steward answer a later read replaced when a following read fails", async () => {
    let reads = 0;
    const after = workspace({ emergencyChecklists: [{ id: checklist, attemptId: wire.a, memberUserId: USER, scenario: "disciplinary_meeting",
      status: "resolved", completedSteps: [], notes: "", alertedAt: "2026-12-10T20:00:00Z", resolvedAt: "2026-12-10T20:05:00Z", stewardsNotified: 0 }] });
    const client = { rpc: vi.fn((name) => {
      if (name === "alert_member_emergency_steward") {
        return Promise.resolve({ data: { ...sentAlert, alertedAt: "2026-12-10T20:00:00Z", stewardsNotified: 0 }, error: null });
      }
      if (name !== "get_member_support_workspace") return Promise.resolve({ data: { saved: true }, error: null });
      reads += 1;
      if (reads === 1) return Promise.resolve({ data: workspace(), error: null });
      if (reads === 2) return Promise.resolve({ data: after, error: null });
      return Promise.resolve({ data: null, error: { message: "offline" } });
    }) };
    await renderReadyChecklist(client, false, "en");
    fireEvent.click(await screen.findByRole("button", { name: "Alert a committee member now" }));
    const panel = screen.getByRole("heading", { name: "Emergency rights checklist" }).closest("section");
    await waitFor(() => expect(panel.querySelector(".member-support-panel__heading .member-support-status").textContent.startsWith("Alert resolved")).toBe(true));
    expect(within(panel).queryByText("No committee member could be notified.")).toBeNull();

    fireEvent.click(within(panel).getByRole("button", { name: "Save progress" }));
    await waitFor(() => expect(document.querySelector('.member-support-state[data-state="error"]')).not.toBeNull());
    expect(screen.queryByText("No committee member could be notified.")).toBeNull();
    expect(reads).toBe(3);
  });

  it.each([
    ["unsafe_work", /Unsafe work/, ["Move away from immediate danger when you can do so safely.", "Notify the appropriate emergency or workplace safety contact.", "Your campaign Admin can name a committee member."]],
    ["pre_discipline_response", /Pre-discipline response/, ["Confirm the response deadline.", "Your campaign Admin can name a committee member."]],
  ])("gives the %s steps when a reloaded alert reached nobody", async (scenario, choice, lines) => {
    const client = clientFor(richWorkspace({ emergencyChecklists: [{ id: "checklist-own", memberUserId: USER, memberLabel: "Morgan Member",
      scenario, status: "alerted", completedSteps: [0], notes: "", alertedAt: "2026-12-10T20:00:00Z", stewardsNotified: 0 }] }));
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: choice }));
    const notice = await screen.findByText("No committee member could be notified.");
    const block = notice.closest("[data-alert-reach]");
    // Read on a later visit, the answer is shown but not announced again.
    expect(block).not.toHaveAttribute("role");
    for (const line of lines) expect(within(block).getByText(line)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Alert a committee member now" })).toBeEnabled();
    expect(screen.queryByText("Committee member alerted")).toBeNull();
  });

  // An alert sent before the server counted its recipients has no count and
  // keeps the earlier reading; the staff list names an open alert that
  // reached nobody as such.
  it("keeps the earlier reading for an alert with no count and names one that reached nobody", async () => {
    const client = clientFor(richWorkspace({ emergencyChecklists: [
      { id: "checklist-own", memberUserId: USER, memberLabel: "Morgan Member", scenario: "disciplinary_meeting",
        status: "alerted", completedSteps: [0], notes: "", alertedAt: "not-a-date" },
      { id: "checklist-alert", memberUserId: "member-2", memberLabel: "Alex Member", scenario: "unsafe_work",
        status: "alerted", completedSteps: [0, 1], notes: "Needs a call", stewardsNotified: 0 },
    ] }));
    renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    const panel = (await screen.findByRole("heading", { name: "Emergency rights checklist" })).closest("section");
    expect(panel.querySelector(".member-support-panel__heading .member-support-status").textContent).toBe("Committee member alerted");
    expect(within(panel).getByRole("button", { name: "Committee member alerted" })).toBeDisabled();
    expect(within(panel).queryByText("No committee member could be notified.")).toBeNull();
    expect(screen.getByText("No committee member notified", { selector: ".member-support-status" })).toBeInTheDocument();
  });

  it("operates emergency, accommodation, and HR staff workflows", async () => {
    const client = clientFor(richWorkspace());
    renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    expect(await screen.findByText("Alex Member")).toBeInTheDocument();
    expect(screen.getByText("Needs a call")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resolve alert" }));
    await waitForMutation(client, wire.resolve);
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.change(screen.getByLabelText(/^Private incident notes/), { target: { value: "Updated draft" } });
    const saveProgress = screen.getByRole("button", { name: "Save progress" });
    fireEvent.click(saveProgress);
    expect(await within(saveProgress.closest("form")).findByText("Checklist progress saved.")).toHaveAttribute("aria-live", "polite");
    await waitFor(() => expect(saveProgress).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(screen.getByRole("button", { name: "Alert a committee member now" }));
    await waitForMutation(client, "alert_member_emergency_steward");
    fireEvent.click(screen.getByRole("button", { name: /Unsafe work/ }));
    expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Accommodations" }));
    // #9928: the status badge and the staff status option both read the same
    // word; #13840 names the employer, who decides the request.
    expect(screen.getAllByText("Approved by the employer").some((node) => node.classList.contains("member-support-status"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw request" }));
    await waitForMutation(client, "transition_member_accommodation_request");
    // #12795 (U10-102): the staff row opens from Update status instead of
    // standing open under every request.
    expect(screen.queryByLabelText("Status for Alex Member")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Update status for Alex Member" }));
    fireEvent.change(screen.getByLabelText("Status for Alex Member"), { target: { value: "denied" } });
    // #13072 (U10-R2-22): the staff note is a growing textarea, so a prefilled
    // note ("...delivery scheduled for June 2...") is never cut inside a
    // one-line field.
    // #13840: once Denied is chosen the note is the denial's reason the member
    // reads, and the box is named for it.
    expect(screen.getByLabelText("Reason for Alex Member (the worker reads this)").tagName).toBe("TEXTAREA");
    expect(screen.getByLabelText("Reason for Alex Member (the worker reads this)")).toHaveAttribute("rows", "2");
    fireEvent.change(screen.getByLabelText("Reason for Alex Member (the worker reads this)"), { target: { value: "More information required" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Update" }).at(-1));
    await waitForMutation(client, "transition_member_accommodation_request", 2);

    fireEvent.click(screen.getByRole("button", { name: "HR contact" }));
    expect(screen.getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:5550100");
    expect(screen.getByRole("link", { name: "Email" })).toHaveAttribute("href", "mailto:hr@example.test");
    fireEvent.change(screen.getByLabelText("Worker"), { target: { value: "member-2" } });
    fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: "Policy question" } });
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Asked for response" } });
    fireEvent.click(screen.getByRole("button", { name: "Save contact" }));
    await waitForMutation(client, "record_member_hr_contact");
    fireEvent.click(screen.getByText("Configure HR directory"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Updated People Team" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "people@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Save directory" }));
    await waitForMutation(client, "save_organization_hr_directory");
  });

  it("lets staff start an onboarding plan for a directory member who has none", async () => {
    const client = clientFor(richWorkspace({
      onboardingRoster: [{ id: "plan-2", memberUserId: "member-2", memberLabel: "Alex Member", status: "active", completedStepIds: ["step-1"] }],
      mentorshipDirectory: [
        { userId: "member-2", label: "Alex Member" },
        { userId: "member-3", label: "Jordan Member" },
      ],
    }));
    const memberOnly = renderPlain(<MemberSupportView actor={actor} client={clientFor(workspace({ onboardingProgram: [{ id: "step-1", title: "Welcome", description: "Meet the team", position: 1, active: true }] }))} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "Onboarding" }));
    expect(screen.queryByText("Manage onboarding")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Worker to start")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start my onboarding plan" })).toBeInTheDocument();
    memberOnly.unmount();

    renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "Onboarding" }));
    fireEvent.click(screen.getByText("Manage onboarding"));

    const select = screen.getByLabelText("Worker to start");
    expect([...select.options].map((option) => option.value)).toEqual(["", "member-3"]);
    fireEvent.change(select, { target: { value: "member-3" } });
    fireEvent.click(screen.getByRole("button", { name: "Start selected worker plan" }));
    await waitForMutation(client, "start_member_onboarding_plan");
    expect(client.rpc).toHaveBeenCalledWith("start_member_onboarding_plan", expect.objectContaining({ p_member_user_id: "member-3" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Worker onboarding plan started."));
  });

  // REQ-UG-DEFAULT-NEW-MEMBER-ONBOARDING-PROGRAM-20261006
  it("replaces the starting list with the organization's own active steps", async () => {
    const own = renderPlain(<MemberSupportView actor={actor} client={clientFor(workspace({ onboardingProgram: [{ id: "step-1", title: "Sign the card", description: "At the front desk", position: 1, active: true }] }))} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "Onboarding" }));
    expect(screen.getByText("Sign the card")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Getting started" })).not.toBeInTheDocument();
    expect(screen.queryByText("Read the member guide")).not.toBeInTheDocument();
    own.unmount();

    // Steps that are all turned off leave a member with nothing, so the starting list returns.
    const client = clientFor(workspace({ staff: true, onboardingProgram: [{ id: "step-1", title: "Sign the card", description: "", position: 1, active: false }] }));
    renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "Onboarding" }));
    expect(screen.getByRole("heading", { name: "Getting started" })).toBeInTheDocument();
    // A member never receives turned-off steps,
    // so the one note must be true whether none were added or all are off.
    expect(screen.getByText(/has no onboarding steps turned on right now/)).toBeInTheDocument();
    expect(screen.queryByText(/has not added its own onboarding steps yet/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start my onboarding plan" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Manage onboarding"));
    expect(screen.getByText(/Your first active step replaces it/)).toBeInTheDocument();
    expect(client.rpc.mock.calls.map(([name]) => name).filter((name) => /onboarding/.test(name) && !/^get_|oversight/.test(name))).toEqual([]);
  });

  it("operates onboarding and mentorship staff workflows", async () => {
    const client = clientFor(richWorkspace());
    renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "Onboarding" }));
    fireEvent.click(screen.getByRole("button", { name: "Complete “Rights”" }));
    await waitForMutation(client, "complete_member_onboarding_step");
    fireEvent.click(screen.getByText("Manage onboarding"));
    fireEvent.change(screen.getByLabelText("Step title"), { target: { value: "Benefits" } });
    fireEvent.change(screen.getByLabelText("Position"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Review benefits" } });
    fireEvent.click(screen.getByRole("button", { name: "Add step" }));
    await waitForMutation(client, "save_organization_onboarding_step");

    fireEvent.click(screen.getByRole("button", { name: "Mentorship" }));
    fireEvent.change(screen.getByLabelText("Mentor"), { target: { value: USER } });
    fireEvent.change(screen.getByLabelText("Mentee"), { target: { value: "member-2" } });
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-08-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Create pairing" }));
    await waitForMutation(client, "create_member_mentorship_pair");
    fireEvent.click(screen.getByRole("button", { name: /Prepare filing/ }));
    await waitForMutation(client, "save_member_mentorship_goal");
    fireEvent.change(screen.getByLabelText("New goal for Alex Member"), { target: { value: "Attend training" } });
    fireEvent.click(screen.getByRole("button", { name: "Add goal" }));
    await waitForMutation(client, "save_member_mentorship_goal", 2);
    fireEvent.change(screen.getByLabelText("New note for Alex Member"), { target: { value: "Second meeting" } });
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    await waitForMutation(client, "add_member_mentorship_note");
    fireEvent.change(screen.getByLabelText("New status for Alex Member"), { target: { value: "completed" } });
    fireEvent.change(screen.getByLabelText("Outcome for Alex Member"), { target: { value: "Goals met" } });
    fireEvent.click(screen.getByRole("button", { name: "Close pairing" }));
    await waitForMutation(client, "transition_member_mentorship_pair");
  });

  // Ledger 1714: a chapter-only steward who covers the
  // mentee may close that pairing; their own pairing as mentee, a mentee they
  // do not cover, and pairing setup stay out of reach.
  it("gives a chapter-only covering steward Close on the covered pairing only", async () => {
    const pair = (id, menteeUserId, menteeLabel, extra = {}) => ({ id, mentorUserId: "mentor-1", menteeUserId, mentorLabel: "Jordan Mentor", menteeLabel, status: "active", startedOn: "2026-11-01", outcome: "", goals: [], notes: [], ...extra });
    const client = clientFor(richWorkspace({
      mentorshipPairs: [
        pair("pair-covered", "member-2", "Alex Member"),
        pair("pair-own", USER, "Morgan Member"),
        pair("pair-uncovered", "member-3", "Riley Stone", { mentorUserId: USER, mentorLabel: "Morgan Member" }),
      ],
    }));
    const chapterSteward = { ...actor, selectedHat: "steward", organizationRoles: [], chapterRoles: ["steward"] };
    renderPlain(<MemberSupportView actor={chapterSteward} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "Mentorship" }));
    expect(screen.getAllByRole("button", { name: "Close pairing" })).toHaveLength(1);
    expect(screen.getByLabelText("New status for Alex Member")).toBeInTheDocument();
    expect(screen.queryByLabelText("New status for Morgan Member")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("New status for Riley Stone")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create pairing" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("New status for Alex Member"), { target: { value: "cancelled" } });
    fireEvent.click(screen.getByRole("button", { name: "Close pairing" }));
    await waitForMutation(client, "transition_member_mentorship_pair");
    expect(client.rpc.mock.calls.find(([name]) => name === "transition_member_mentorship_pair")[1])
      .toMatchObject({ p_pair_id: "pair-covered", p_status: "cancelled" });
  });

  it.each([
    { lang: "en", alt: false, open: "Handoffs", title: "Committee handoffs", status: "Status", failure: "Handoff history could not be loaded.", retry: "Try again", empty: "No handoff history", zero: "0 pending" },
    { lang: "es", alt: true, open: "Abrir Traspasos", title: "Traspasos del comité", status: "Estado", failure: "No se pudo cargar el historial de traspasos.", retry: "Intentar de nuevo", empty: "Sin historial de traspasos", zero: "0 pendientes" },
  ])("distinguishes failed handoff history from an empty result in $lang", async ({ lang, alt, open, title, status, failure, retry, empty, zero }) => {
    let unavailable = true;
    const items = alt ? [{ id: "handoff-1", memberId: "member-2", memberName: "Alex Member", direction: "incoming", status: "pending" }] : [];
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") {
        return unavailable ? { data: null, error: { code: "08006", message: "offline fixture" } }
          : { data: { items, nextCursor: null }, error: null };
      }
      return { data: null, error: null };
    }) };
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={staffActor} client={client} alt={alt} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: open }));
    const history = within(await screen.findByRole("region", { name: title }));

    expect(await history.findByText(failure)).toHaveAttribute("role", "alert");
    expect(history.queryByText(empty)).not.toBeInTheDocument();
    expect(history.queryByText(zero)).not.toBeInTheDocument();
    if (alt) {
      const program = within(screen.getByRole("article", { name: "Traspasos" }));
      expect(program.getByText(failure)).toBeInTheDocument();
      expect(program.getByText("—")).toBeInTheDocument();
    }

    const filter = history.getByLabelText(status);
    fireEvent.change(filter, { target: { value: "pending" } });
    await waitFor(() => expect(client.rpc).toHaveBeenLastCalledWith("list_member_handoffs_v2", expect.objectContaining({ p_status: "pending" })));

    unavailable = false;
    const retryButton = history.getByRole("button", { name: retry });
    retryButton.focus();
    fireEvent.click(retryButton);
    expect(filter).toHaveFocus();
    if (alt) {
      expect(await history.findByText("Alex Member")).toBeInTheDocument();
      expect(history.getByText("1 pendientes")).toBeInTheDocument();
    } else {
      expect(await history.findByText(empty)).toBeInTheDocument();
      expect(history.getByText(zero)).toBeInTheDocument();
    }
    expect(history.queryByText(failure)).not.toBeInTheDocument();
    expect(client.rpc).toHaveBeenLastCalledWith("list_member_handoffs_v2", expect.objectContaining({ p_status: "pending" }));
    expect(client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace")).toHaveLength(1);

    unavailable = true;
    fireEvent.change(filter, { target: { value: "declined" } });
    expect(await history.findByText(failure)).toHaveAttribute("role", "alert");
    expect(history.queryByText(empty)).not.toBeInTheDocument();
    expect(history.getByText(alt ? "1 pendientes" : zero)).toBeInTheDocument();
  });

  it.each([false, true])("reads the pending count independently after a declined history reload (summary fails: %s)", async (summaryFails) => {
    let sent = false;
    const declined = { id: "declined", memberId: "member-2", memberName: "Alex Rivera", status: "declined" };
    const pending = { id: "pending", memberId: "member-3", memberName: "Sam Chen", status: "pending" };
    const newPending = { id: "new-pending", memberId: "member-2", memberName: "Alex Rivera", status: "pending" };
    const client = { rpc: vi.fn(async (name, args = {}) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "search_handoff_members") return { data: [{ userId: "member-2", displayName: "Alex Rivera" }], error: null };
      if (name === "search_handoff_stewards") return { data: [{ userId: "steward-2", displayName: "Taylor Steward" }], error: null };
      if (name === "initiate_member_handoff") sent = true;
      if (name === "list_member_handoffs_v2") {
        if (args.p_status === "declined") {
          return { data: { items: [{ ...declined, note: sent ? "Refreshed declined history" : "Original declined history" }], nextCursor: null }, error: null };
        }
        if (args.p_status === "pending" && summaryFails) {
          return { data: null, error: { code: "08006", message: "offline fixture" } };
        }
        return { data: { items: sent ? [pending, newPending] : [pending], nextCursor: null }, error: null };
      }
      return { data: { saved: true }, error: null };
    }) };
    renderPlain(<MemberSupportView actor={staffActor} client={client} alt />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Handoffs" }));
    const panel = within(screen.getByRole("region", { name: "Committee handoffs" }));
    const card = within(screen.getByRole("article", { name: "Handoffs" }));
    fireEvent.change(panel.getByLabelText("Status"), { target: { value: "declined" } });
    expect(await panel.findByText("Original declined history")).toBeInTheDocument();
    expect(panel.getByText("1 pending")).toBeInTheDocument();

    fireEvent.change(panel.getByLabelText("Search workers for handoff"), { target: { value: "Alex" } });
    fireEvent.click(panel.getAllByRole("button", { name: "Search" })[0]);
    fireEvent.change(panel.getByLabelText("Search receiving committee members"), { target: { value: "Taylor" } });
    fireEvent.click(panel.getAllByRole("button", { name: "Search" })[1]);
    await panel.findByRole("option", { name: "Alex Rivera" });
    await panel.findByRole("option", { name: "Taylor Steward" });
    fireEvent.change(panel.getByLabelText("Worker"), { target: { value: "member-2" } });
    fireEvent.change(panel.getByLabelText("Receiving committee member"), { target: { value: "steward-2" } });
    fireEvent.click(panel.getByRole("button", { name: "Send handoff" }));

    expect(await panel.findByText("Refreshed declined history")).toBeInTheDocument();
    expect(panel.getByLabelText("Status")).toHaveValue("declined");
    expect(client.rpc).toHaveBeenCalledWith("list_member_handoffs_v2", expect.objectContaining({ p_status: "pending" }));
    const failure = "Handoff history could not be loaded.";
    expect(panel.queryByText(failure)).not.toBeInTheDocument();
    if (summaryFails) {
      expect(panel.queryByText(/^\d+ pending$/)).not.toBeInTheDocument();
      expect(card.getByText("—")).toBeInTheDocument();
      expect(card.getByText(failure)).toBeInTheDocument();
    } else {
      expect(panel.getByText("2 pending")).toBeInTheDocument();
      expect(card.getByText("2")).toBeInTheDocument();
      expect(card.getByText("pending handoffs")).toBeInTheDocument();
      expect(card.queryByText(failure)).not.toBeInTheDocument();
    }
  });

  it("exposes the handoff load failure without a number or placeholder in the Fern program card", async () => {
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") return { data: null, error: { code: "08006", message: "offline fixture" } };
      return { data: null, error: null };
    }) };
    renderPlain(<WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
      <MemberSupportView actor={staffActor} client={client} alt />
    </WorkspaceThemeContext.Provider>);
    const card = await screen.findByRole("article", { name: "Handoffs" });
    expect(within(card).getByText("Handoff history could not be loaded.")).toBeVisible();
    expect(card.querySelector(".ug-amt")).toBeNull();
  });

  // #15783: a Steward who holds the role in a chapter only can be sent a handoff.
  const chapterSteward = { ...staffActor, organizationRoles: [], chapterRoles: ["steward"], chapterId: "chapter-1" };
  const chapterStewardModel = { staff: true, configurationStaff: false, supportAccess: { mode: "steward", hasCoveringSteward: null } };
  const chapterStewardClient = (answer) => ({ rpc: vi.fn(async (name) => {
    if (name === "get_member_support_workspace") return { data: workspace(chapterStewardModel), error: null };
    if (name === "list_member_handoffs_v2") return answer();
    return { data: { status: "acknowledged" }, error: null };
  }) });
  it("lets a chapter Steward accept what was sent to them, and not start one", async () => {
    const client = chapterStewardClient(() => ({ data: { items: [{ id: "handoff-9", memberId: "member-2", memberName: "Alex Member", direction: "incoming", status: "pending", canAcknowledge: true, canDecline: true }], nextCursor: null }, error: null }));
    renderPlain(<LanguageProvider initialLang="en"><MemberSupportView actor={chapterSteward} client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
    const panel = within(await screen.findByRole("region", { name: "Committee handoffs" }));
    expect(await panel.findByText("Alex Member")).toBeInTheDocument();
    expect(panel.getByText("Handoffs sent to you appear here. A Campaign lead, Admin or campaign chair starts a handoff.")).toBeInTheDocument();
    expect(panel.queryByRole("button", { name: "Send handoff" })).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("acknowledge_member_handoff", { p_handoff_id: "handoff-9" }));
  });
  it("shows no Handoffs tab to a chapter Steward who is also an Admin, whatever the list holds, and does not ask", async () => {
    const client = chapterStewardClient(() => ({ data: { items: [{ id: "h-1", memberId: "m-1", memberName: "Alex Member", direction: "incoming", status: "pending" }], nextCursor: null }, error: null }));
    renderPlain(<LanguageProvider initialLang="en"><MemberSupportView actor={{ ...chapterSteward, organizationRoles: ["admin"] }} client={client} /></LanguageProvider>);
    expect(await screen.findByRole("button", { name: "Mentorship" })).toBeInTheDocument();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(client.rpc).not.toHaveBeenCalledWith("list_member_handoffs_v2", expect.anything());
    expect(screen.queryByRole("button", { name: "Handoffs" })).not.toBeInTheDocument();
  });
  it("shows no Handoffs tab when the server answers by a role this session does not know of", async () => {
    const row = (id, memberName, direction) => ({ id, memberId: id, memberName, direction, status: "pending", canCancel: direction === "overseen" });
    const client = chapterStewardClient(() => ({ data: { items: [row("h-1", "Alex Member", "incoming"), row("h-2", "Blair Other", "overseen")], nextCursor: null }, error: null }));
    renderPlain(<LanguageProvider initialLang="en"><MemberSupportView actor={chapterSteward} client={client} /></LanguageProvider>);
    expect(await screen.findByRole("button", { name: "Mentorship" })).toBeInTheDocument();
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("list_member_handoffs_v2", expect.anything()));
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(screen.queryByRole("button", { name: "Handoffs" })).not.toBeInTheDocument();
    expect(screen.queryByText("Blair Other")).not.toBeInTheDocument();
  });
  it.each(["older", "reload"])("closes the panel and shows another part when %s is refused", async (read) => {
    let refuse = false;
    const row = { id: "h-1", memberId: "member-2", memberName: "Alex Member", direction: "incoming", status: "pending", createdAt: "2026-12-01T12:00:00Z" };
    const client = chapterStewardClient(() => (refuse ? { data: null, error: { code: "42501", message: "not authorized" } }
      : { data: { items: [row], nextCursor: { createdAt: row.createdAt, id: row.id } }, error: null }));
    const view = (refreshKey) => <LanguageProvider initialLang="en"><MemberSupportView actor={chapterSteward} client={client} refreshKey={refreshKey} /></LanguageProvider>;
    const { rerender } = renderPlain(view(0));
    fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
    expect(await screen.findByText("Alex Member")).toBeInTheDocument();
    refuse = true;
    if (read === "older") fireEvent.click(screen.getByRole("button", { name: "Load older handoffs" }));
    else rerender(view(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Handoffs" })).not.toBeInTheDocument());
    expect(await screen.findByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
  });
  it("closes the panel when a later read is refused", async () => {
    let answer = { data: null, error: { code: "08006", message: "offline fixture" } };
    const client = chapterStewardClient(() => answer);
    renderPlain(<LanguageProvider initialLang="en"><MemberSupportView actor={chapterSteward} client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
    answer = { data: null, error: { code: "42501", message: "not authorized" } };
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Handoffs" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Emergency rights" })).toBeInTheDocument();
  });
  it("tells a chapter Steward in the program card to read and answer, not to send", async () => {
    const client = chapterStewardClient(() => ({ data: { items: [], nextCursor: null }, error: null }));
    renderPlain(<LanguageProvider initialLang="en"><MemberSupportView actor={chapterSteward} client={client} alt /></LanguageProvider>);
    const card = within(await screen.findByRole("article", { name: "Handoffs" }));
    expect(card.getByText("Read what was sent to you and acknowledge or decline it")).toBeInTheDocument();
    expect(screen.queryByText("Search the worker and the receiving committee member, add a note and send")).not.toBeInTheDocument();
  });
  it.each([
    ["en", "Handoffs", "That worker or committee member can no longer be part of this handoff. Search again and choose who should receive it."],
    ["es", "Traspasos", "Ese trabajador o miembro del comité ya no puede formar parte de este traspaso. Busca de nuevo y elige quién debe recibirlo."],
  ])("keeps the note and says to search again when a person is no longer right (%s)", async (lang, tab, words) => {
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") return { data: { items: [], nextCursor: null }, error: null };
      if (name === "search_handoff_members") return { data: [{ userId: "member-2", displayName: "Alex Rivera" }], error: null };
      if (name === "search_handoff_stewards") return { data: [{ userId: "steward-2", displayName: "Taylor Park" }], error: null };
      if (name === "initiate_member_handoff") return { data: null, error: { code: "P0002", message: "not found" } };
      throw new Error(`Unexpected RPC ${name}`);
    }) };
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={staffActor} client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    const inputs = screen.getAllByRole("textbox");
    for (const [input, name] of [[inputs[0], "Alex"], [inputs[1], "Taylor"]]) {
      fireEvent.change(input, { target: { value: name } });
      fireEvent.submit(input.closest("form"));
    }
    for (const [name, id] of [["Alex Rivera", "member-2"], ["Taylor Park", "steward-2"]]) {
      const option = await screen.findByRole("option", { name });
      fireEvent.change(option.closest("select"), { target: { value: id } });
    }
    fireEvent.change(inputs[2], { target: { value: "Prefers a call after six." } });
    fireEvent.submit(inputs[2].closest("form"));
    expect(await screen.findByText(words)).toBeVisible();
    expect(inputs[2]).toHaveValue("Prefers a call after six.");
  });
  it("shows a chapter Steward no Handoffs tab when the server refuses", async () => {
    const client = chapterStewardClient(() => ({ data: null, error: { code: "42501", message: "not authorized" } }));
    renderPlain(<LanguageProvider initialLang="en"><MemberSupportView actor={chapterSteward} client={client} /></LanguageProvider>);
    expect(await screen.findByRole("button", { name: "Mentorship" })).toBeInTheDocument();
    expect(client.rpc).toHaveBeenCalledWith("list_member_handoffs_v2", expect.anything());
    expect(screen.queryByRole("button", { name: "Handoffs" })).not.toBeInTheDocument();
    // The answer of a server without the migration: no error anywhere.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/could not|unavailable|permission|access/i)).not.toBeInTheDocument();
  });
  it("opens the panel with its retry when the read only failed", async () => {
    const client = chapterStewardClient(() => ({ data: null, error: { code: "08006", message: "offline fixture" } }));
    renderPlain(<LanguageProvider initialLang="en"><MemberSupportView actor={chapterSteward} client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
    expect(await screen.findByText("Handoff history could not be loaded.")).toBeInTheDocument();
  });

  it("searches, pages, filters, and completes staff handoffs", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const firstPage = {
      items: [{
        id: "handoff-1", memberId: "member-2", memberName: "Alex Member",
        fromStewardName: "Morgan Member", toStewardName: "Taylor Steward",
        direction: "incoming", status: "pending", note: "Current follow-up",
        createdAt: "2026-08-29T12:00:00.000Z", canAcknowledge: true,
        canDecline: true, canCancel: true,
      }],
      nextCursor: { createdAt: "2026-08-29T12:00:00.000Z", id: "handoff-1" },
    };
    const olderPage = {
      items: [{
        id: "handoff-2", memberId: "member-3", memberName: "Jordan Member",
        fromStewardName: "Sam Steward", toStewardName: "Morgan Member",
        direction: "outgoing", status: "acknowledged", note: "",
      }],
      nextCursor: null,
    };
    const client = { rpc: vi.fn(async (name, args = {}) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") {
        return { data: args.p_before_id ? olderPage : firstPage, error: null };
      }
      if (name === "search_handoff_members") {
        return { data: [{ userId: "member-2", displayName: "Alex Member" }], error: null };
      }
      if (name === "search_handoff_stewards") {
        return { data: [{ userId: "steward-2", displayName: "Taylor Steward" }], error: null };
      }
      return { data: { saved: true }, error: null };
    }) };

    renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
    expect(await screen.findByRole("heading", { name: "Committee handoffs" })).toBeInTheDocument();
    expect(screen.getByText("Current follow-up")).toBeInTheDocument();
    expect(screen.getByText(/Morgan Member → Taylor Steward · Incoming/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search workers for handoff"), { target: { value: "Alex" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Search" })[0]);
    fireEvent.change(screen.getByLabelText("Search receiving committee members"), { target: { value: "Taylor" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Search" })[1]);
    await waitFor(() => expect(screen.getByRole("option", { name: "Alex Member" })).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("option", { name: "Taylor Steward" })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Worker"), { target: { value: "member-2" } });
    fireEvent.change(screen.getByLabelText("Receiving committee member"), { target: { value: "steward-2" } });
    fireEvent.change(screen.getByLabelText(/Handoff note/), { target: { value: "Transfer the scheduled check-in." } });
    fireEvent.click(screen.getByRole("button", { name: "Send handoff" }));
    await waitForMutation(client, "initiate_member_handoff");

    fireEvent.click(screen.getByRole("button", { name: "Load older handoffs" }));
    expect(await screen.findByText("Jordan Member")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "pending" } });
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("list_member_handoffs_v2", expect.objectContaining({ p_status: "pending" })));

    const listCallsBeforeMutation = client.rpc.mock.calls.filter(([name]) => name === "list_member_handoffs_v2").length;
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge" }));
    await waitForMutation(client, "acknowledge_member_handoff");
    await waitFor(() => {
      const calls = client.rpc.mock.calls.filter(([name]) => name === "list_member_handoffs_v2");
      expect(calls.length).toBeGreaterThan(listCallsBeforeMutation);
      expect(calls.at(-1)[1]).toEqual(expect.objectContaining({ p_status: "pending" }));
    });
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitForMutation(client, "decline_member_handoff");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitForMutation(client, "cancel_member_handoff");
    expect(window.confirm).toHaveBeenCalledWith("Cancel the pending handoff for Alex Member?");
  });

  it("shows an advisor the handoff history without the search and start controls the server refuses", async () => {
    // BUG-UG-ADVISOR-HANDOFF-DEAD-END-20261003: advisors oversee handoffs
    // but private.mi1_w2_handoff_can_initiate refuses their searches and starts.
    const advisor = { ...actor, selectedHat: "advisor", organizationRoles: ["advisor"] };
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") {
        return { data: { items: [{
          id: "handoff-1", memberId: "member-2", memberName: "Alex Member",
          fromStewardName: "Morgan Member", toStewardName: "Taylor Steward",
          direction: "overseen", status: "pending", note: "Current follow-up",
          createdAt: "2026-08-29T12:00:00.000Z", canCancel: true,
        }], nextCursor: null }, error: null };
      }
      return { data: { saved: true }, error: null };
    }) };
    renderPlain(<MemberSupportView actor={advisor} client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
    expect(await screen.findByText("Current follow-up")).toBeInTheDocument();
    expect(screen.getByText(/Morgan Member → Taylor Steward · Overseen/)).toBeInTheDocument();
    expect(screen.getByText("Your role can review handoff history. A committee member, campaign lead, Admin or campaign chair starts a handoff.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Search workers for handoff")).toBeNull();
    expect(screen.queryByLabelText("Search receiving committee members")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send handoff" })).toBeNull();
    // Per-handoff actions stay whatever the server offers.
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(client.rpc.mock.calls.map(([name]) => name)).not.toEqual(expect.arrayContaining(["search_handoff_members"]));
  });

  for (const hat of ["steward", "coordinator", "admin", "vp"]) {
    it(`offers the ${hat} hat the handoff search and start controls`, async () => {
      const client = { rpc: vi.fn(async (name) => {
        if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
        if (name === "list_member_handoffs_v2") return { data: { items: [], nextCursor: null }, error: null };
        return { data: { saved: true }, error: null };
      }) };
      renderPlain(<MemberSupportView actor={{ ...actor, selectedHat: hat, organizationRoles: [hat] }} client={client} />);
      fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
      expect(await screen.findByLabelText("Search workers for handoff")).toBeInTheDocument();
      expect(screen.getByLabelText("Search receiving committee members")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Send handoff" })).toBeInTheDocument();
      expect(screen.queryByText(/Your role can review handoff history/)).toBeNull();
    });
  }

  it("renders translated handoff directions in the Spanish view", async () => {
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") {
        return { data: { items: [{
          id: "handoff-1", memberId: "member-2", memberName: "Alex Member",
          fromStewardName: "Morgan Member", toStewardName: "Taylor Steward",
          direction: "incoming", status: "pending", note: "Current follow-up",
          createdAt: "2026-08-29T12:00:00.000Z",
        }, {
          id: "handoff-2", memberId: "member-3", memberName: "Jordan Member",
          fromStewardName: "Sam Steward", toStewardName: "Morgan Member",
          direction: "outgoing", status: "acknowledged",
        }, {
          id: "handoff-3", memberId: "member-4", memberName: "Riley Member",
          fromStewardName: "Sam Steward", toStewardName: "Taylor Steward",
          direction: "overseen", status: "declined",
        }], nextCursor: null }, error: null };
      }
      return { data: { saved: true }, error: null };
    }) };
    renderPlain(<LanguageProvider lang="es"><MemberSupportView actor={staffActor} client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Traspasos" }));
    expect(await screen.findByText(/Morgan Member → Taylor Steward · Entrante/)).toBeInTheDocument();
    expect(screen.getByText(/Sam Steward → Morgan Member · Saliente/)).toBeInTheDocument();
    expect(screen.getByText(/Sam Steward → Taylor Steward · Supervisado/)).toBeInTheDocument();
    expect(screen.queryByText(/\bincoming\b/i)).not.toBeInTheDocument();
  });

  it("starts an unassigned onboarding plan and reports mutation errors", async () => {
    const model = richWorkspace({ onboardingPlan: null });
    const client = clientFor(model);
    renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "Onboarding" }));
    fireEvent.click(screen.getByRole("button", { name: "Start my onboarding plan" }));
    await waitForMutation(client, "start_member_onboarding_plan");
  });

  it("shows the translated save failure, not the database message, without discarding the form", async () => {
    const client = { rpc: vi.fn(async (name) => name === "get_member_support_workspace"
      ? { data: workspace(), error: null }
      : { data: null, error: new Error("Request could not be saved") }) };
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "Accommodations" }));
    fireEvent.change(screen.getByLabelText(/^What change or support are you requesting\?/), { target: { value: "Keep this text" } });
    const button = screen.getByRole("button", { name: "Submit request" });
    fireEvent.click(button);
    const alert = await within(button.closest("form")).findByRole("alert");
    expect(alert).toHaveTextContent("That change could not be saved.");
    expect(alert).not.toHaveTextContent("Request could not be saved");
    expect(screen.getByLabelText(/^What change or support are you requesting\?/)).toHaveValue("Keep this text");
  });

  // UX-UG-MEMBER-SUPPORT-OPTIONS-READ-AS-LOWERCASE-KEYS-20261125
  //: the options were the stored keys with the
  // underscore removed ("remote work", "follow up due"). They are words now;
  // the stored values do not change.
  it.each([
    ["en", "Accommodations", "Request type", ["Schedule", "Equipment", "Workspace", "Leave", "Communication", "Remote work", "Other"],
      "HR contact", "Channel", ["Email", "Phone", "Meeting", "Letter", "Portal", "Other"],
      "Outcome", ["Planned", "Attempted", "Reached", "Follow-up due", "Resolved"]],
    ["es", "Adaptaciones", "Tipo de solicitud", ["Horario", "Equipo", "Espacio de trabajo", "Permiso", "Comunicación", "Trabajo remoto", "Otro"],
      "Contacto de RR. HH.", "Canal", ["Correo", "Teléfono", "Reunión", "Carta", "Portal", "Otro"],
      "Resultado", ["Planificado", "Intentado", "Contactado", "Seguimiento pendiente", "Resuelto"]],
  ])("names the request type, channel and disposition options in words (%s)", async (lang, accommodations, typeLabel, types, hr, channelLabel, channels, dispositionLabel, dispositions) => {
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={clientFor(workspace())} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: accommodations }));
    const optionText = (label) => Array.from(screen.getByLabelText(label).options, (option) => option.textContent);
    const optionValues = (label) => Array.from(screen.getByLabelText(label).options, (option) => option.value);
    expect(optionText(typeLabel)).toEqual(types);
    expect(optionValues(typeLabel)).toEqual(["schedule", "equipment", "workspace", "leave", "communication", "remote_work", "other"]);
    fireEvent.click(screen.getByRole("button", { name: hr }));
    expect(optionText(channelLabel)).toEqual(channels);
    expect(optionText(dispositionLabel)).toEqual(dispositions);
    expect(optionValues(dispositionLabel)).toEqual(["planned", "attempted", "reached", "follow_up_due", "resolved"]);
  });

  it.each([
    ["en", "Accommodations", "Remote work", "Unavailable", "Ask for a change at work"],
    ["es", "Adaptaciones", "Trabajo remoto", "No disponible", "Pide un cambio en el trabajo"],
  ])("shows readable saved accommodation types even when a type is unfamiliar (%s)", async (lang, tab, known, unavailable, intro) => {
    const accommodations = [
      { id: "known-request", memberUserId: USER, canReview: true, requestType: "remote_work", description: "Remote mornings", status: "submitted" },
      { id: "unknown-request", memberUserId: USER, canReview: true, requestType: "new_request_type", description: "Different headphones", status: "submitted" },
    ];
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={clientFor(workspace({ accommodations }))} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    const [knownCard, unknownCard] = screen.getAllByRole("article");
    expect(knownCard).toHaveTextContent(known);
    expect(within(unknownCard).getByText(new RegExp(`^${unavailable} ·`))).toBeInTheDocument();
    expect(unknownCard).not.toHaveTextContent(/new[_ ]request[_ ]type/i);
    expect(screen.getByText(intro)).toBeInTheDocument();
  });

  // #9928, amend: every option and status-pill map of the page reads in
  // sentence case, so tabs do not mix "Under review" with "in progress". One
  // label from each changed map, read from the rendered page.
  it.each([
    ["en", { rights: ["Saved, no alert sent", "Committee member alerted"], accommodations: "Accommodations", accommodation: ["Under review", "Remote work"],
      hr: "HR contact", hrLabels: ["Name", "Phone", "Follow-up due"], onboarding: "Onboarding", onboardingPill: "Active",
      mentorship: "Mentorship", mentorshipLabels: ["Completed", "Active"], handoffs: "Handoffs", direction: /Morgan Member → Taylor Steward · Incoming/ }],
    ["es", { rights: ["Guardado, sin alerta", "Miembro del comité alertado"], accommodations: "Adaptaciones", accommodation: ["En revisión", "Trabajo remoto"],
      hr: "Contacto de RR. HH.", hrLabels: ["Nombre", "Teléfono", "Seguimiento pendiente"], onboarding: "Incorporación", onboardingPill: "Activo",
      mentorship: "Mentoría", mentorshipLabels: ["Completada", "Activa"], handoffs: "Traspasos", direction: /Morgan Member → Taylor Steward · Entrante/ }],
  ])("reads every option and status-pill label in sentence case (%s)", async (lang, expected) => {
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") {
        return { data: { items: [{ id: "handoff-1", memberId: "member-2", memberName: "Alex Member", fromStewardName: "Morgan Member",
          toStewardName: "Taylor Steward", direction: "incoming", status: "pending", note: "", createdAt: "2026-08-29T12:00:00.000Z" }], nextCursor: null }, error: null };
      }
      return { data: { saved: true }, error: null };
    }) };
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={staffActor} client={client} /></LanguageProvider>);
    const shown = (text) => expect(screen.getAllByText(text).length, text).toBeGreaterThan(0);
    await screen.findAllByText(expected.rights[0]);
    expected.rights.forEach(shown);
    fireEvent.click(screen.getByRole("button", { name: expected.accommodations }));
    expected.accommodation.forEach(shown);
    fireEvent.click(screen.getByRole("button", { name: expected.hr }));
    expected.hrLabels.forEach(shown);
    fireEvent.click(screen.getByRole("button", { name: expected.onboarding }));
    shown(expected.onboardingPill);
    fireEvent.click(screen.getByRole("button", { name: expected.mentorship }));
    expected.mentorshipLabels.forEach(shown);
    fireEvent.click(screen.getByRole("button", { name: expected.handoffs }));
    expect(await screen.findByText(expected.direction)).toBeInTheDocument();
  });

  // #9446: typed on the clock the contacts below are shown on; Vitest's browser is in UTC.
  it.each([
    ["en", "HR contact", { released: false }, "2026-10-01T13:00:00.000Z", true], ["es", "Contacto de RR. HH.", { released: false }, "2026-10-01T13:00:00.000Z", true],
    ["en", "HR contact", { released: true, organization: { timeZone: "Europe/Berlin" }, chapters: [{ chapterId: "ch-1", timeZone: "America/Los_Angeles" }], units: [] }, "2026-10-01T16:00:00.000Z", true],
    ["es", "Contacto de RR. HH.", { released: true, organization: { timeZone: "Europe/Berlin" }, chapters: [{ chapterId: "ch-1", timeZone: "America/Los_Angeles" }], units: [] }, "2026-10-01T16:00:00.000Z", true],
    ["en", "HR contact", { released: false }, null, false],
  ])("records when an HR contact happened on the chapter's clock (%s, %#)", async (lang, tab, zones, sent, ready) => {
    const client = clientFor(workspace());
    renderPlain(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones, ready }}>
      <MemberSupportView actor={{ ...actor, chapterId: "ch-1" }} client={client} />
    </GroupTimeZonesProvider></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    const form = document.querySelector("input[name=occurredAt]").closest("form");
    if (ready) expect(form.elements.occurredAt.value).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/); // it starts at now
    fireEvent.change(form.elements.purpose, { target: { value: "Leave paperwork" } });
    fireEvent.change(form.elements.occurredAt, { target: { value: "2026-10-01T09:00" } });
    fireEvent.submit(form);
    if (!sent) {
      expect(form.elements.occurredAt.validationMessage).toMatch(/time zone is not available yet/);
      expect(client.rpc.mock.calls.filter(([name]) => name === "record_member_hr_contact")).toHaveLength(0);
      return;
    }
    await waitForMutation(client, "record_member_hr_contact");
    expect(client.rpc.mock.calls.find(([name]) => name === "record_member_hr_contact")[1]).toMatchObject({ p_occurred_at: sent });
  });

  it("requires a follow-up date before saving a follow-up-due HR contact", async () => {
    const client = clientFor(workspace());
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    fireEvent.click(screen.getByRole("button", { name: "HR contact" }));
    fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: "Leave paperwork" } });
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "follow_up_due" } });
    const save = screen.getByRole("button", { name: "Save contact" });
    const followUp = screen.getByLabelText(/^Follow-up date/);
    expect(followUp).toBeRequired();
    // The reason shows once, as the field's hint, and describes both the field and the held Save
    // (#13770's read; ledger 1568).
    expect(screen.getAllByText("Enter a date when you choose “Follow-up due”.")).toHaveLength(1);
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription("Enter a date when you choose “Follow-up due”.");
    expect(followUp).toHaveAccessibleDescription("Enter a date when you choose “Follow-up due”.");
    fireEvent.submit(save.closest("form"));
    expect(client.rpc.mock.calls.filter(([name]) => name === "record_member_hr_contact")).toHaveLength(0);

    fireEvent.change(followUp, { target: { value: "2026-10-01" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitForMutation(client, "record_member_hr_contact");
    const [, args] = client.rpc.mock.calls.find(([name]) => name === "record_member_hr_contact");
    expect(args).toMatchObject({ p_disposition: "follow_up_due", p_follow_up_on: "2026-10-01" });
    expect(await within(save.closest("form")).findByText("HR contact recorded.")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByLabelText("Outcome")).toHaveValue("planned");
    expect(screen.getByLabelText(/^Follow-up date/)).not.toBeRequired();
  });

  it.each([
    [false, "en", "HR contact", "Purpose", "Save contact", "Some details were not accepted. Check the form and try again.", "HR contact recorded."],
    [true, "es", "Abrir Contacto de RR. HH.", "Propósito", "Guardar contacto", "Algunos datos no fueron aceptados. Revisa el formulario y vuelve a intentarlo.", "Contacto de RR. HH. registrado."],
  ])("keeps HR contact save results by the button (alternate=%s, %s)", async (alt, lang, tab, purposeLabel, saveLabel, refusal, receipt) => {
    const saveContact = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "22023", message: "invalid HR contact" } })
      .mockResolvedValue({ data: { saved: true }, error: null });
    const client = { rpc: vi.fn(async (name, args) => name === "record_member_hr_contact"
      ? saveContact(args) : { data: workspace(), error: null }) };
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} alt={alt} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    const save = screen.getByRole("button", { name: saveLabel });
    const form = within(save.closest("form"));
    const purpose = form.getByLabelText(purposeLabel);
    fireEvent.change(purpose, { target: { value: "Schedule question" } });
    save.focus();
    fireEvent.click(save);

    expect(await form.findByRole("alert")).toHaveTextContent(refusal);
    expect(screen.getAllByText(refusal)).toHaveLength(1);
    expect(screen.queryByText("invalid HR contact")).not.toBeInTheDocument();
    expect(purpose).toHaveValue("Schedule question");
    expect(save).toHaveFocus();

    fireEvent.click(save);
    expect(await form.findByText(receipt)).toHaveAttribute("aria-live", "polite");
    expect(screen.getAllByText(receipt)).toHaveLength(1);
    expect(form.queryByRole("alert")).not.toBeInTheDocument();
    expect(purpose).toHaveValue("");
    expect(save).toHaveFocus();
    expect(saveContact).toHaveBeenCalledTimes(2);
    expect(saveContact).toHaveBeenLastCalledWith(expect.objectContaining({ p_purpose: "Schedule question" }));
  });

  it("reports the HR contact refusal at the desk if the form was closed before the response", async () => {
    let respond;
    const pending = new Promise((resolve) => { respond = resolve; });
    const client = { rpc: vi.fn(async (name) => name === "record_member_hr_contact"
      ? pending : { data: workspace(), error: null }) };
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "HR contact" }));
    fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: "Schedule question" } });
    fireEvent.click(screen.getByRole("button", { name: "Save contact" }));
    await waitForMutation(client, "record_member_hr_contact");
    fireEvent.click(screen.getByRole("button", { name: "Emergency rights" }));
    expect(screen.queryByRole("button", { name: "Save contact" })).not.toBeInTheDocument();

    await act(async () => respond({ data: null, error: { code: "22023", message: "invalid HR contact" } }));
    expect(screen.getByRole("status")).toHaveTextContent("Some details were not accepted. Check the form and try again.");
  });

  it.each([
    [false, "en", "Mark alert resolved", "That change could not be saved.", "Emergency alert resolved."],
    [true, "es", "Marcar alerta como resuelta", "No se pudo guardar ese cambio.", "Alerta de emergencia resuelta."],
  ])("keeps the member's resolve result beside the checklist in %s/%s", async (alt, lang, action, refusal, receipt) => {
    const own = { id: checklist, attemptId: wire.a, memberUserId: USER, memberLabel: "Morgan Member", scenario: "disciplinary_meeting",
      status: "alerted", completedSteps: [0], notes: "My earlier checklist note." };
    let model = workspace({ emergencyChecklists: [own] });
    const resolve = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "fixture", message: "refused" } })
      .mockImplementation(async () => {
        model = workspace({ emergencyChecklists: [{ ...own, status: "resolved" }] });
        return resolveReceipt;
      });
    const client = { rpc: vi.fn((name, args) => name === wire.resolve
      ? resolve(args) : Promise.resolve({ data: model, error: null })) };
    await renderReadyChecklist(client, alt, lang);

    const button = await screen.findByRole("button", { name: action });
    const form = within(button.closest("form"));
    const draft = form.getByRole("textbox");
    expect(draft).toHaveValue(own.notes);
    fireEvent.change(draft, { target: { value: "An unsaved note." } });
    button.focus();
    fireEvent.click(button);
    const alert = await screen.findByText(refusal);
    expect(button.closest("form")).toContainElement(alert);
    expect(alert).toHaveAttribute("role", "alert");
    expect(screen.getAllByText(refusal)).toHaveLength(1);
    expect(draft).toHaveValue("An unsaved note.");
    expect(form.getAllByRole("checkbox")[0]).toBeChecked();
    expect(button).toHaveFocus();

    fireEvent.click(button);
    const confirmation = await form.findByText(receipt);
    expect(confirmation).toHaveAttribute("aria-live", "polite");
    await waitFor(() => expect(button).not.toBeInTheDocument());
    expect(confirmation).toHaveFocus();
    expect(form.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getAllByText(receipt)).toHaveLength(1);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(resolve.mock.calls[0][0]).toMatchObject({ p_checklist_id: own.id, p_idempotency_key: expect.any(String) });
    expect(resolve.mock.calls[1]).toEqual(resolve.mock.calls[0]);
  });

  it.each([
    ["en", "Resolve alert", "emergency_alert_already_resolved", "22023", "This emergency alert has already been resolved.", true],
    ["es", "Resolver alerta", "emergency_alert_already_resolved", "22023", "Esta alerta de emergencia ya fue resuelta.", true],
    ["en", "Resolve alert", "emergency_alert_mfa_required", "42501", "Two-step verification is required on this session to resolve an emergency alert.", false],
    ["en", "Resolve alert", "", "42501", "Two-step verification is required on this session to resolve an emergency alert.", false, "mfa required"],
    ["es", "Resolver alerta", "emergency_alert_steward_required", "22023", "Solo un miembro del comité activo que cubra a este trabajador en esta campaña puede resolver esta alerta de emergencia.", false],
    ["en", "Resolve alert", "emergency_alert_not_in_coverage", "22023", "This open alert is no longer in your committee member coverage for this campaign, or it was already closed.", true],
    ["es", "Resolver alerta", "emergency_alert_not_in_coverage", "22023", "Esta alerta abierta ya no está en tu cobertura de miembro del comité en esta campaña, o ya se cerró.", true],
  ])("tells a Steward why an alert could not be resolved (%s, %s, %s)", async (lang, actionLabel, detail, code, expectedText, shouldReload, message = "refused") => {
    const model = richWorkspace({
      emergencyChecklists: [
        {
          id: checklist, attemptId: wire.a,
          memberUserId: "member-other",
          memberLabel: "Jordan Member",
          scenario: "disciplinary_meeting",
          status: "alerted",
          completedSteps: [0],
          notes: "Need help now.",
          alertedAt: "2026-12-24T15:00:00.000Z",
        },
      ],
    });
    let loads = 0;
    const baseClient = clientFor(model);
    const client = {
      ...baseClient,
      rpc: vi.fn(async (name, params) => {
        if (name === wire.resolve) {
          return { data: null, error: { code, details: detail, message } };
        }
        if (name === "get_member_support_workspace") loads += 1;
        return baseClient.rpc(name, params);
      }),
    };
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={staffActor} client={client} /></LanguageProvider>);
    const resolveButton = await screen.findByRole("button", { name: actionLabel });
    const loadsBefore = loads;
    fireEvent.click(resolveButton);
    expect(await screen.findByText(expectedText)).toBeInTheDocument();
    if (shouldReload) await waitFor(() => expect(loads).toBeGreaterThan(loadsBefore));
    else expect(loads).toBe(loadsBefore);
  });

  //  B-23: a bare "RESOLVED" over an unchecked step read as a finished
  // checklist; the chip is the steward alert's state and now says so.
  it.each([
    ["en", "Alert resolved", "Emergency rights checklist", "Checklist: 3 of 4 steps checked.", "Checklist: 4 of 4 steps checked."],
    ["es", "Alerta resuelta", "Lista de derechos de emergencia", "Lista: 3 de 4 pasos marcados.", "Lista: 4 de 4 pasos marcados."],
  ])("shows checklist progress separately from a resolved alert (%s)", async (lang, chip, heading, partial, allChecked) => {
    const client = clientFor(richWorkspace({ emergencyChecklists: [{
      id: "checklist-own", memberUserId: USER, memberLabel: "Morgan Member", scenario: "disciplinary_meeting",
      status: "resolved", completedSteps: [0, 1, 2], notes: "",
    }] }));
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} /></LanguageProvider>);
    const panel = (await screen.findByRole("heading", { name: heading })).closest("section");
    expect(within(panel).getByText(chip, { selector: ".member-support-status" })).toBeInTheDocument();
    expect(await within(panel).findByText(partial)).toBeVisible();
    const unchecked = within(panel).getAllByRole("checkbox").filter((box) => !box.checked);
    expect(unchecked).toHaveLength(1);
    fireEvent.click(unchecked[0]);
    expect(within(panel).getByText(allChecked)).toBeVisible();
    expect(within(panel).getByText(chip, { selector: ".member-support-status" })).toBeVisible();
    fireEvent.click(unchecked[0]);
    expect(within(panel).getByText(partial)).toBeVisible();
  });

  // BUG-UG-MEMBER-SUPPORT-ALERT-CHIP-HAS-NO-DATE-20261125: the day distinguishes an old alert from a new request.
  // These alert timestamps are after midnight UTC but still on the preceding
  // calendar day in the group's starting zone.
  it.each([
    ["en", "resolved", "Emergency rights checklist", { alertedAt: "2026-01-22T12:10:00Z", resolvedAt: "2026-01-26T02:30:00Z" }, "Alert resolved · Jan 25, 2026"],
    ["es", "resolved", "Lista de derechos de emergencia", { alertedAt: "2026-01-22T12:10:00Z", resolvedAt: "2026-01-26T02:30:00Z" }, "Alerta resuelta · 25 ene 2026"],
    ["en", "alerted", "Emergency rights checklist", { alertedAt: "2026-11-22T02:30:00Z", resolvedAt: null }, "Committee member alerted · Nov 21, 2026"],
    ["es", "alerted", "Lista de derechos de emergencia", { alertedAt: "2026-11-22T02:30:00Z", resolvedAt: null }, "Miembro del comité alertado · 21 nov 2026"],
  ])("names the group day of the member's own alert state beside the chip (%s, %s)", async (lang, status, heading, dates, chip) => {
    const client = clientFor(richWorkspace({ emergencyChecklists: [{
      id: "checklist-own", memberUserId: USER, memberLabel: "Morgan Member", scenario: "disciplinary_meeting",
      status, completedSteps: [0, 1], notes: "", stewardsNotified: status === "alerted" ? 1 : null, ...dates,
    }] }));
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={client} /></LanguageProvider>);
    const panel = (await screen.findByRole("heading", { name: heading })).closest("section");
    expect(panel.querySelector(".member-support-panel__heading .member-support-status").textContent).toBe(chip);
  });

  it.each([
    ["draft", "2026-01-26T02:30:00Z", null, "Saved, no alert sent"],
    ["alerted", "not-a-date", null, "Committee member alerted"],
    ["resolved", null, null, "Alert resolved"],
  ])("keeps a %s chip as the state alone when no readable date applies", async (status, alertedAt, resolvedAt, chip) => {
    const client = clientFor(richWorkspace({ emergencyChecklists: [{
      id: "checklist-own", memberUserId: USER, memberLabel: "Morgan Member", scenario: "disciplinary_meeting",
      status, completedSteps: [0], notes: "", alertedAt, resolvedAt, stewardsNotified: status === "alerted" ? 1 : null,
    }] }));
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    const panel = (await screen.findByRole("heading", { name: "Emergency rights checklist" })).closest("section");
    expect(panel.querySelector(".member-support-panel__heading .member-support-status").textContent).toBe(chip);
  });

  //  gate read: the chip reads the server's status. A saved checklist is
  // draft until alert_member_emergency_steward sets alerted; a refused alert
  // raises and rolls back, so the row keeps its status, and the view does not
  // reload on that failure. An unsent or failed alert never reads "alerted".
  it.each([["no saved checklist", null, "Not started"], ["a saved draft", "draft", "Saved, no alert sent"]])("keeps %s from reading steward alerted when the alert is refused", async (_label, status, chip) => {
    const model = richWorkspace({ emergencyChecklists: status ? [{ id: "checklist-own", memberUserId: USER, memberLabel: "Morgan Member", scenario: "disciplinary_meeting", status, completedSteps: [0], notes: "" }] : [] });
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: model, error: null };
      if (name === "alert_member_emergency_steward") return { data: null, error: { code: "22023", message: "emergency steward alert rate limited" } };
      return { data: { saved: true }, error: null };
    }) };
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    const panel = (await screen.findByRole("heading", { name: "Emergency rights checklist" })).closest("section");
    const chipText = () => panel.querySelector(".member-support-panel__heading .member-support-status").textContent;
    expect(chipText()).toBe(chip);
    fireEvent.click(within(panel).getByRole("button", { name: "Alert a committee member now" }));
    await waitFor(() => expect(client.rpc.mock.calls.some(([name]) => name === "alert_member_emergency_steward")).toBe(true));
    await waitFor(() => expect(within(panel).getByRole("button", { name: "Alert a committee member now" })).toBeEnabled());
    expect(chipText()).toBe(chip);
    expect(within(panel).queryByText("Committee member alerted")).toBeNull();
  });

  // #13791 (standards W2): a refused sixth alert names the limit and the
  // latest time the next alert can go, in the reader's group zone. Ledger 1578
  // (a): a refusal with seconds past the minute rounds the time up, so 20:05:50
  // reads 1:06 PM in Los Angeles (the bound is 21:05:50Z), never 1:05.
  const EN_LIMIT = ["en", "Alert a committee member now", "Committee member alerts are limited to five an hour, and five were sent in the last hour. You can alert a committee member again by {time}."];
  const ES_LIMIT = ["es", "Alertar a un miembro del comité ahora", "Las alertas al comité tienen un límite de cinco por hora y ya se enviaron cinco en la última hora. Podrás volver a alertar a un miembro del comité a más tardar el {time}."];
  it.each([
    ["2026-11-20T20:05:00Z", ...EN_LIMIT, "2026-11-20T21:05:00.000Z", /1:05/],
    ["2026-11-20T20:05:00Z", ...ES_LIMIT, "2026-11-20T21:05:00.000Z", /1:05/],
    ["2026-11-20T20:05:50Z", ...EN_LIMIT, "2026-11-20T21:06:00.000Z", /1:06/],
    ["2026-11-20T20:05:00.001Z", ...ES_LIMIT, "2026-11-20T21:06:00.000Z", /1:06/],
  ])("names the hourly limit of five and when the next alert can go, refused at %s in %s", async (refusedAt, lang, button, sentence, latest, minute) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(refusedAt));
    try {
      const zones = normalizeGroupTimeZones({
        released: true,
        organization: { timeZone: "Europe/Berlin" },
        chapters: [{ chapterId: "ch-1", timeZone: "America/Chicago" }],
        memberClock: { chapterId: "ch-1", timeZone: "America/Los_Angeles" },
      });
      const client = { rpc: vi.fn(async (name) => {
        if (name === "get_member_support_workspace") return { data: workspace(), error: null };
        if (name === "get_steward_away") return { data: { periods: [{ cover: "Jordan", steward: "Sam", end: "2026-11-22T15:00:00Z" }] }, error: null };
        if (name === "alert_member_emergency_steward") return { data: null, error: { code: "22023", message: "emergency steward alert rate limited" } };
        return { data: { saved: true }, error: null };
      }) };
      renderPlain(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones }}>
        <MemberSupportView actor={{ ...actor, chapterId: "ch-1" }} client={client} />
      </GroupTimeZonesProvider></LanguageProvider>);
      fireEvent.click(await screen.findByRole("button", { name: button }));
      expect(await screen.findByText(/Jordan.*Sam/)).toHaveTextContent(formatGroupMoment("2026-11-22T15:00:00Z", lang, "America/Los_Angeles"));
      const time = formatGroupMoment(latest, lang, "America/Los_Angeles");
      expect(time).toMatch(minute);
      expect(await screen.findByRole("alert")).toHaveTextContent(sentence.replace("{time}", time));
    } finally {
      vi.useRealTimers();
    }
  });

  // #13791: a staff role holder wearing the member hat sees only their own
  // records, as the "my records" label says; the steward hat shows all.
  it.each([
    ["member", "my records", 1, false],
    ["steward", null, 2, true],
  ])("shows a staff holder wearing the %s hat the matching records", async (hat, scope, rows, alexShown) => {
    const viewer = { ...staffActor, selectedHat: hat };
    renderPlain(<MemberSupportView actor={viewer} client={clientFor(richWorkspace())} />);
    expect(await screen.findByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
    if (scope) expect(document.querySelector(".member-support-scope")).toHaveTextContent(scope);
    fireEvent.click(screen.getByRole("button", { name: "Accommodations" }));
    expect(await screen.findByText("Earlier shift")).toBeVisible();
    expect(document.querySelectorAll(".member-support-card")).toHaveLength(rows);
    expect(screen.queryByText("Remote mornings") !== null).toBe(alexShown);
    fireEvent.click(screen.getByRole("button", { name: "HR contact" }));
    expect(screen.queryByText("Update") !== null).toBe(alexShown);
    expect(await screen.findByText("Schedule")).toBeVisible();
  });

  it("translates populated member-support status values in Spanish", async () => {
    const model = richWorkspace({
      onboardingPlan: { id: "plan-1", memberUserId: USER, status: "in_progress", completedStepIds: ["step-1"], assignedByLabel: "Sam" },
      onboardingRoster: [
        { id: "plan-2", memberLabel: "Alex Member", status: "active", completedStepIds: ["step-1"] },
        { id: "plan-3", memberLabel: "Jordan Member", status: "completed", completedStepIds: ["step-1", "step-2"] },
        { id: "plan-4", memberLabel: "Riley Member", status: "draft", completedStepIds: [] },
      ],
    });
    renderPlain(<LanguageProvider lang="es"><MemberSupportView actor={staffActor} client={clientFor(model)} /></LanguageProvider>);
    expect(await screen.findByRole("heading", { name: "Lista de derechos de emergencia" })).toBeInTheDocument();
    const statusText = () => [...document.querySelectorAll(".member-support-status")].map((node) => node.textContent);
    expect(statusText()).toEqual(expect.arrayContaining(["Guardado, sin alerta", "Miembro del comité alertado"]));
    // #14849: the staff list labels other members' alerts, so no chip says "tu Miembro del comité/a".
    expect(statusText().join("\n")).not.toMatch(/tu Miembro del comité\/a/);
    expect(statusText().join("\n")).not.toMatch(/\b(alerted|draft|active|completed|resolved|in_progress|not_started)\b/i);

    fireEvent.click(screen.getByRole("button", { name: "Incorporación" }));
    expect(screen.getByRole("heading", { name: "Incorporación de nuevos trabajadores" })).toBeInTheDocument();
    expect(statusText()).toEqual(expect.arrayContaining(["En curso"]));
    fireEvent.click(screen.getByText("Gestiona la incorporación"));
    expect(statusText()).toEqual(expect.arrayContaining(["En curso", "Activo", "Completado", "Borrador"]));
    expect(statusText().join("\n")).not.toMatch(/\b(alerted|draft|active|completed|resolved|in_progress|not_started)\b/i);
    expect(screen.queryByText(/^alerted$/i)).not.toBeInTheDocument();
  });

  it("renders Spanish copy on every member-support panel", async () => {
    renderPlain(<LanguageProvider lang="es"><MemberSupportView actor={actor} client={clientFor(workspace())} /></LanguageProvider>);
    expect(await screen.findByRole("heading", { name: "Lista de derechos de emergencia" })).toBeInTheDocument();
    expect(screen.getByText("Orientación urgente")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar progreso" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Adaptaciones" }));
    expect(screen.getByRole("heading", { name: "Solicitudes de adaptación" })).toBeInTheDocument();
    expect(screen.getByText("Aún no hay solicitudes")).toBeInTheDocument();
    expect(screen.getByText("Después de enviar una solicitud, puedes consultar su estado aquí.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Contacto de RR. HH." }));
    expect(screen.getByRole("heading", { name: "Contacto de RR. HH." })).toBeInTheDocument();
    expect(screen.getByText("El directorio de RR. HH. no está configurado")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Incorporación" }));
    expect(screen.getByRole("heading", { name: "Incorporación de nuevos trabajadores" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Primeros pasos" })).toBeInTheDocument();
    expect(screen.getByText(/empieza por la primera lección/)).toBeInTheDocument();
    expect(screen.getByText(/Luego revisa tu campaña \(en Ajustes en la web, arriba en Inicio en la app\)/)).toBeInTheDocument();
    for (const step of ["Bienvenida", "Completa tu perfil", "Conoce a tu contacto del comité", "Lee la guía de organización"]) expect(screen.getByText(step)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Mentoría" }));
    expect(screen.getByRole("heading", { name: "Mentoría" })).toBeInTheDocument();
    expect(screen.getByText("Aún no hay emparejamiento de mentoría")).toBeInTheDocument();
  });

  it("uses the organization's chapter term in the built-in onboarding guidance", async () => {
    renderPlain(<LanguageProvider lang="en" labelOverrides={{ "term.chapter": "unit" }}><MemberSupportView actor={actor} client={clientFor(workspace())} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Onboarding" }));
    expect(await screen.findByRole("heading", { name: "New-worker onboarding" })).toBeInTheDocument();
    expect(screen.getByText(/has no onboarding steps/)).toBeInTheDocument();
    expect(screen.getByText(/your unit’s news/)).toBeInTheDocument();
    expect(screen.getByText(/Then check your unit \(in Settings on the web/)).toBeInTheDocument();
  });

  it.each([
    ["en", "Onboarding", "Manage onboarding", "Unavailable"],
    ["es", "Incorporación", "Gestiona la incorporación", "No disponible"],
  ])("labels unfamiliar onboarding statuses on the plan and the staff backup list (%s)", async (lang, tab, manage, unavailable) => {
    const model = workspace({
      staff: true,
      onboardingPlan: { id: "own-plan", status: "new_plan_state" },
      onboardingRoster: [{ id: "staff-plan", memberLabel: "Alex Member", status: "new_roster_state" }],
    });
    const { container } = renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={staffActor} client={clientFor(model)} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    expect(screen.getAllByText(unavailable)).toHaveLength(2);
    expect(container).not.toHaveTextContent(/new[ _](plan|roster)[ _]state/);
    expect(screen.getByText(manage)).toBeInTheDocument();
  });

  it.each([
    ["en", "Handoffs", "Committee handoffs", "The new committee member takes over only after they confirm the handoff. Completed handoffs stay in history.", "Two-sided responsibility transfer"],
    ["es", "Traspasos", "Traspasos del comité", "El nuevo miembro del comité se hace cargo solo después de confirmar el traspaso. Los traspasos completados quedan en el historial.", "Traspaso de responsabilidad entre dos personas"],
  ])("explains when a new steward takes over in %s", async (lang, tab, title, intro, oldEyebrow) => {
    renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={staffActor} client={clientFor(richWorkspace())} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    const handoffs = within(await screen.findByRole("region", { name: title }));
    expect(handoffs.getByText(intro)).toBeInTheDocument();
    expect(handoffs.queryByText(oldEyebrow)).toBeNull();
  });

  it("names the steward role as the organizing committee in both languages", async () => {
    // Union Ground labels the steward hat as the organizing committee
    // ("Committee" / "Comité") everywhere: the hat picker, the case-history
    // role noun and every member-support panel.
    expect(t("es", "caseHistory.role.steward")).toBe("Comité");
    expect(t("en", "caseHistory.role.steward")).toBe("Committee");
    expect(t("es", "demo.hatSteward")).toBe("Comité");
    expect(t("en", "demo.hatSteward")).toBe("Committee");
    const role = "miembro del comité";

    const source = readFileSync("src/views/MemberSupportView.jsx", "utf8");
    const copyStart = source.indexOf("const COPY = {");
    const copyEnd = source.indexOf("\n};", copyStart);
    const copySource = source.slice(copyStart, copyEnd);
    const enBlock = copySource.slice(copySource.indexOf("\n  en: {"), copySource.indexOf("\n  es: {"));
    const esBlock = copySource.slice(copySource.indexOf("\n  es: {"));
    expect(esBlock).not.toMatch(/stewardship|delegad/i);
    // Copy values only: the COPY keys keep the shared role ids.
    const enValues = [...enBlock.matchAll(/"(?:[^"\\\n]|\\.)*"/g)].map(([literal]) => literal);
    expect(enValues.length).toBeGreaterThan(100);
    expect(enValues.filter((literal) => /steward|president|coordinator/i.test(literal))).toEqual([]);
    // Pinned to the merged English block (upstream's added states and
    // handoff copy, in this edition's committee wording).
    expect(createHash("sha256").update(enBlock).digest("hex")).toBe(
      "02e704b8589b4a820f59717cf6902f5dc0d69bb65dd3aee757404f14133d704c",
    );

    // #14849 (area 2b-2): the desk writes the role as its title, Delegado/a,
    // with no gendered article around it.
    const title = "miembro del comité";
    const spanishDesk = renderPlain(<LanguageProvider lang="es"><MemberSupportView actor={actor} client={clientFor(workspace())} /></LanguageProvider>);
    expect(await screen.findByRole("heading", { name: "Lista de derechos de emergencia" })).toBeInTheDocument();
    expect(spanishDesk.container.textContent).not.toMatch(/stewardship/i);
    expect(screen.getByRole("button", { name: `Alertar a un ${title} ahora` })).toBeInTheDocument();
    expect(screen.getByText("Pide que esté presente un compañero o compañera de trabajo. El empleador puede negarse, pero vale la pena pedirlo.")).toBeInTheDocument();
    expect(screen.getByText("Incluye solo lo que necesita para responder un miembro del comité autorizado.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Respuesta previa a la disciplina/ }));
    expect(screen.getByText(`Contacta a un ${title} antes de enviar una respuesta.`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Trabajo inseguro/ }));
    expect(screen.getByText(`Contacta a un ${title} para el seguimiento.`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Reunión disciplinaria/ }));
    fireEvent.click(screen.getByRole("button", { name: `Alertar a un ${title} ahora` }));
    await waitFor(() => expect(screen.getByText(`Alerta urgente enviada a un ${title}.`)).toBeInTheDocument());
    expect(spanishDesk.container.textContent).not.toMatch(/stewardship/i);
    spanishDesk.unmount();

    const handoffClient = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") return { data: { items: [], nextCursor: null }, error: null };
      return { data: { saved: true }, error: null };
    }) };
    const spanishHandoffs = renderPlain(<LanguageProvider lang="es"><MemberSupportView actor={staffActor} client={handoffClient} /></LanguageProvider>);
    expect(await screen.findByRole("heading", { name: `Alertas abiertas de ${title}` })).toBeInTheDocument();
    expect(spanishHandoffs.container.textContent).not.toMatch(/stewardship/i);
    fireEvent.click(screen.getByRole("button", { name: "Traspasos" }));
    expect(await screen.findByRole("heading", { name: "Traspasos del comité" })).toBeInTheDocument();
    expect(spanishHandoffs.container.textContent).not.toMatch(/stewardship/i);
    expect(screen.getByLabelText("Miembro del comité que recibe")).toBeInTheDocument();
    const stewardSearch = screen.getByLabelText(`Buscar al ${title} que recibe`);
    expect(stewardSearch).toHaveAttribute("placeholder", `Buscar al ${title} que recibe`);
    expect(screen.getByText("Incluye solo el contexto que necesita el miembro del comité que recibe al trabajador.")).toBeInTheDocument();
    spanishHandoffs.unmount();

    const english = renderPlain(<LanguageProvider lang="en"><MemberSupportView actor={staffActor} client={handoffClient} /></LanguageProvider>);
    expect(await screen.findByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Open committee member alerts" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Alert a committee member now" })).toBeInTheDocument();
    expect(screen.getByText("Right after, write down the time, place, people, and documents, and tell a committee member or organizer.")).toBeInTheDocument();
    expect(screen.getByText("Only include what an authorized committee member needs to respond.")).toBeInTheDocument();
    expect(english.container.textContent).not.toMatch(/delegado|steward/i);
    fireEvent.click(screen.getByRole("button", { name: "Handoffs" }));
    expect(await screen.findByRole("heading", { name: "Committee handoffs" })).toBeInTheDocument();
    expect(screen.getByLabelText("Receiving committee member")).toBeInTheDocument();
    expect(screen.getByLabelText("Search receiving committee members")).toHaveAttribute("placeholder", "Search receiving committee members");
    expect(screen.getByText("Include only the context the receiving committee member needs.")).toBeInTheDocument();
    expect(english.container.textContent).not.toMatch(/delegado/i);
  });

  it("names the staff hat in the scope badge instead of printing its English id", async () => {
    const spanish = renderPlain(<LanguageProvider lang="es"><MemberSupportView actor={staffActor} client={clientFor(richWorkspace())} /></LanguageProvider>);
    expect(await screen.findByRole("heading", { name: "Lista de derechos de emergencia" })).toBeInTheDocument();
    const scope = () => document.querySelector(".member-support-scope").textContent;
    expect(scope()).toBe("espacio de comité");
    expect(scope()).not.toMatch(/steward/i);
    spanish.unmount();

    const vp = renderPlain(<MemberSupportView actor={{ ...staffActor, selectedHat: "vp", organizationRoles: ["vp"] }} client={clientFor(richWorkspace())} />);
    expect(await screen.findByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
    expect(scope()).toBe("Campaign chair workspace");
    expect(scope()).not.toMatch(/\bvp\b/);
    vp.unmount();
  });

  // Before recognition most
  // private-sector workers have no right to a representative in an
  // investigatory meeting. No worker-facing checklist may promise one, on the
  // web desk (both languages) or in the shared contract the native app reads.
  it("promises no right to union representation in any emergency checklist", async () => {
    const REPRESENTATION_CLAIM = /union representation|representation|representaci[oó]n|representante|waive|renunci|Weingarten|steward|delegad/i;
    const source = readFileSync("src/views/MemberSupportView.jsx", "utf8");
    const copy = source.slice(source.indexOf("const COPY = {"), source.indexOf("\n};", source.indexOf("const COPY = {")));
    for (const lang of ["en", "es"]) {
      const block = lang === "en"
        ? copy.slice(copy.indexOf("\n  en: {"), copy.indexOf("\n  es: {"))
        : copy.slice(copy.indexOf("\n  es: {"));
      const scenarios = block.slice(block.indexOf("      scenarios: {"), block.indexOf("\n    accommodations: {"));
      expect(scenarios, `${lang} scenarios block`).toContain("disciplinary_meeting");
      expect(scenarios, `${lang} checklist`).not.toMatch(REPRESENTATION_CLAIM);
    }
    for (const scenario of EMERGENCY_SCENARIOS) {
      expect([scenario.label, scenario.summary, ...scenario.steps].join(" "), scenario.id).not.toMatch(REPRESENTATION_CLAIM);
    }
    const meeting = EMERGENCY_SCENARIOS.find((item) => item.id === "disciplinary_meeting");
    expect(meeting.steps).toHaveLength(4);
    expect(meeting.steps[1]).toBe("Ask for a coworker to be present. The employer may say no, but asking is still worth it.");

    for (const lang of ["en", "es"]) {
      const view = render(<LanguageProvider lang={lang}><MemberSupportView actor={actor} client={clientFor(workspace())} /></LanguageProvider>);
      expect(await screen.findByRole("heading", { name: lang === "en" ? "Emergency rights checklist" : "Lista de derechos de emergencia" })).toBeInTheDocument();
      expect(view.container.querySelector("#member-support-rights-title").closest("section").textContent).not.toMatch(REPRESENTATION_CLAIM);
      expect(screen.getByText(lang === "en"
        ? "Ask for a coworker to be present. The employer may say no, but asking is still worth it."
        : "Pide que esté presente un compañero o compañera de trabajo. El empleador puede negarse, pero vale la pena pedirlo.")).toBeInTheDocument();
      view.unmount();
    }
  });

  it("does not style member-support tabs as buttons", () => {
    const css = readFileSync("src/features/memberSupport/member-support.css", "utf8");
    expect(css).not.toMatch(/\.member-support-tabs button/);
  });

  it("offers the staff-only handoffs tab to a staff hat only", async () => {
    const staffRender = renderPlain(<MemberSupportView actor={staffActor} client={clientFor(richWorkspace())} />);
    expect(await screen.findByRole("button", { name: "Handoffs" })).toBeInTheDocument();
    staffRender.unmount();

    renderPlain(<MemberSupportView actor={actor} client={clientFor(workspace())} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });
    expect(screen.queryByRole("button", { name: "Handoffs" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Handoffs" })).toBeNull();
    expect(document.querySelector('a[href="/m/support/handoffs"]')).toBeNull();
  });

  // UX-UG-MEMBER-SUPPORT-DESK-UNMOUNTS-EVERY-PANEL-ON-SAVE-20260920: a
  // post-write revalidation of the same actor's desk must not tear the open
  // panel tree down, while an actor-identity change still replaces the desk.
  it("keeps the emergency panel, chosen scenario, and focus mounted across a save", async () => {
    // A browser moves focus off a disabled control at the next rendering
    // update; this test proves the panel never lets that happen mid-save.
    enableFocusFixup();
    let releaseSave;
    const saveGate = new Promise((resolve) => { releaseSave = resolve; });
    let releaseReload;
    const reloadGate = new Promise((resolve) => { releaseReload = resolve; });
    let workspaceLoads = 0;
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") {
        workspaceLoads += 1;
        if (workspaceLoads >= 2) await reloadGate;
        return { data: richWorkspace(), error: null };
      }
      if (name === "save_member_emergency_checklist") { await saveGate; return { data: { saved: true }, error: null }; }
      return { data: { saved: true }, error: null };
    }) };
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });

    const chosenScenario = screen.getByRole("button", { name: /Pre-discipline response/ });
    fireEvent.click(chosenScenario);
    expect(chosenScenario).toHaveAttribute("aria-pressed", "true");
    const save = screen.getByRole("button", { name: "Save progress" });
    save.focus();
    expect(document.activeElement).toBe(save);
    fireEvent.click(save);
    // A disabled element loses focus at the next rendering update (the HTML
    // focus fixup rule, which jsdom 31 runs on a timer). Let one pass before
    // checking focus, so this asserts the outcome, not a race with that timer.
    await afterRenderingUpdate();

    // Mid-write: the panel stays mounted with the chosen scenario, no
    // loading interstitial replaces it, and focus never falls to body.
    expect(screen.getByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Loading worker support…" })).toBeNull();
    expect(screen.getByRole("button", { name: /Pre-discipline response/ })).toHaveAttribute("aria-pressed", "true");
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(document.activeElement).toBe(save);
    // Still one write: a second click while it runs saves nothing more.
    fireEvent.click(save);
    expect(client.rpc.mock.calls.filter(([name]) => name === "save_member_emergency_checklist")).toHaveLength(1);
    expect(document.activeElement).not.toBe(document.body);

    releaseSave();
    await waitFor(() => expect(workspaceLoads).toBe(2));
    await afterRenderingUpdate();
    // During the post-write revalidation the open panel must stay mounted.
    expect(screen.getByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Loading worker support…" })).toBeNull();
    expect(screen.getByRole("button", { name: /Pre-discipline response/ })).toHaveAttribute("aria-pressed", "true");
    expect(document.activeElement).toBe(save);
    expect(document.activeElement).not.toBe(document.body);

    releaseReload();
    await waitFor(() => expect(save).not.toHaveAttribute("aria-disabled"));
    expect(within(save.closest("form")).getByText("Checklist progress saved.")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Loading worker support…" })).toBeNull();
    expect(screen.getByRole("button", { name: /Pre-discipline response/ })).toHaveAttribute("aria-pressed", "true");
    expect(document.activeElement).toBe(save);
    expect(document.activeElement).not.toBe(document.body);
  });

  it.each(["alert", "resolve", "staff resolve"])("hands %s focus to a stable result after the held write", async (action) => {
    enableFocusFixup();
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const own = { id: checklist, attemptId: wire.a, memberUserId: USER, memberLabel: "Morgan Member", scenario: "disciplinary_meeting", status: action === "alert" ? "draft" : "alerted", completedSteps: [], notes: "" };
    let model = richWorkspace({ emergencyChecklists: [own, ...(action === "staff resolve" ? [{ ...own, id: wire.b, memberUserId: "member-2", memberLabel: "Alex Member" }] : [])] });
    const rpcName = action === "alert" ? "alert_member_emergency_steward" : wire.resolve;
    const client = { rpc: vi.fn(async name => {
      if (name === "get_member_support_workspace") return { data: model, error: null };
      if (name === rpcName) {
        await held;
        model = { ...model, emergencyChecklists: model.emergencyChecklists.map(item => item.id === (action === "staff resolve" ? wire.b : checklist) ? { ...item, status: action === "alert" ? "alerted" : "resolved", stewardsNotified: 1 } : item) };
      }
      // #13805: an alert reads as sent only when the server says who was notified.
      return { data: action === "alert" ? sentAlert : { ...resolveReceipt.data, id: action === "staff resolve" ? wire.b : checklist }, error: null };
    }) };
    renderPlain(<MemberSupportView actor={action === "staff resolve" ? staffActor : actor} client={client} />);
    const control = await screen.findByRole("button", { name: action === "alert" ? "Alert a committee member now" : action === "resolve" ? "Mark alert resolved" : "Resolve alert" });
    control.focus(); fireEvent.click(control);
    await afterRenderingUpdate();
    expect(control).toHaveFocus();
    expect(control).toBeEnabled();
    expect(control).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(control);
    expect(client.rpc.mock.calls.filter(([name]) => name === rpcName)).toHaveLength(1);
    const form = control.closest("form");
    release();
    const result = action === "staff resolve"
      ? document.getElementById("member-support-alerts-title")
      : await within(form).findByText(action === "alert" ? "Urgent committee member alert sent." : "Emergency alert resolved.");
    await waitFor(() => expect(result).toHaveFocus());
    await afterRenderingUpdate();
    expect(result).toHaveFocus();
    if (action === "alert") expect(control).toBeDisabled();
    else expect(control).not.toBeInTheDocument();
  });


  it("retains handoff search queries and results across a handoff action", async () => {
    let releaseReload;
    const reloadGate = new Promise((resolve) => { releaseReload = resolve; });
    let workspaceLoads = 0;
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") {
        workspaceLoads += 1;
        if (workspaceLoads >= 2) await reloadGate;
        return { data: richWorkspace(), error: null };
      }
      if (name === "list_member_handoffs_v2") return { data: { items: [], nextCursor: null }, error: null };
      if (name === "search_handoff_members") return { data: [{ userId: "member-2", displayName: "Alex Member" }], error: null };
      if (name === "search_handoff_stewards") return { data: [{ userId: "steward-2", displayName: "Taylor Steward" }], error: null };
      return { data: { saved: true }, error: null };
    }) };
    renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
    await screen.findByRole("heading", { name: "Committee handoffs" });

    fireEvent.change(screen.getByLabelText("Search workers for handoff"), { target: { value: "Alex" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Search" })[0]);
    fireEvent.change(screen.getByLabelText("Search receiving committee members"), { target: { value: "Taylor" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Search" })[1]);
    await screen.findByRole("option", { name: "Alex Member" });
    await screen.findByRole("option", { name: "Taylor Steward" });

    fireEvent.change(screen.getByLabelText("Worker"), { target: { value: "member-2" } });
    fireEvent.change(screen.getByLabelText("Receiving committee member"), { target: { value: "steward-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Send handoff" }));
    await waitFor(() => expect(workspaceLoads).toBe(2));
    expect(screen.getByRole("heading", { name: "Committee handoffs" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Loading worker support…" })).toBeNull();
    expect(screen.getByLabelText("Search workers for handoff")).toHaveValue("Alex");
    expect(screen.getByLabelText("Search receiving committee members")).toHaveValue("Taylor");
    expect(screen.getByRole("option", { name: "Alex Member" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Taylor Steward" })).toBeInTheDocument();

    releaseReload();
    await waitFor(() => expect(document.querySelector(".member-support-notice")).toHaveTextContent("Handoff sent for acknowledgement."));
    expect(screen.getByRole("heading", { name: "Committee handoffs" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Loading worker support…" })).toBeNull();
    expect(screen.getByLabelText("Search workers for handoff")).toHaveValue("Alex");
    expect(screen.getByLabelText("Search receiving committee members")).toHaveValue("Taylor");
    expect(screen.getByRole("option", { name: "Alex Member" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Taylor Steward" })).toBeInTheDocument();
  });

  it("replaces the desk behind the loading state when the actor identity changes", async () => {
    let releaseSecondLoad;
    const secondLoadGate = new Promise((resolve) => { releaseSecondLoad = resolve; });
    let workspaceLoads = 0;
    const client = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") {
        workspaceLoads += 1;
        if (workspaceLoads === 2) await secondLoadGate;
        return { data: richWorkspace(), error: null };
      }
      return { data: { saved: true }, error: null };
    }) };
    const { rerender } = renderPlain(<MemberSupportView actor={actor} client={client} />);
    await screen.findByRole("heading", { name: "Emergency rights checklist" });

    rerender(<MemberSupportView actor={{ ...actor, userId: "99999999-9999-4999-8999-999999999999" }} client={client} />);
    // The previous actor's desk is immediately replaced by the loading
    // state rather than silently refreshing stale records in place.
    expect(screen.queryByRole("heading", { name: "Emergency rights checklist" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Loading worker support…" })).toBeInTheDocument();
    releaseSecondLoad();
    expect(await screen.findByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
    expect(workspaceLoads).toBe(2);
  });

  it("refetches only the handoff list when the status filter changes", async () => {
    const client = { rpc: vi.fn(async (name, args = {}) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") return { data: { items: [], nextCursor: null }, error: null };
      return { data: { saved: true }, error: null };
    }) };
    renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
    await screen.findByRole("heading", { name: "Committee handoffs" });
    const workspaceCalls = client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace").length;

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "pending" } });
    await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("list_member_handoffs_v2", expect.objectContaining({ p_status: "pending" })));
    expect(screen.getByRole("heading", { name: "Committee handoffs" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Loading worker support…" })).toBeNull();
    expect(client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace")).toHaveLength(workspaceCalls);
  });

  // UX-UG-MEMBER-SUPPORT-DATES-FOLLOW-THE-BROWSER-NOT-THE-MEMBER-20260920.
  // The submission is Aug 1 in the starting zone and Aug 2 in UTC. Follow-up
  // and mentorship dates are stored calendar days, including the year boundary.
  it("renders member-support dates in the app's locale", async () => {
    const created = new Date("2026-08-01T12:00:00.000Z");
    const model = richWorkspace();
    model.accommodations[0].submittedAt = "2026-08-02T02:30:00Z";
    // #9530: a stamp is a moment with its group's zone named, no seconds.
    const spanishStamp = formatGroupMoment(created, "es");
    const englishStamp = formatGroupMoment(created, "en");
    // Without this the assertions below could pass on a no-op.
    expect(spanishStamp).not.toBe(englishStamp);
    expect(Intl.DateTimeFormat().resolvedOptions().locale).toBe("en-US");

    const handoffClient = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: model, error: null };
      if (name === "list_member_handoffs_v2") {
        return { data: { items: [{
          id: "handoff-1", memberId: "member-2", memberName: "Alex Member",
          fromStewardName: "Morgan Member", toStewardName: "Taylor Steward",
          direction: "incoming", status: "pending", createdAt: created.toISOString(),
        }], nextCursor: null }, error: null };
      }
      return { data: { saved: true }, error: null };
    }) };

    const spanish = renderPlain(<LanguageProvider lang="es"><MemberSupportView actor={staffActor} client={handoffClient} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Adaptaciones" }));
    expect.soft(spanish.container.textContent).toContain("· 1 ago 2026");
    expect(spanish.container.textContent).not.toContain("Aug 1, 2026");

    fireEvent.click(screen.getByRole("button", { name: "Contacto de RR. HH." }));
    expect(spanish.container.textContent).toContain(`· ${spanishStamp}`);
    expect.soft(spanish.container.textContent).toContain("Seguimiento 2 ago 2026");
    expect(spanish.container.textContent).not.toContain("2026-08-02");

    fireEvent.click(screen.getByRole("button", { name: "Mentoría" }));
    expect.soft(spanish.container.textContent).toContain("Inició 1 ene 2026");
    expect(spanish.container.textContent).not.toContain("2026-01-01");

    fireEvent.click(screen.getByRole("button", { name: "Traspasos" }));
    expect(await screen.findByText(/Morgan Member → Taylor Steward/)).toBeInTheDocument();
    expect(spanish.container.textContent).toContain(spanishStamp);
    expect(spanish.container.textContent).not.toContain(englishStamp);
    spanish.unmount();

    const english = renderPlain(<LanguageProvider lang="en"><MemberSupportView actor={staffActor} client={handoffClient} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    expect.soft(english.container.textContent).toContain("· Aug 1, 2026");
    fireEvent.click(screen.getByRole("button", { name: "HR contact" }));
    expect.soft(english.container.textContent).toContain("Follow up Aug 2, 2026");
    fireEvent.click(screen.getByRole("button", { name: "Mentorship" }));
    expect.soft(english.container.textContent).toContain("Started Jan 1, 2026");
    expect(english.container.textContent).not.toContain("2026-01-01");
  });

  it("falls back to the unavailable label instead of printing Invalid Date", async () => {
    const model = richWorkspace({
      accommodations: [
        { id: "request-bad", memberUserId: USER, memberLabel: "Morgan Member", canReview: true, requestType: "schedule", description: "Earlier shift", status: "submitted", submittedAt: "not-a-date" },
      ],
    });
    renderPlain(<MemberSupportView actor={staffActor} client={clientFor(model)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    expect(screen.getByText(/date unavailable/)).toBeInTheDocument();
    expect(screen.queryByText(/Invalid Date/)).toBeNull();
  });
});

// BUG-UG-PR1815-SUPPORT-HANDOFFS-MEMBER-NOT-DENIED-AT-A6-20260916: hiding
// the staff-only tab is not the same as refusing its URL. A member who pastes
// /m/support/handoffs must be repaired onto /m by the SAME mechanism that
// repairs a member off /m/admin (explicitHatAllowsView + the redirect effect
// in src/App.jsx), while a staff hat keeps the route untouched.
describe("the staff-only handoffs route", () => {
  beforeEach(() => {
    window.scrollTo = vi.fn();
    global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
  });

  afterEach(() => {
    window.history.replaceState({}, "", "/m");
  });

  it("registers the contract's staffOnly tabs as refused member destinations", () => {
    expect(MEMBER_SUPPORT_TABS.filter((tab) => tab.staffOnly).map((tab) => tab.id)).toEqual(["handoffs"]);
    // Coordination and the shared union connection tool use the same registry
    // (tests/coordination-staff-only-tab-routes.test.jsx owns their outcomes).
    expect(STAFF_ONLY_WORKSPACE_TAB_PATHS).toEqual([
      "/m/organize/connections",
      "/m/support/handoffs",
      "/m/coordination/coalitions",
      "/m/coordination/operations",
      "/m/coordination/mobilize",
    ]);
    expect(isStaffOnlyWorkspaceTabPath("/m/support/handoffs")).toBe(true);
    expect(isStaffOnlyWorkspaceTabPath("/m/support/handoffs/")).toBe(true);
    // The member workspace and its member tabs are untouched.
    expect(isStaffOnlyWorkspaceTabPath("/m/support")).toBe(false);
    expect(isStaffOnlyWorkspaceTabPath("/m/support/mentorship")).toBe(false);
  });

  it("repairs a member off the handoffs URL onto /m without advertising it", async () => {
    primeDemoHat("member");
    window.history.replaceState({}, "", "/m/support/handoffs?demo=1");
    renderPlain(<App />);
    expect(await screen.findByRole("heading", { name: PHONE_HOME_GREETING })).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe("/m"));
    // The SAMPLE rider the denied link carried survives the repair.
    expect(window.location.search).toBe("?demo=1");
    expect(screen.getByText("Your Worker role cannot open that page. Opening Home instead.")).toBeInTheDocument();
    // No private surface, and the refused destination is never linked.
    expect(document.querySelector(".workspace-pages, .automation-pages, .tasks-screen")).toBeNull();
    expect(document.querySelector(".member-support-desk")).toBeNull();
    expect(document.querySelector('a[href="/m/support/handoffs"], a[href^="/m/support/handoffs?"]')).toBeNull();
  });

  it("keeps the handoffs URL for a steward hat", async () => {
    primeDemoHat("steward");
    window.history.replaceState({}, "", "/m/support/handoffs?demo=1");
    renderPlain(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Worker support" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/m/support/handoffs");
    expect(screen.queryByText("Your Worker role cannot open that page. Opening Home instead.")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// UX-UG-MEMBER-SUPPORT-DESK-ES-USTED-REGISTER-20260920
//
// The desk keeps its bilingual copy in a module-private `COPY[lang]` table,
// a shape neither the catalogue sweep nor the feature-copy walker in
// tests/i18n-coverage.test.jsx reaches, and src/views/MemberSupportView.jsx is
// in neither TRANSLATED_VIEWS nor FEATURE_COPY_REMAINING. It therefore missed
// every usted census and kept formal imperatives while every screen around it
// reads tú. This guard owns the register for COPY.es so a formal form cannot
// come back.
//
// Two properties carried over from the sibling guard in
// tests/qa-entry-points-register.test.jsx, both load-bearing here:
//
// 1. Boundaries are a Spanish letter class, not `\b`. `\b` is ASCII-only, so
//    `\baléjese\b` can never match "Aléjese del peligro…" — the accent is a
//    non-word character to it. The self-test below keeps that case reachable.
// 2. Rendered text is read node by node, never as one `textContent` blob.
//    `textContent` concatenates sibling elements with no separator, which
//    destroys the left boundary of the first word of a sibling.
//
// `su`/`sus`/`le`/`les` are deliberately NOT markers here. This desk uses them
// in the third person about records, never about the reader ("…sin exponerlo
// fuera de sus participantes"), so they would only produce false failures.
// `solicita` is not a marker either: Main's usted question "¿Qué cambio o apoyo
// solicita?" is spelled exactly like the tú imperative the repaired scenario
// summary now uses ("…solicita representación…"). Morphology cannot separate
// them, so that one string is held by the frozen-copy check below instead.
// ---------------------------------------------------------------------------

// Every formal form Main's desk copy actually carried, plus the shared set the
// QA register guards carry, kept in step so a revert reaching for any of them
// is caught here too. `aléjese` and `dé` are the accented cases.
const DESK_USTED_WORDS = [
  "usted", "ustedes",
  "use", "complete", "vuelva", "seleccione", "intente", "inténtelo",
  "incluya", "elija", "pause", "solicite", "conserve", "pregunte",
  "renuncie", "especule", "anote", "confirme", "contacte", "atienda",
  "aléjese", "notifique", "documente", "agregue",
  "publique", "envíe", "busque", "haga", "dé", "escriba", "añada",
  "revise", "ingrese",
];
const DESK_LETTER = "A-Za-zÁÉÍÓÚÜÑáéíóúüñ";
const DESK_USTED_MARKERS = new RegExp(
  `(?<![${DESK_LETTER}])(?:${DESK_USTED_WORDS.join("|")})(?![${DESK_LETTER}])`,
  "i",
);

// Main's Spanish desk copy at e8245e1d8, one entry per repaired string. None of
// them may reappear in the copy table, and the marker set has to catch every one
// whose formal form is unambiguous.
const MAIN_ES_FORMAL_DESK_COPY = Object.freeze([
  "Use un espacio protegido para orientación urgente, solicitudes de adaptación, contacto con RR. HH., incorporación y mentoría.",
  "Complete la verificación configurada antes de abrir los registros protegidos de apoyo al miembro.",
  "Vuelva a Miembro o seleccione un sombrero de personal otorgado a esta cuenta.",
  "Intente de nuevo. Ningún registro protegido se modificó.",
  "Incluya solo el contexto que necesita el delegado que recibe.",
  "Elija de los resultados de búsqueda",
  "Incluya solo lo que un delegado autorizado necesita para responder.",
  "Pause la reunión, solicite representación y conserve los detalles mientras se contacta ayuda.",
  "Pregunte si la reunión podría llevar a una medida disciplinaria.",
  "Solicite claramente un delegado o representante.",
  "No renuncie a la representación ni especule sobre los hechos.",
  "Anote la hora, el lugar, las personas participantes y los documentos solicitados.",
  "Use el plazo de respuesta para entender los cargos, reunir registros y preparar una respuesta con apoyo.",
  "Solicite por escrito las acusaciones y el material de respaldo.",
  "Confirme la fecha límite de respuesta.",
  "Contacte a un delegado antes de enviar una respuesta.",
  "Conserve una copia de todo lo enviado.",
  "Atienda primero el peligro inmediato, luego conserve los hechos y use el canal de seguridad apropiado.",
  "Aléjese del peligro inmediato cuando pueda hacerlo de forma segura.",
  "Notifique al contacto de emergencia o de seguridad del trabajo apropiado.",
  "Documente la condición sin exponer información protegida del miembro.",
  "Contacte a un delegado para el seguimiento.",
  "¿Qué cambio o apoyo solicita?",
  "No agregue historiales médicos ni un diagnóstico a menos que el proceso lo exija.",
  "Elija un miembro",
]);

// The one Main string the word-marker set cannot carry, for the reason in the
// header note. It is still held by the frozen-copy check.
const DESK_MORPHOLOGICALLY_AMBIGUOUS = new Set(["¿Qué cambio o apoyo solicita?"]);

// The English half of every repaired pair: the register record changed the ES
// side only, so these must still be present byte for byte. The two bounded
// state bodies were reworded in both locales on purpose by
// UX-UG-MEMBER-SUPPORT-ERROR-STATES-DEAD-END-20261018 (plain words and
// a next step), so their entries carry that record's English.
const DESK_EN_UNCHANGED = Object.freeze([
  "Use one protected workspace for urgent guidance, accommodation intake, HR outreach, onboarding, and mentorship.",
  "Your current sign-in hasn't passed two-step verification. Sign in again and enter your two-step code, then come back. Your two-step setup is in Settings.",
  "Go back to Worker, or choose a staff role this account actually has. Ask an Admin if a role you need is missing.",
  "Try again. No protected record was changed.",
  "Include only the context the receiving committee member needs.",
  "Choose from search results",
  "Only include what an authorized committee member needs to respond.",
  // (October 15, 2026) rewrote the disciplinary-meeting
  // checklist in both languages; these are its current English lines.
  "Ask whether it could lead to discipline, ask for a coworker to be present, and keep a record while you reach the committee.",
  "Ask whether the meeting could lead to discipline.",
  "Ask for a coworker to be present. The employer may say no, but asking is still worth it.",
  "Stay calm. Don't guess or speculate, don't sign anything you disagree with, and ask for a copy of anything you are given or asked to sign.",
  "Right after, write down the time, place, people, and documents, and tell a committee member or organizer.",
  "Use the response window to understand the charges, gather records, and prepare a supported answer.",
  "Request the allegations and supporting material in writing.",
  "Confirm the response deadline.",
  "Contact a committee member before submitting a response.",
  "Keep a copy of everything submitted.",
  "Address immediate danger first, then preserve facts and use the appropriate safety channel.",
  "Move away from immediate danger when you can do so safely.",
  "Notify the appropriate emergency or workplace safety contact.",
  "Document the condition without exposing protected worker information.",
  "Contact a committee member for follow-through.",
  "What change or support are you requesting?",
  "Do not add medical records or a diagnosis unless the process explicitly requires it.",
  "Choose a worker",
]);

function deskCopyBlocks() {
  const source = readFileSync("src/views/MemberSupportView.jsx", "utf8");
  const copy = source.slice(source.indexOf("const COPY = {"));
  const body = copy.slice(0, copy.indexOf("\n};"));
  const esAt = body.indexOf("\n  es: {");
  return { en: body.slice(body.indexOf("\n  en: {"), esAt), es: body.slice(esAt) };
}

// Only the quoted literals: an object key such as `use:` would otherwise read
// as a formal imperative that never reaches a screen.
function stringLiterals(block) {
  return block.match(/"(?:[^"\\\n]|\\.)*"/g).map((literal) => literal.slice(1, -1));
}

// Every text node on its own line: sibling elements must not be concatenated
// into a word that never appears on screen, in either direction.
function deskTextLines(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const lines = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue.trim();
    if (text) lines.push(text);
  }
  return lines;
}

function expectNoFormalForm(lines, where) {
  for (const line of lines) {
    expect(line, `${where} still uses usted: ${line}`).not.toMatch(DESK_USTED_MARKERS);
  }
}

describe("the member-support desk speaks tú in Spanish", () => {
  it("uses Spanish letter-class boundaries that `\\b` cannot provide", () => {
    // An imperative that ends on an accent is reachable here and unreachable
    // with `\b`: `é` is a non-word character, so `\bdé\b` has no right boundary.
    expect("Dé los hechos").toMatch(DESK_USTED_MARKERS);
    expect(/\bdé\b/i.test("Dé los hechos")).toBe(false);
    expect("Aléjese del peligro inmediato").toMatch(DESK_USTED_MARKERS);
    // And the boundary does not fire inside a longer word.
    expect("No agregues un diagnóstico").not.toMatch(DESK_USTED_MARKERS);
    expect("No renuncies ni especules").not.toMatch(DESK_USTED_MARKERS);
    expect("{completed} de {total} pasos completos").not.toMatch(DESK_USTED_MARKERS);
    // `complete` is a marker, but the desk's own infinitive must survive it.
    expect("No se pudo completar la búsqueda de trabajadores.").not.toMatch(DESK_USTED_MARKERS);
    expect("Complete la verificación configurada").toMatch(DESK_USTED_MARKERS);
    // The ambiguous form stays out of the marker set: it is the repaired copy.
    expect("Pausa la reunión, solicita representación").not.toMatch(DESK_USTED_MARKERS);
  });

  it("fails on every formal string Main's desk carried", () => {
    const es = deskCopyBlocks().es;
    for (const line of MAIN_ES_FORMAL_DESK_COPY) {
      if (!DESK_MORPHOLOGICALLY_AMBIGUOUS.has(line)) {
        expect(line, `marker set misses: ${line}`).toMatch(DESK_USTED_MARKERS);
      }
      expect(es, `still on Main's copy: ${line}`).not.toContain(line);
    }
    expect(DESK_MORPHOLOGICALLY_AMBIGUOUS.size, "the exemption may not grow").toBe(1);
  });

  it("leaves no formal form in the desk's private Spanish copy table", () => {
    const literals = stringLiterals(deskCopyBlocks().es);
    expect(literals.length, "es copy block did not parse").toBeGreaterThan(200);
    expectNoFormalForm(literals, "COPY.es");

    // Negative imperatives move to the tú subjunctive, and a subordinate verb
    // whose subject is the reader agrees with it.
    expect(literals).toContain("Mantén la calma. No adivines ni especules, no firmes nada con lo que no estés de acuerdo y pide una copia de todo lo que te entreguen o te pidan firmar.");
    expect(literals).toContain("No agregues historiales médicos ni un diagnóstico a menos que el proceso lo exija.");
    expect(literals).toContain("Aléjate del peligro inmediato cuando puedas hacerlo de forma segura.");
    expect(literals).toContain("¿Qué cambio o apoyo solicitas?");

    // Infinitives and strings whose subject is not the reader do not move.
    expect(literals).toContain("Intentar de nuevo");
    expect(literals).toContain("Empezar mi plan de incorporación");
    expect(literals).toContain("Elegir");
    expect(literals).toContain("Estos programas estarán disponibles cuando un/a Administrador/a cree la primera organización y active la participación.");
    expect(literals).toContain("El personal puede crear un emparejamiento formal sin exponerlo fuera de sus participantes y el equipo autorizado.");
  });

  it("leaves the English desk copy unchanged", () => {
    const en = deskCopyBlocks().en;
    for (const line of DESK_EN_UNCHANGED) {
      expect(en, `English desk copy moved: ${line}`).toContain(line);
    }
  });

  it("renders every Spanish panel with no formal form on screen", async () => {
    const member = renderPlain(<LanguageProvider lang="es"><MemberSupportView actor={actor} client={clientFor(richWorkspace({ staff: false }))} /></LanguageProvider>);
    expect(await screen.findByRole("heading", { name: "Lista de derechos de emergencia" })).toBeInTheDocument();
    for (const scenario of ["Reunión disciplinaria", "Respuesta previa a la disciplina", "Trabajo inseguro"]) {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(scenario) }));
      expectNoFormalForm(deskTextLines(member.container), `rights/${scenario}`);
    }
    for (const tab of ["Adaptaciones", "Contacto de RR. HH.", "Incorporación", "Mentoría"]) {
      fireEvent.click(screen.getByRole("button", { name: tab }));
      expectNoFormalForm(deskTextLines(member.container), tab);
    }
    member.unmount();

    const handoffClient = { rpc: vi.fn(async (name) => {
      if (name === "get_member_support_workspace") return { data: richWorkspace(), error: null };
      if (name === "list_member_handoffs_v2") return { data: { items: [], nextCursor: null }, error: null };
      return { data: { saved: true }, error: null };
    }) };
    const staff = renderPlain(<LanguageProvider lang="es"><MemberSupportView actor={staffActor} client={handoffClient} /></LanguageProvider>);
    expect(await screen.findByRole("heading", { name: "Lista de derechos de emergencia" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Traspasos" }));
    expect(await screen.findByRole("heading", { name: "Traspasos del comité" })).toBeInTheDocument();
    expectNoFormalForm(deskTextLines(staff.container), "Traspasos");
  });

  it("renders the bounded Spanish states with no formal form on screen", async () => {
    const cases = [
      ["mfa_required", { code: "42501", message: "MFA required" }, "Se requiere verificación en dos pasos"],
      ["unauthorized", { code: "42501", message: "not permitted" }, "El apoyo a trabajadores no está abierto para este rol"],
      ["error", new Error("boom"), "No se pudo cargar el apoyo a trabajadores"],
    ];
    for (const [state, error, heading] of cases) {
      const view = renderPlain(<LanguageProvider lang="es"><MemberSupportView actor={staffActor} client={{ rpc: vi.fn().mockResolvedValue({ data: null, error }) }} /></LanguageProvider>);
      expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
      expectNoFormalForm(deskTextLines(view.container), state);
      view.unmount();
    }
  });
});

// UX-UG-MEMBER-SUPPORT-ERROR-STATES-DEAD-END-20261018: the page the
// onboarding guide sends members to must never dead-end. Every bounded state
// speaks plain words and names a next step beside Try again, in both locales.
describe("member-support error states name a next step", () => {
  const DEVELOPER_WORDS = /\b(?:migration|migración|hat|sombrero|second-factor|environment|entorno|interface|interfaz)\b/i;
  // Union Ground publishes no support mailbox yet, so the unavailable and
  // error states offer Try again alone (src/lib/publicContact.js).
  const cases = [
    {
      state: "mfa_required",
      result: { data: null, error: { code: "42501", message: "MFA required" } },
      en: { heading: "Two-step sign-in required", link: "Two-step settings", href: "/m/settings/security" },
      es: { heading: "Se requiere verificación en dos pasos", link: "Configuración de dos pasos", href: "/m/settings/security" },
    },
    {
      state: "unauthorized",
      result: { data: { state: "ready", organizationId: "other" }, error: null },
      en: { heading: "Worker support isn't open to this role", link: "Back to Worker", href: "/m" },
      es: { heading: "El apoyo a trabajadores no está abierto para este rol", link: "Volver a Trabajador/a", href: "/m" },
    },
    {
      state: "unavailable",
      result: { data: null, error: { code: "PGRST202" } },
      en: { heading: "Worker support isn't available right now", link: null, href: null },
      es: { heading: "El apoyo a trabajadores no está disponible ahora mismo", link: null, href: null },
    },
    {
      state: "error",
      result: { data: null, error: new Error("offline") },
      en: { heading: "Worker support could not be loaded", link: null, href: null },
      es: { heading: "No se pudo cargar el apoyo a trabajadores", link: null, href: null },
    },
  ];
  const retryLabel = { en: "Try again", es: "Intentar de nuevo" };

  for (const { state, result, ...locales } of cases) {
    for (const lang of ["en", "es"]) {
      it(`${state} (${lang}) uses plain words and offers ${locales[lang].link ?? "Try again alone"}`, async () => {
        const client = { rpc: vi.fn().mockResolvedValue(result) };
        renderPlain(<LanguageProvider lang={lang}><MemberSupportView actor={staffActor} client={client} /></LanguageProvider>);
        const heading = await screen.findByRole("heading", { name: locales[lang].heading });
        const card = heading.closest("section");
        expect(card).toHaveAttribute("data-state", state);
        expect(card.textContent).not.toMatch(DEVELOPER_WORDS);
        if (locales[lang].link === null) {
          expect(within(card).queryAllByRole("link")).toEqual([]);
        } else {
          const link = within(card).getByRole("link", { name: locales[lang].link });
          expect(link).toHaveAttribute("href", locales[lang].href);
          expect(link).toHaveClass("member-support-button");
        }
        expect(within(card).getByRole("button", { name: retryLabel[lang] })).toBeInTheDocument();
      });
    }
  }

  it("keeps Try again working beside the next step and never shows a next step on a ready desk", async () => {
    const client = { rpc: vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: "42501", message: "MFA required" } })
      .mockResolvedValue({ data: workspace(), error: null }) };
    renderPlain(<MemberSupportView actor={actor} client={client} />);
    const card = (await screen.findByRole("heading", { name: "Two-step sign-in required" })).closest("section");
    expect(within(card).getByRole("link", { name: "Two-step settings" })).toHaveAttribute("href", "/m/settings/security");
    fireEvent.click(within(card).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Emergency rights checklist" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Two-step settings" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Write to support" })).toBeNull();
  });

  // Review thread r4317745059: a two-step denial means the session must be
  // recovered (complete the enrolled factor, or sign in past a reset or
  // recovery lock), so the first action is the shell's sign-out, and the
  // settings link stays second for the reader who wants to check the factor.
  it("offers Sign in again first on a two-step denial and only when the shell can sign out", async () => {
    const mfa = { rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "42501", message: "MFA required" } }) };
    const onSignOut = vi.fn();
    const withShell = renderPlain(<MemberSupportView actor={staffActor} client={mfa} onSignOut={onSignOut} />);
    const card = (await screen.findByRole("heading", { name: "Two-step sign-in required" })).closest("section");
    const buttons = within(card).getAllByRole("button").map((button) => button.textContent);
    expect(buttons).toEqual(["Sign in again", "Try again"]);
    expect(within(card).getByRole("button", { name: "Sign in again" })).not.toHaveClass("member-support-button--secondary");
    fireEvent.click(within(card).getByRole("button", { name: "Sign in again" }));
    // Called bare: the shell's sign-out defaults its scope to "local".
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(onSignOut).toHaveBeenCalledWith();
    expect(card.textContent).not.toMatch(/set up/i);
    withShell.unmount();

    renderPlain(<MemberSupportView actor={staffActor} client={mfa} />);
    const alone = (await screen.findByRole("heading", { name: "Two-step sign-in required" })).closest("section");
    expect(within(alone).queryByRole("button", { name: "Sign in again" })).toBeNull();
    expect(within(alone).getByRole("link", { name: "Two-step settings" })).toHaveAttribute("href", "/m/settings/security");
  });

  it("never offers Sign in again without a client, even when the shell hands one over", async () => {
    renderPlain(<MemberSupportView actor={staffActor} client={null} onSignOut={vi.fn()} />);
    const card = (await screen.findByRole("heading", { name: "Worker support isn't available right now" })).closest("section");
    expect(within(card).queryByRole("button", { name: "Sign in again" })).toBeNull();
    expect(within(card).queryByRole("link", { name: "Write to support" })).toBeNull();
  });

  // Review thread r4317745041: under a worn staff hat, Back to Member must go
  // through the shell's navigation (which switches the hat), not only the route.
  it("takes a worn staff hat off through the shell's switchHat on Back to Member and keeps modified clicks for the browser", async () => {
    const unauthorized = () => ({ rpc: vi.fn().mockResolvedValue({ data: { state: "ready", organizationId: "other" }, error: null }) });
    const onNavigate = vi.fn();
    const onSwitchHat = vi.fn();
    const worn = renderPlain(<MemberSupportView actor={staffActor} client={unauthorized()} onNavigate={onNavigate} onSwitchHat={onSwitchHat} />);
    const link = await screen.findByRole("link", { name: "Back to Worker" });
    expect(link).toHaveAttribute("href", "/m");
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(onSwitchHat).not.toHaveBeenCalled();
    expect(fireEvent.click(link)).toBe(false);
    expect(onSwitchHat).toHaveBeenCalledWith("member");
    expect(onNavigate).not.toHaveBeenCalled();
    worn.unmount();

    // Already the Member hat: there is no identity to change, so the shell's
    // navigate takes the reader home.
    const member = renderPlain(<MemberSupportView actor={actor} client={unauthorized()} onNavigate={onNavigate} onSwitchHat={onSwitchHat} />);
    expect(fireEvent.click(await screen.findByRole("link", { name: "Back to Worker" }))).toBe(false);
    expect(onSwitchHat).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith("today", "/m");
    member.unmount();

    // A shell with navigation but no hat switcher still gets the hop.
    const navigateOnly = vi.fn();
    renderPlain(<MemberSupportView actor={staffActor} client={unauthorized()} onNavigate={navigateOnly} />);
    expect(fireEvent.click(await screen.findByRole("link", { name: "Back to Worker" }))).toBe(false);
    expect(navigateOnly).toHaveBeenCalledWith("today", "/m");
  });

  it("uses a mounted workspace router when the shell gives no navigation, and a plain anchor when neither exists", async () => {
    const unauthorized = () => ({ rpc: vi.fn().mockResolvedValue({ data: { state: "ready", organizationId: "other" }, error: null }) });
    const navigate = vi.fn();
    const routed = renderPlain(<LanguageProvider lang="en"><WorkspacePages view="memberSupport" location="/m/support" navigate={navigate} hat="steward">
      <MemberSupportView actor={staffActor} client={unauthorized()} />
    </WorkspacePages></LanguageProvider>);
    const link = await screen.findByRole("link", { name: "Back to Worker" });
    expect(fireEvent.click(link)).toBe(false);
    expect(navigate).toHaveBeenCalledWith("today", "/m", null, { replace: false });
    routed.unmount();

    renderPlain(<MemberSupportView actor={staffActor} client={unauthorized()} />);
    const plain = await screen.findByRole("link", { name: "Back to Worker" });
    expect(fireEvent.click(plain)).toBe(true);
  });

  const memberDesk = () => workspace({
    onboardingProgram: [
      { id: "step-1", title: "Welcome", description: "Meet the team", position: 1, active: true },
      { id: "step-2", title: "Rights", description: "Review rights", position: 2, active: true },
    ],
    onboardingPlan: { id: "plan-1", memberUserId: USER, status: "active", completedStepIds: ["step-1"], assignedByLabel: "Sam" },
  });

  it("falls back to the support mailbox when the desk reports an unmapped state", async () => {
    renderPlain(<MemberSupportView actor={actor} client={{ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "22023", message: "invalid input syntax" } }) }} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveAttribute("data-state", "error");
    expect(within(alert).queryByRole("link", { name: "Write to support" })).toBeNull();
    expect(alert.textContent).not.toMatch(/invalid input syntax/);
  });

  function heldClient(rpcName) {
    let answer;
    const client = { rpc: vi.fn((name) => {
      if (name === "get_member_support_workspace") return Promise.resolve({ data: memberDesk(), error: null });
      if (name === rpcName) return new Promise((resolve) => { answer = resolve; });
      return Promise.resolve({ data: { saved: true }, error: null });
    }) };
    return { client, answer: (value) => answer(value) };
  }

  const inLang = (lang, element) => <LanguageProvider lang={lang}>{element}</LanguageProvider>;

  const LANGS = {
    en: { tab: "Onboarding", complete: "Complete “Rights”", done: "Onboarding step completed.", failed: "That change could not be saved." },
    es: { tab: "Incorporación", complete: "Completar “Rights”", done: "Paso de incorporación completado.", failed: "No se pudo guardar ese cambio." },
  };

  const reads = (client) => client.rpc.mock.calls.filter(([name]) => name === "get_member_support_workspace").length;

  it("never names the support mailbox or a settings link on the empty organization state", async () => {
    renderPlain(<MemberSupportView actor={actor} client={{ rpc: vi.fn().mockResolvedValue({ data: { state: "empty" }, error: null }) }} />);
    const card = (await screen.findByRole("heading", { name: "Organization setup is still empty" })).closest("section");
    expect(within(card).queryByRole("link")).toBeNull();
    expect(within(card).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  async function completeStepAndSwitch(change, lang) {
    const held = heldClient("complete_member_onboarding_step");
    const view = renderPlain(inLang(lang, <MemberSupportView actor={actor} client={held.client} />));
    fireEvent.click(await screen.findByRole("button", { name: LANGS[lang].tab }));
    fireEvent.click(await screen.findByRole("button", { name: LANGS[lang].complete }));
    await waitFor(() => expect(held.client.rpc).toHaveBeenCalledWith("complete_member_onboarding_step", expect.anything()));
    const readsBefore = reads(held.client);
    view.rerender(inLang(lang, <MemberSupportView actor={{ ...actor, ...change }} client={held.client} />));
    await waitFor(() => expect(reads(held.client)).toBe(readsBefore + 1));
    return { ...held, view, readsBefore };
  }

  const noticeText = () => document.querySelector(".member-support-notice").textContent;

  const OTHER_ORG = "44444444-4444-4444-8444-444444444444";
  const transitions = [
    ["another account", { userId: "99999999-9999-4999-8999-999999999999" }],
    ["another organization", { selectedOrganizationId: OTHER_ORG }],
    ["another hat", { selectedHat: "steward", organizationRoles: ["steward"] }],
    ["a lost second factor", { mfaSatisfied: false }],
  ];

  const actorChanges = ["en", "es"].flatMap((lang) => transitions.map(([label, change]) => [label, lang, change]));

  it.each(actorChanges)("a step completion that answers after switching to %s says nothing on the next desk (%s)", async (_label, lang, change) => {
    const { answer, client, readsBefore } = await completeStepAndSwitch(change, lang);
    await act(async () => { answer({ data: { saved: true }, error: null }); });
    expect(noticeText()).toBe("");
    expect(document.body.textContent).not.toContain(LANGS[lang].done);
    // The old write's own reload is the old actor's and is not drawn (#13908).
    await waitFor(() => expect(reads(client)).toBe(readsBefore + 2));
    expect(noticeText()).toBe("");
  });

  it.each(actorChanges)("a step completion that fails after switching to %s says nothing on the next desk (%s)", async (_label, lang, change) => {
    const { answer } = await completeStepAndSwitch(change, lang);
    await act(async () => { answer({ data: null, error: { code: "XX000", message: "write failed" } }); });
    expect(noticeText()).toBe("");
    expect(document.body.textContent).not.toContain(LANGS[lang].failed);
  });

  it.each(actorChanges)("a save message already showing is not carried to %s (%s)", async (_label, lang, change) => {
    const client = clientFor(memberDesk());
    const { rerender } = renderPlain(inLang(lang, <MemberSupportView actor={actor} client={client} />));
    fireEvent.click(await screen.findByRole("button", { name: LANGS[lang].tab }));
    fireEvent.click(await screen.findByRole("button", { name: LANGS[lang].complete }));
    await waitFor(() => expect(noticeText()).toBe(LANGS[lang].done));
    rerender(inLang(lang, <MemberSupportView actor={{ ...actor, ...change }} client={client} />));
    expect(noticeText()).toBe("");
  });

  it("keeps the save message for the same person when only the actor object is rebuilt", async () => {
    const client = clientFor(memberDesk());
    const { rerender } = renderPlain(<MemberSupportView actor={actor} client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Onboarding" }));
    fireEvent.click(await screen.findByRole("button", { name: "Complete “Rights”" }));
    await waitFor(() => expect(noticeText()).toBe("Onboarding step completed."));
    rerender(<MemberSupportView actor={{ ...actor }} client={client} />);
    expect(noticeText()).toBe("Onboarding step completed.");
  });


  it("does not let a handoff search that fails after the actor changes speak on the next desk", async () => {
    let answer;
    const client = { rpc: vi.fn((name) => {
      if (name === "get_member_support_workspace") return Promise.resolve({ data: richWorkspace(), error: null });
      if (name === "list_member_handoffs_v2") return Promise.resolve({ data: { items: [], nextCursor: null }, error: null });
      if (name === "search_handoff_members") return new Promise((resolve) => { answer = resolve; });
      return Promise.resolve({ data: { saved: true }, error: null });
    }) };
    const { rerender } = renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
    fireEvent.change(await screen.findByLabelText("Search workers for handoff"), { target: { value: "Alex" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Search" })[0]);
    await waitFor(() => expect(answer).toBeTypeOf("function"));
    rerender(<MemberSupportView actor={{ ...staffActor, selectedOrganizationId: OTHER_ORG }} client={client} />);
    await act(async () => { answer({ data: null, error: { code: "XX000", message: "search failed" } }); });
    expect(document.body.textContent).not.toContain("Worker search could not be completed.");
  });

  it("does not let an older-history read that fails after the actor changes speak on the next desk", async () => {
    let answer;
    const firstPage = {
      items: [{
        id: "handoff-1", memberId: "member-2", memberName: "Alex Worker",
        fromStewardName: "Morgan Worker", toStewardName: "Taylor Committee worker",
        direction: "incoming", status: "pending", note: "Current follow-up",
        createdAt: "2026-08-29T12:00:00.000Z", canAcknowledge: true, canDecline: true, canCancel: true,
      }],
      nextCursor: { createdAt: "2026-08-29T12:00:00.000Z", id: "handoff-1" },
    };
    const client = { rpc: vi.fn((name, args = {}) => {
      if (name === "get_member_support_workspace") return Promise.resolve({ data: richWorkspace(), error: null });
      if (name === "list_member_handoffs_v2" && args.p_before_id) return new Promise((resolve) => { answer = resolve; });
      if (name === "list_member_handoffs_v2") return Promise.resolve({ data: firstPage, error: null });
      return Promise.resolve({ data: { saved: true }, error: null });
    }) };
    const { rerender } = renderPlain(<MemberSupportView actor={staffActor} client={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Handoffs" }));
    fireEvent.click(await screen.findByRole("button", { name: "Load older handoffs" }));
    await waitFor(() => expect(answer).toBeTypeOf("function"));
    rerender(<MemberSupportView actor={{ ...staffActor, selectedOrganizationId: OTHER_ORG }} client={client} />);
    await act(async () => { answer({ data: null, error: { code: "XX000", message: "history failed" } }); });
    expect(document.body.textContent).not.toContain("Older handoffs could not be loaded.");
    expect(noticeText()).toBe("");
  });
});

// UI behavior is independent of the encrypted HTTP transport, covered separately.
vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

