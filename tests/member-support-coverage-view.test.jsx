import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { normalizeMemberSupportWorkspace } from "../src/features/memberSupport/authorization.js";
vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const actor = { userId: "viewer", selectedOrganizationId: "org", membershipStatus: "active", selectedHat: "admin", organizationRoles: ["admin"], mfaSatisfied: true };
const snapshot = {
  state: "ready", organizationId: "org", staff: true,
  supportAccess: { mode: "totals", hasCoveringSteward: null },
  supportSummary: { floor: 25, accommodations: null, hrContacts: 52, emergencyAlerts: null },
  accommodationSummary: { total: null, open: null, approved: null, denied: null, withdrawn: null },
};
describe("support privacy on the website", () => {
  it("preserves Hidden separately from zero, even when legacy counts say zero", () => {
    const model = normalizeMemberSupportWorkspace(snapshot, actor);
    expect(model.supportAccess.mode).toBe("totals");
    expect(model.supportSummary).toEqual(snapshot.supportSummary);
    expect(model.accommodationSummary.open).toBeNull();
  });
  it("discards stale detail rows in a higher staff hat while retaining its server totals", () => {
    const model = normalizeMemberSupportWorkspace({ ...snapshot,
      accommodations: [{ id: "request", memberUserId: "viewer", description: "Private" }],
      hrContacts: [{ id: "contact", memberUserId: "viewer", note: "Private" }],
      emergencyChecklists: [{ id: "alert", scenario: "unsafe_work", notes: "Private" }],
      mentorshipPairs: [{ id: "pair", mentorUserId: "viewer", notes: [{ id: "note", body: "Private" }] }],
    }, actor);
    for (const key of ["accommodations", "hrContacts", "emergencyChecklists", "mentorshipPairs"]) expect(model[key]).toEqual([]);
    expect(JSON.stringify(model)).not.toContain("Private");
  });
  it.each(["en", "es"])("shows protected totals without a member list or outcome controls (%s)", async lang => {
    const client = { rpc: vi.fn(async name => ({ data: name === "get_member_support_workspace" ? snapshot : [], error: null })) };
    render(<LanguageProvider lang={lang}><WorkspaceThemeContext.Provider value={null}><MemberSupportView actor={actor} client={client} /></WorkspaceThemeContext.Provider></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: lang === "en" ? "Accommodations" : "Adaptaciones" }));
    expect(await screen.findByText(lang === "en" ? "Hidden" : "Oculto")).toBeInTheDocument();
    expect(screen.getByText(lang === "en" ? /Only the worker and the committee members who cover them/ : /Solo el trabajador y quienes lo cubren como miembros del comité/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: lang === "en" ? "Send request" : "Enviar solicitud" })).toBeNull();
    expect(screen.queryByText(lang === "en" ? "No requests yet" : "Aún no hay solicitudes")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "HR contact" : "Contacto de RR. HH." }));
    expect(await screen.findByText("52")).toBeInTheDocument();
  });
  it.each(["en", "es"])("explains a member's uncovered records without naming readers (%s)", async lang => {
    const data = { ...snapshot, staff: false, supportAccess: { mode: "member", hasCoveringSteward: false } };
    const client = { rpc: vi.fn(async () => ({ data, error: null })) };
    render(<LanguageProvider lang={lang}><WorkspaceThemeContext.Provider value={null}><MemberSupportView actor={{ ...actor, selectedHat: "member" }} client={client} /></WorkspaceThemeContext.Provider></LanguageProvider>);
    expect(await screen.findByText(lang === "en" ? /No committee member currently covers you/ : /Actualmente no tienes miembro del comité que te cubra/)).toBeInTheDocument();
  });
  it("gives a chapter-only steward the covered pair's notes and goals, not organization pairing controls (#14011)", async () => {
    const pair = { id: "pair", mentorUserId: "mentor", menteeUserId: "mentee", mentorLabel: "Mentor", menteeLabel: "Mentee", status: "active", goals: [], notes: [{ id: "n", authorLabel: "Mentor", body: "Covered note" }] };
    const data = { ...snapshot, supportAccess: { mode: "steward" }, mentorshipPairs: [pair], mentorshipDirectory: [{ userId: "mentee", label: "Mentee" }] };
    const client = { rpc: vi.fn(async () => ({ data, error: null })) };
    render(<LanguageProvider lang="en"><WorkspaceThemeContext.Provider value={null}><MemberSupportView actor={{ ...actor, selectedHat: "steward", organizationRoles: [], chapterRoles: ["steward"] }} client={client} /></WorkspaceThemeContext.Provider></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Mentorship" }));
    expect(await screen.findByText("Covered note")).toBeInTheDocument();
    expect(screen.queryByText("Create a pairing")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close pairing" })).toBeNull();
  });
  it("offers the HR contact form only the members this steward covers (#14011)", async () => {
    const data = { ...snapshot, supportAccess: { mode: "steward" }, hrTargets: ["covered"],
      mentorshipDirectory: [{ userId: "viewer", label: "Me" }, { userId: "covered", label: "Covered Member" }, { userId: "elsewhere", label: "Other Unit Member" }] };
    const client = { rpc: vi.fn(async () => ({ data, error: null })) };
    render(<LanguageProvider lang="en"><WorkspaceThemeContext.Provider value={null}><MemberSupportView actor={{ ...actor, selectedHat: "steward", organizationRoles: ["steward"] }} client={client} /></WorkspaceThemeContext.Provider></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "HR contact" }));
    const picker = await screen.findByRole("combobox", { name: "Worker" });
    const options = within(picker).getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["Choose a worker", "Me", "Covered Member"]);
  });
  it.each([
    ["en", "emergency alerts still open", "accommodation requests, any status"],
    ["es", "alertas de emergencia aún abiertas", "solicitudes de adaptación, en cualquier estado"],
  ])("labels the protected totals for what they count (%s, #14011)", async (lang, alerts, requests) => {
    const data = { ...snapshot, supportSummary: { floor: 25, accommodations: 31, hrContacts: 52, emergencyAlerts: 26 } };
    const client = { rpc: vi.fn(async (name) => ({ data: name === "get_member_support_workspace" ? data : { items: [] }, error: null })) };
    render(<LanguageProvider lang={lang}><WorkspaceThemeContext.Provider value={null}><MemberSupportView actor={actor} client={client} alt /></WorkspaceThemeContext.Provider></LanguageProvider>);
    expect(await screen.findByText(alerts)).toBeInTheDocument();
    expect(screen.getByText(requests)).toBeInTheDocument();
  });
  it("still lets an organization Admin create a pairing in totals mode, without pair details (#14011)", async () => {
    const data = { ...snapshot, mentorshipDirectory: [{ userId: "a", label: "Ann Mentor" }, { userId: "b", label: "Ben Mentee" }],
      mentorshipPairs: [{ id: "pair", mentorUserId: "a", menteeUserId: "b", mentorLabel: "Ann Mentor", menteeLabel: "Ben Mentee", status: "active", goals: [], notes: [{ id: "n", authorLabel: "Ann", body: "Private pair note" }] }] };
    const client = { rpc: vi.fn(async () => ({ data, error: null })) };
    render(<LanguageProvider lang="en"><WorkspaceThemeContext.Provider value={null}><MemberSupportView actor={actor} client={client} /></WorkspaceThemeContext.Provider></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Mentorship" }));
    expect(await screen.findByText("Create a pairing")).toBeInTheDocument();
    expect(screen.queryByText("Private pair note")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close pairing" })).toBeNull();
  });
  it("keeps a steward's own request read-only when they do not cover its owner", async () => {
    const data = { ...snapshot, supportAccess: { mode: "steward" }, accommodations: [{ id: "self", memberUserId: "viewer", memberLabel: "Self", status: "submitted", requestType: "schedule", description: "Own request", canReview: false }] };
    const client = { rpc: vi.fn(async () => ({ data, error: null })) };
    render(<LanguageProvider lang="en"><WorkspaceThemeContext.Provider value={null}><MemberSupportView actor={{ ...actor, selectedHat: "steward", organizationRoles: ["steward"] }} client={client} /></WorkspaceThemeContext.Provider></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Accommodations" }));
    expect(await screen.findByText("Own request")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Update status for Self" })).toBeNull();
  });
});
