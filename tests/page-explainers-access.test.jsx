// REQ-UG-EVERY-PAGE-EXPLAINS-ITS-TOOLS-20261130, #11133:
// the About this page panel lists a
// tool only while the page's own view offers it. A hat alone does not open
// the campaign writer, organization admin controls or the security tools of
// a PIN sign-in; a refused capability is named under the purpose; the
// learning editor that ?learning=manage selects is explained as itself; and
// the panel leaves the page's heading focus and keyboard use alone.
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogue } from "../src/lib/i18n.js";
import { spanishCatalogue } from "../src/lib/i18n/es.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { PAGE_EXPLAINERS } from "../src/features/pageExplainers/registry.js";
import { LEARNING_EDITOR_PATH, pageExplainerFor, toolsFor, withheldNeeds } from "../src/features/pageExplainers/lookup.js";
import { usePageExplainerAccess } from "../src/features/pageExplainers/access.js";
import { useEffect, useState } from "react";
import { PageExplainer } from "../src/features/pageExplainers/PageExplainer.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { SettingsView } from "../src/views/SettingsView.jsx";
import { CampaignsView } from "../src/views/CampaignsView.jsx";
import { AdminView } from "../src/views/AdminView.jsx";
import { VoiceView } from "../src/views/VoiceView.jsx";
import { OrganizationCoordinationDesk } from "../src/features/coordination/ui/OrganizationCoordinationDesk.jsx";
import { COORDINATION_TABS } from "../src/features/coordination/contract.js";
import { buildCoordinationActor } from "../src/lib/mi1CoordinationWiring.js";
import calendarFeed from "../api/calendar.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));

const en = catalogue.en;
afterEach(() => { window.history.replaceState({}, "", "/m"); });

const panelOf = (key) => document.querySelector(`[data-page-explainer="${key}"]`);
function openTools(panel) {
  const toggle = within(panel).queryByRole("button", { name: /^Tools on this page/ });
  if (toggle && toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
  return within(panel).queryAllByRole("listitem").map((item) => item.querySelector(".page-explainer__tool-name").textContent);
}
const nameOf = (entryKey, id) => en[`pageExplainer.${entryKey}.${id}.name`];

function Publisher({ values }) {
  usePageExplainerAccess(values);
  return null;
}

describe("capabilities the page decides", () => {
  it("lists a tool that needs a capability only while the page grants it, and names a refusal", () => {
    const campaigns = pageExplainerFor("/m/campaigns", "steward");
    expect(toolsFor(campaigns, "steward", {}).map((tool) => tool.id)).not.toContain("newCampaign");
    expect(toolsFor(campaigns, "steward", { campaignAuthoring: true }).map((tool) => tool.id)).toContain("newCampaign");
    expect(withheldNeeds(campaigns, "steward", {})).toEqual([]);
    expect(withheldNeeds(campaigns, "steward", { campaignAuthoring: false })).toEqual(["campaignAuthoring"]);
    // Without access, only the hat decides (the coverage tests).
    expect(toolsFor(campaigns, "steward").map((tool) => tool.id)).toContain("newCampaign");
  });

  it("names every capability it reads in both languages, and some view publishes it", () => {
    const needs = new Set(PAGE_EXPLAINERS.flatMap((entry) => entry.tools.flatMap((tool) => (typeof tool === "string" ? [] : tool.needs ?? []))).map((need) => need.replace(/^!/, "")));
    expect([...needs].sort()).toEqual(["campaignAuthoring", "compassGovernance", "coordinationManage", "coordinationOutreach", "coordinationPublicProfile", "fullSignIn", "groupManagement", "handoffStart", "learningManage", "legalHoldSearch", "liveOrganization", "organizationAdmin", "organizationRoles", "recoveryCodeEnrollment", "sessionsAvailable"]);
    const publishers = ["src/views/MemberSupportView.jsx", "src/views/SettingsView.jsx", "src/views/CampaignsView.jsx", "src/views/AdminView.jsx", "src/views/OrganizationCoordinationView.jsx", "src/features/coordination/ui/OrganizationCoordinationDesk.jsx", "src/features/learningContent/LearningManager.jsx", "src/features/coordination/ui/CoordinationWorkflowPanels.jsx"]
      .map((file) => readFileSync(file, "utf8").match(/usePageExplainerAccess\(\{[\s\S]*?\}\);/g) ?? []).flat().join("\n");
    for (const need of needs) {
      expect(publishers, need).toMatch(new RegExp(`\\b${need}:`));
      expect(en[`pageExplainer.needs.${need}`], need).toBeTruthy();
      expect(spanishCatalogue.es[`pageExplainer.needs.${need}`], need).toBeTruthy();
    }
  });

  it("keeps a no from one view when another says yes, and forgets a view's answers when it leaves", () => {
    const draw = (children) => render(<LanguageProvider>{children}<PageExplainer pathname="/m/campaigns" hat="steward" /></LanguageProvider>);
    const view = draw(<><Publisher values={{ campaignAuthoring: true }} /><Publisher values={{ campaignAuthoring: false }} /></>);
    expect(openTools(panelOf("campaigns"))).not.toContain(nameOf("campaigns", "newCampaign"));
    view.rerender(<LanguageProvider><Publisher values={{ campaignAuthoring: true }} /><PageExplainer pathname="/m/campaigns" hat="steward" /></LanguageProvider>);
    expect(openTools(panelOf("campaigns"))).toContain(nameOf("campaigns", "newCampaign"));
    view.rerender(<LanguageProvider><PageExplainer pathname="/m/campaigns" hat="steward" /></LanguageProvider>);
    expect(openTools(panelOf("campaigns"))).not.toContain(nameOf("campaigns", "newCampaign"));
    view.unmount();
  });
});

describe("Security, Calendar and Sessions after a PIN sign-in (real Settings mount)", () => {
  function renderSettings(sessionRestricted, organizationConfiguration = {}) {
    const rpc = vi.fn(async (name) => (name === "get_my_member_pin_status"
      ? { data: { available: true, reason: null, hasPin: true, sessionRestricted, otherPinSessions: 0 }, error: null }
      : { data: { activationStatus: "unset", consented: false }, error: null }));
    const authClient = { rpc, auth: { updateUser: vi.fn(), mfa: { listFactors: vi.fn().mockResolvedValue({ data: { all: [], totp: [] }, error: null }) } } };
    const data = { member: { initials: "MV" }, roles: [], organizationConfiguration: { switches: {}, ...organizationConfiguration } };
    return render(<LanguageProvider lang="en"><SettingsView data={data} lang="en" onLanguage={vi.fn()} authClient={authClient}
      sessionRestricted={sessionRestricted}
      onLoadSessions={vi.fn().mockResolvedValue([])} loadCalendarFeedStatus={vi.fn().mockResolvedValue(false)} onCalendarRotate={vi.fn()} onCalendarRevoke={vi.fn()} /></LanguageProvider>);
  }

  // This edition has no passkeys and no PIN sign-in, so the panel names neither.
  it("lists every tool of this edition's Security page to a signed-in person", async () => {
    const view = renderSettings(false);
    await waitFor(() => expect(openTools(panelOf("settingsSecurity"))).toEqual(["changePassword", "twoStepSignIn", "recoveryCodes"].map((id) => nameOf("settingsSecurity", id))));
    expect(panelOf("settingsSecurity")).not.toHaveTextContent(/passkey|PIN/i);
    expect(screen.queryByRole("button", { name: en["passkey.add"] })).toBeNull();
    view.unmount();
  });

  it("offers the step-up on Calendar and Sessions under the shared mount too", async () => {
    const view = render(<LanguageProvider><Publisher values={{ fullSignIn: false, sessionsAvailable: true }} /><PageExplainer pathname="/m/settings/sessions" hat="member" /><PageExplainer pathname="/m/settings/calendar" hat="member" /></LanguageProvider>);
    await waitFor(() => expect(openTools(panelOf("settingsSessions"))).toEqual([nameOf("settingsSessions", "stepUp")]));
    expect(openTools(panelOf("settingsCalendar"))).toEqual([nameOf("settingsCalendar", "stepUp")]);
    view.unmount();
  });
});

// #11133: the shared SAMPLE account has
// no Sessions card (App passes no session callbacks), so its page promises
// nothing it cannot do.
describe("Sessions on the actual route (real Settings mount under the shared mount)", () => {
  function draw({ sharedAccount }) {
    window.history.replaceState({}, "", "/m/settings/sessions");
    const authClient = { rpc: vi.fn(async () => ({ data: null, error: null })), auth: { mfa: { listFactors: vi.fn().mockResolvedValue({ data: { all: [], totp: [] }, error: null }) } } };
    const data = { member: { initials: "MV" }, roles: [], organizationConfiguration: { switches: {} } };
    return render(<LanguageProvider lang="en"><WorkspacePages view="settings" location="/m/settings/sessions" navigate={() => {}} hat="member">
      <SettingsView data={data} lang="en" onLanguage={vi.fn()} authClient={authClient} sharedAccount={sharedAccount} memberPinSurface={false}
        onLoadSessions={sharedAccount ? null : vi.fn().mockResolvedValue([])} onRevokeSession={sharedAccount ? null : vi.fn()} onSignOutEverywhere={sharedAccount ? null : vi.fn()} />
    </WorkspacePages></LanguageProvider>);
  }

  it("lists no session tools on the shared account, which has no Sessions card, and says why", async () => {
    const view = draw({ sharedAccount: true });
    await waitFor(() => expect(within(panelOf("settingsSessions")).queryByText(en["pageExplainer.needs.sessionsAvailable"])).toBeTruthy());
    expect(within(panelOf("settingsSessions")).queryByRole("button")).toBeNull();
    expect(screen.queryByText(en["settings.sessionsEyebrow"])).toBeNull();
    // The purpose, always shown, does not promise this visitor the tools.
    expect(en["pageExplainer.settingsSessions.purpose"]).toMatch(/A shared demo account has no sessions to manage here/);
    view.unmount();
  });

  it("lists them where the card is on the page", async () => {
    const view = draw({ sharedAccount: false });
    await waitFor(() => expect(openTools(panelOf("settingsSessions"))).toEqual(["signedInSessions", "signOutDevice", "signOutEverywhere"].map((id) => nameOf("settingsSessions", id))));
    expect(screen.getAllByText(en["settings.sessionsEyebrow"]).length).toBeGreaterThan(0);
    view.unmount();
  });
});

// #11133: a steward without this
// organization's coordination staff role wears an authorized hat, but the
// desk hides Coalitions, Operations and Mobilize (drawing Missions at their
// addresses) and the public profile editor.
describe("Coordination for a steward without the staff role (real desk under the shared mount)", () => {
  const snapshot = { state: "ready", organizationId: "org-1", records: [], leaderboards: [], messages: [], resources: [], exportRuns: [], outreach: [] };
  const base = { userId: "user-1", organizationId: "org-1", membershipStatus: "active", mfaSatisfied: true, sessionScope: "resolved" };
  const chapterSteward = buildCoordinationActor({ ...base, selectedHat: "steward", organizationRoles: [] });
  const coordinator = buildCoordinationActor({ ...base, selectedHat: "coordinator", organizationRoles: ["coordinator"] });
  function Router({ children }) {
    const [location, setLocation] = useState(() => window.location.href);
    useEffect(() => {
      const changed = () => setLocation(window.location.href);
      window.addEventListener("popstate", changed);
      return () => window.removeEventListener("popstate", changed);
    }, []);
    const navigate = (_view, path, _focus, options = {}) => { window.history[options.replace ? "replaceState" : "pushState"]({}, "", path); setLocation(window.location.href); };
    return <LanguageProvider lang="en"><WorkspacePages view="coordination" location={location} navigate={navigate} hat="steward">{children}</WorkspacePages></LanguageProvider>;
  }
  const draw = (path, actor, staff) => {
    window.history.replaceState({}, "", path);
    return render(<Router><OrganizationCoordinationDesk actor={actor} model={{ ...snapshot, staff }} status="ready" /></Router>);
  };

  it("falls back from each staff tab to the Missions page the desk draws", () => {
    const staffTabs = COORDINATION_TABS.filter((tab) => tab.staffOnly).map((tab) => tab.id);
    expect(staffTabs).toEqual(["coalitions", "operations", "mobilize"]);
    for (const tab of staffTabs) {
      expect(pageExplainerFor(`/m/coordination/${tab}`, "steward").fallback).toEqual({ unless: "coordinationManage", to: "/m/coordination/missions" });
      const view = draw(`/m/coordination/${tab}`, chapterSteward, false);
      expect(screen.getByRole("tab", { selected: true })).toHaveAttribute("id", "coord-tab-missions");
      expect(panelOf("coordinationMissions"), tab).toBeTruthy();
      expect(document.querySelector(`[data-page-explainer="coordination${tab[0].toUpperCase()}${tab.slice(1)}"]`)).toBeNull();
      expect(openTools(panelOf("coordinationMissions"))).not.toContain(nameOf("coordinationMissions", "createWork"));
      view.unmount();
    }
  });

  it("keeps a staff tab's own explainer for coordination staff", () => {
    const view = draw("/m/coordination/operations", coordinator, true);
    expect(screen.getByRole("tab", { selected: true })).toHaveAttribute("id", "coord-tab-operations");
    expect(openTools(panelOf("coordinationOperations"))).toContain(nameOf("coordinationOperations", "exportRuns"));
    view.unmount();
  });

  it("does not offer the public profile editor the Chapter tab hides", () => {
    let view = draw("/m/coordination/chapter", chapterSteward, false);
    expect(openTools(panelOf("coordinationChapter"))).not.toContain(nameOf("coordinationChapter", "publicProfile"));
    expect(within(panelOf("coordinationChapter")).getByText(en["pageExplainer.needs.coordinationPublicProfile"])).toBeTruthy();
    expect(screen.queryByText(en["coordination.panel.chapterProfileTitle"])).toBeNull();
    view.unmount();
    view = draw("/m/coordination/chapter", coordinator, true);
    expect(openTools(panelOf("coordinationChapter"))).toContain(nameOf("coordinationChapter", "publicProfile"));
    // Staff with no chapter selected see a reason in the card, not the form;
    // the tool text says so (#11133).
    expect(screen.getByText(en["coordination.panel.chapterProfileNoChapter"])).toBeTruthy();
    expect(en["pageExplainer.coordinationChapter.publicProfile.what"]).toMatch(/With a campaign selected/);
    expect(en["pageExplainer.coordinationChapter.publicProfile.what"]).toMatch(/the card says so in place of the form/);
    view.unmount();
  });

  it("names only the tabs the desk shows on the overview", () => {
    const view = draw("/m/coordination", chapterSteward, false);
    expect(screen.queryByRole("tab", { name: "Coalitions" })).toBeNull();
    expect(openTools(panelOf("coordination"))).not.toContain(nameOf("coordination", "staffAreas"));
    expect(en["pageExplainer.coordination.coordinationAreas.what"]).not.toMatch(/Coalitions|Operations|Mobilize/);
    view.unmount();
  });
});

describe("a steward limited to one unit (real Campaigns mount)", () => {
  function draw(registry) {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [], chapterId: "wor", ...registry }),
      saveDraft: vi.fn(), saveRemovalDraft: vi.fn(),
      removalDetails: vi.fn().mockResolvedValue({ enabled: true, byId: new Map() }),
      removalTargets: vi.fn().mockResolvedValue([]),
    };
    return render(<LanguageProvider lang="en"><PageExplainer pathname="/m/campaigns" hat="steward" /><CampaignsView api={api} /></LanguageProvider>);
  }

  it("is not told about New campaign, and is told what starting one needs", async () => {
    const view = draw({ canManageUnion: false, canManageChapter: false });
    await screen.findByTestId("campaigns-leadership-only");
    expect(openTools(panelOf("campaigns"))).not.toContain(nameOf("campaigns", "newCampaign"));
    expect(within(panelOf("campaigns")).getByText(en["pageExplainer.needs.campaignAuthoring"])).toBeTruthy();
    view.unmount();
  });

  it("is told about New campaign when the registry lets them author", async () => {
    const view = draw({ canManageUnion: false, canManageChapter: true });
    await screen.findByRole("button", { name: "New campaign" });
    await waitFor(() => expect(openTools(panelOf("campaigns"))).toContain(nameOf("campaigns", "newCampaign")));
    view.unmount();
  });
});

describe("an admin of one chapter (real Admin mount)", () => {
  const ORGANIZATION_ID = "a1b2c3d4-0000-4000-8000-000000000001";
  function draw(scope, { compassReadable = true, sampleLive = false } = {}) {
    const desk = JSON.parse(JSON.stringify(fallbackData.adminDesk));
    if (!compassReadable) desk.compassAiGovernance = null;
    if (scope === "chapter") {
      desk.organization = { ...desk.organization, scope: "chapter", chapterId: desk.organization.chapters[0].id, canCreateChapter: false };
      desk.configuration = null;
      desk.mfaPolicy = null;
    }
    const organizationRoles = scope === "organization" ? ["admin"] : [];
    const api = { loadDesk: vi.fn().mockResolvedValue(desk), listLeadershipClaims: vi.fn(() => new Promise(() => {})) };
    return render(<LanguageProvider lang="en">
      <PageExplainer pathname="/m/admin/organization" hat="admin" />
      <PageExplainer pathname="/m/admin/mfa" hat="admin" />
      <PageExplainer pathname="/m/admin/job-health" hat="admin" />
      <PageExplainer pathname="/m/admin/organization-audit" hat="admin" />
      <PageExplainer pathname="/m/admin/compass-governance" hat="admin" />
      <PageExplainer pathname="/m/admin/people-waiting" hat="admin" />
      <AdminView api={api} onNotice={vi.fn()} sampleLive={sampleLive}
        data={{ member: { id: "staff-ar", initials: "AR", chapterName: "Harborview Care United", organizationId: ORGANIZATION_ID, organizationRoles, chapterRoles: ["admin"] } }}
        memberOperationsActor={{ userId: "staff-ar", selectedOrganizationId: ORGANIZATION_ID, selectedHat: "admin", membershipStatus: "active", organizationRoles, mfaSatisfied: true }}
        memberOperationsClient={{ rpc: vi.fn(() => new Promise(() => {})) }} />
    </LanguageProvider>);
  }

  it("is not promised the organization two-step policy or job health, and is told why", async () => {
    const view = draw("chapter");
    await waitFor(() => expect(within(panelOf("adminMfa")).queryByText(en["pageExplainer.needs.organizationAdmin"])).toBeTruthy());
    expect(openTools(panelOf("adminMfa"))).toEqual(["staffStatus", "resetTwoStep"].map((id) => nameOf("adminMfa", id)));
    expect(within(panelOf("adminJobHealth")).queryByRole("button")).toBeNull();
    expect(openTools(panelOf("adminOrganization"))).not.toContain(nameOf("adminOrganization", "groups"));
    // Legal holds stay on that page for a chapter admin, outside the ledger gate.
    expect(openTools(panelOf("adminOrganizationAudit"))).toEqual([nameOf("adminOrganizationAudit", "preservationOrders")]);
    expect(document.querySelector("#admin-legal-holds")).toBeTruthy();
    // The purposes promise organization-only work only to an organization-wide Admin.
    for (const key of ["adminAccess", "adminMfa", "adminOrganizationAudit", "adminJobHealth"]) expect(en[`pageExplainer.${key}.purpose`], key).toMatch(/organization-wide Admin/);
    view.unmount();
  });

  it("keeps every tool for an organization-wide admin", async () => {
    const view = draw("organization");
    await waitFor(() => expect(openTools(panelOf("adminMfa"))).toHaveLength(4));
    expect(openTools(panelOf("adminJobHealth"))).toHaveLength(3);
    expect(openTools(panelOf("adminOrganization"))).toContain(nameOf("adminOrganization", "groups"));
    expect(openTools(panelOf("adminCompassGovernance"))).toHaveLength(4);
    expect(openTools(panelOf("adminPeopleWaiting"))).toHaveLength(6);
    view.unmount();
  });

  // #12775 (same pattern as U01-70): on the demo, the intake page
  // shows only why it is closed, so its panel promises no tools there.
  it("promises the intake tools nowhere the demo replaces that page", async () => {
    const view = draw("organization", { sampleLive: true });
    for (const key of ["adminPeopleWaiting"]) {
      await waitFor(() => expect(within(panelOf(key)).queryByText(en["pageExplainer.needs.liveOrganization"]), key).toBeTruthy());
      expect(within(panelOf(key)).queryByRole("button"), key).toBeNull();
    }
    view.unmount();
  });

  // #12775 (U01-70): the About panel promised Compass controls ("Tools on this
  // page · 4") on a page that, for anyone but a platform operator, shows only
  // why they are closed.
  it("promises the Compass controls only to a reader whose governance read succeeded", async () => {
    const view = draw("organization", { compassReadable: false });
    await waitFor(() => expect(within(panelOf("adminCompassGovernance")).queryByText(en["pageExplainer.needs.compassGovernance"])).toBeTruthy());
    expect(within(panelOf("adminCompassGovernance")).queryByRole("button")).toBeNull();
    expect(en["pageExplainer.adminCompassGovernance.purpose"]).not.toMatch(/^Control|turn it on|set hourly/u);
    view.unmount();
  });
});

describe("the quotes and lessons editor", () => {
  it.each(["/m/settings", "/m/rights"])("is what %s?learning=manage explains, drawn by its view", (path) => {
    expect(pageExplainerFor(path, "member", { search: "?learning=manage" })).toBeNull();
    expect(pageExplainerFor(path, "admin", { search: "?learning=manage", allowDeferred: true }).key).toBe("learningManage");
    expect(pageExplainerFor(path, "member", { search: "?learning=library" }).key).not.toBe("learningManage");
  });

  it("is not selected by a Settings tab's query", () => {
    expect(pageExplainerFor("/m/settings/profile", "member", { search: "?learning=manage" }).key).toBe("settingsProfile");
  });

  it("is mounted by both views on the editor branch", () => {
    expect(readFileSync("src/views/SettingsView.jsx", "utf8")).toContain("<PageWithHelp help={<PageExplainer pathname={LEARNING_EDITOR_PATH} hat={editorHat} allowDeferred />}><LearningLearnArea");
    const rights = readFileSync("src/views/RightsView.jsx", "utf8");
    expect(rights).toContain("<PageExplainer pathname={LEARNING_EDITOR_PATH} hat={workspace?.hat || \"member\"} allowDeferred />");
    expect(rights.match(/<PageWithHelp help=\{editorExplainer\}><LearningLearnArea/g)).toHaveLength(2);
    expect(LEARNING_EDITOR_PATH).toBe("/m/learning:manage");
  });

  it("lists its tools once the policy read lets this person manage", () => {
    const view = render(<LanguageProvider><PageExplainer pathname={LEARNING_EDITOR_PATH} hat="member" allowDeferred /></LanguageProvider>);
    expect(within(panelOf("learningManage")).queryByRole("button")).toBeNull();
    view.rerender(<LanguageProvider><Publisher values={{ learningManage: true }} /><PageExplainer pathname={LEARNING_EDITOR_PATH} hat="member" allowDeferred /></LanguageProvider>);
    expect(openTools(panelOf("learningManage"))).toHaveLength(4);
    view.unmount();
  });
});

describe("copy matches the page", () => {
  it("says announcements take no replies", () => {
    expect(en["pageExplainer.messages.messageDetail.what"]).toMatch(/Announcements are for reading only/);
    expect(en["pageExplainer.messages.purpose"]).toContain("and read your campaign's announcements");
  });

  // #11133: with Compass off, Send only
  // opens the Messages inbox (App drops the text), and navigating replaces Be
  // heard, the draft's one consumer, so the draft is gone on the way back.
  it("says what Be heard really does with your words, with Compass on and off", () => {
    const what = en["pageExplainer.voice.whatsOnYourMind.what"];
    const box = () => screen.getByRole("textbox", { name: en["bevoice.composerTitle"] });
    const typeAndSend = () => {
      fireEvent.change(box(), { target: { value: "Parking at the north lot" } });
      fireEvent.click(screen.getByRole("button", { name: en["bevoice.send"] }));
    };
    // App's handoff, as wired: it ignores the text and opens /m/messages.
    expect(readFileSync("src/App.jsx", "utf8")).toMatch(/voice: <VoiceView [^\n]*onMessageSteward=\{\(\) => navigate\("messages", "\/m\/messages"\)\}/);
    function Shell() {
      const [page, setPage] = useState("voice");
      return page === "voice"
        ? <VoiceView threads={[]} onOpenQa={vi.fn()} onMessageSteward={() => setPage("messages")} />
        : <button type="button" onClick={() => setPage("voice")}>Back to Be heard</button>;
    }
    let view = render(<LanguageProvider lang="en"><Shell /></LanguageProvider>);
    typeAndSend();
    expect(screen.queryByRole("textbox", { name: en["bevoice.composerTitle"] })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to Be heard" }));
    expect(box()).toHaveValue("");
    view.unmount();
    expect(what).toMatch(/sending it only opens your Messages inbox, and what you wrote here is not kept/);
    expect(what).toMatch(/write it in a Messages conversation with your committee member instead/);
    expect(what).not.toMatch(/stay in the box/);
    expect(spanishCatalogue.es["pageExplainer.voice.whatsOnYourMind.what"]).toMatch(/no se guarda/);
    expect(spanishCatalogue.es["pageExplainer.voice.whatsOnYourMind.what"]).not.toMatch(/se quedan en el cuadro/);
    const onSuggest = vi.fn().mockResolvedValue(undefined);
    view = render(<LanguageProvider lang="en"><VoiceView threads={[]} onOpenQa={vi.fn()} onMessageSteward={vi.fn()} onSuggest={onSuggest} /></LanguageProvider>);
    typeAndSend();
    expect(onSuggest).toHaveBeenCalledWith("Parking at the north lot", expect.anything());
    expect(what).toMatch(/opens in the Guide as a draft that you send yourself/);
    view.unmount();
  });

  // #11133: the feed a bare link serves
  // carries private dates beside RSVP'd events, with no sign-in.
  it("warns that the calendar link carries private dates to anyone holding it", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
    vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key");
    const body = JSON.stringify({ valid: true, events: [{ id: "e1", title: "Chapter meeting", startsAt: "2099-12-01T23:00:00Z", location: "Hall" }], personalDates: [{ id: "r1", title: "Doctor visit", note: "Bring forms", startsAt: "2099-12-07T14:00:00Z" }] });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) });
    const response = { statusCode: 0, headers: {}, body: "", status(code) { this.statusCode = code; return this; }, setHeader(name, value) { this.headers[name] = value; }, end(text) { this.body = text; } };
    // Only the token: no session, no cookie.
    await calendarFeed({ method: "GET", query: { token: "a".repeat(48) }, headers: {} }, response);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("SUMMARY:Chapter meeting");
    expect(response.body).toContain("SUMMARY:Doctor visit");
    fetchMock.mockRestore();
    vi.unstubAllEnvs();
    for (const key of ["settingsCalendar.purpose", "settingsCalendar.getCalendarLink.what", "settingsCalendar.privateDates.what", "events.eventsCalendar.what"]) {
      expect(en[`pageExplainer.${key}`], key).toMatch(/private dates|your own dates/);
      expect(en[`pageExplainer.${key}`], key).toMatch(/[Aa]nyone (who has|holding)/);
      expect(spanishCatalogue.es[`pageExplainer.${key}`], key).toMatch(/fechas privadas|tus propias fechas/);
      expect(spanishCatalogue.es[`pageExplainer.${key}`], key).toMatch(/[Cc]ualquier persona/);
    }
    expect(en["pageExplainer.settingsCalendar.privateDates.what"]).not.toMatch(/only you see them/);
  });

  // The snapshot download is every event the page holds,
  // past ones too, not only the upcoming ones.
  it("describes the snapshot download as the events listed, past ones included", () => {
    expect(readFileSync("src/views/EventsView.jsx", "utf8")).toContain("onClick={() => downloadChapterIcs(events)}");
    expect(en["pageExplainer.events.eventsCalendar.what"]).toMatch(/campaign meetings listed here, past ones included/);
    expect(en["pageExplainer.events.eventsCalendar.what"]).not.toMatch(/upcoming/);
  });

  it("says a steward's email and phone show only when shared", () => {
    expect(en["pageExplainer.home.findSteward.what"]).toMatch(/when your committee member has shared them/);
  });

});

// A mounted route change with the panel present.
describe("keyboard and focus with the panel on the page", () => {
  it("opens from the keyboard, and a page change still focuses the new page's h1", () => {
    window.history.replaceState({}, "", "/m/settings/language");
    const page = (location, title) => <LanguageProvider><WorkspacePages view="settings" location={location} navigate={() => {}} hat="member"><h1>{title}</h1></WorkspacePages></LanguageProvider>;
    const view = render(page("/m/settings/language", "Language"));
    const toggle = within(panelOf("settingsLanguage")).getByRole("button", { name: /^Tools on this page/ });
    act(() => toggle.focus());
    expect(toggle).toHaveFocus();
    // A native button: Enter and Space activate it as a click.
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle).toHaveFocus();
    window.history.replaceState({}, "", "/m/settings/notifications");
    view.rerender(page("/m/settings/notifications", "Notifications"));
    expect(screen.getByRole("heading", { level: 1, name: "Notifications" })).toHaveFocus();
    expect(panelOf("settingsNotifications")).toBeTruthy();
    // The new page's panel starts closed.
    expect(within(panelOf("settingsNotifications")).getByRole("button", { name: /^Tools on this page/ }).getAttribute("aria-expanded")).toBe("false");
    view.unmount();
  });
});
