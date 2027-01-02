import { visibleOrganizationWorkspaceLinks } from "../src/lib/organizationWorkspaceAccess.js";
import { Component } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { DesktopRail } from "../src/components/DesktopRail.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { STAFF_ROLE_NAVIGATION, STAFF_ROLE_SECTION_IDS, staffRailGroups, currentStaffSection, focusStaffSection, visibleStaffNavigation } from "../src/lib/staffNavigation.js";
import { primeDemoHat } from "./helpers/demoHat.js";
import { PHONE_HOME_GREETING } from "./helpers/homeGreeting.js";

class HashCrashBoundary extends Component {
  static getDerivedStateFromError(error) {
    return { error };
  }

  state = { error: null };

  render() {
    if (this.state.error) {
      return (
        <main role="alert">
          <h1>This screen stopped working</h1>
          <p>{`${this.state.error.name}: ${this.state.error.message}`}</p>
        </main>
      );
    }
    return this.props.children;
  }
}

const roleSources = {
  steward: ["src/views/StewardView.jsx", "src/components/StewardAppointmentsPanel.jsx"],
  coordinator: ["src/views/CoordinatorView.jsx"],
  advisor: ["src/views/AdvisorView.jsx"],
  admin: ["src/views/AdminView.jsx", "src/components/AdminFormTemplateEditor.jsx", "src/components/EventAuthoringCard.jsx", "src/features/operations/AuditLogPanel.jsx", "src/features/operations/JobHealthPanel.jsx"],
  vp: ["src/views/VpView.jsx"],
};

describe("page navigation compatibility", () => {
  it("identifies nested pages and preserves valid legacy anchors", () => {
    for (const [path, section] of [["/m/automations/history", ""], ["/m/admin/evidence/notes", "admin-evidence-operations"], ["/m/admin/member-operations/imports", "admin-member-operations"], ["/m/steward/requests/", "steward-requests"]]) {
      window.history.replaceState({}, "", path);
      expect(currentStaffSection()).toBe(section);
    }
    window.history.replaceState({}, "", "/m/admin#admin-access");
    expect(currentStaffSection()).toBe("admin-access");
    window.history.replaceState({}, "", "/m/admin#%zz");
    expect(currentStaffSection()).toBe("");
    expect(staffRailGroups("unknown", [{ key: "desk" }])[0].labelKey).toBe("shell.groupWork");
    // A desk with no job groups falls back to desk rows, rows on this page and
    // workspace rows (the merged-coverage ratchet, #13415).
    expect(staffRailGroups("unknown", [{ key: "desk" }, { key: "messages" }, { key: "notes", sectionId: "unknown-notes" }])
      .map((group) => [group.key, group.items.map((item) => item.key)]))
      .toEqual([["desk", ["desk"]], ["pages", ["notes"]], ["workspace", ["messages"]]]);
  });

  it.each([false, true])("focuses legacy section targets and respects reduced motion (%s)", (reduced) => {
    render(<section id="legacy-focus" tabIndex={-1}>Legacy destination</section>);
    const target = document.getElementById("legacy-focus");
    target.scrollIntoView = vi.fn();
    const original = window.matchMedia;
    window.matchMedia = vi.fn(() => ({ matches: reduced }));
    try {
      window.history.replaceState({}, "", "/m/admin?demo=1");
      expect(focusStaffSection("")).toBe(false);
      expect(focusStaffSection("missing")).toBe(false);
      expect(focusStaffSection("legacy-focus")).toBe(true);
      expect(window.location.hash).toBe("");
      expect(focusStaffSection("legacy-focus", { updateHistory: true })).toBe(true);
      expect(window.location.search).toBe("?demo=1");
      expect(window.location.hash).toBe("#legacy-focus");
      expect(target).toHaveFocus();
      expect(target.scrollIntoView).toHaveBeenCalledWith({ behavior: reduced ? "auto" : "smooth", block: "start" });
      window.matchMedia = undefined;
      expect(focusStaffSection("legacy-focus")).toBe(true);
    } finally { window.matchMedia = original; }
  });

  it("keeps browserless imports safe", () => {
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("document", undefined);
    try { expect(currentStaffSection()).toBe(""); expect(focusStaffSection("anything")).toBe(false); }
    finally { vi.unstubAllGlobals(); }
  });

});

afterEach(() => {
  window.history.replaceState({}, "", "/m");
  window.sessionStorage.clear();
});

const LEFT_OUT_KEYS = [
  "clauses", "civic", "dues", "admin-rewards", "admin-reward-economy",
  "admin-catalog-verification", "admin-catalog-vouch", "admin-catalog-verifier",
  "coordinator-funnel", "coordinator-articles", "coordinator-settings",
];
const LEFT_OUT_PATHS = [
  "/m/clauses", "/m/civic", "/m/dues", "/m/admin/rewards", "/m/admin/reward-economy",
  "/m/admin/catalog-verification", "/m/admin/catalog-vouch", "/m/admin/catalog-verifier",
  "/m/coordinator/settings", "/m/coordinator/funnel", "/m/coordinator/articles", "/m/integrations/sso",
];

describe("complete staff role navigation contract", () => {
  it("covers all staff hats from one shared desktop/mobile table", () => {
    expect(Object.keys(STAFF_ROLE_NAVIGATION)).toEqual(["steward", "coordinator", "advisor", "admin", "vp"]);
    expect(Object.fromEntries(Object.entries(STAFF_ROLE_NAVIGATION).map(([role, items]) => [role, items.length])))
      // The full staff table, less what Union Ground leaves out: Contract
      // clauses (every hat), the civic officer desk (every hat but advisor),
      // dues (admin, VP), the points economy's admin rewards queue and reward
      // economy editor, the three union catalog verification pages (admin),
      // and the grievance procedure's step funnel, contract articles and
      // procedure settings (coordinator). Advisor, admin and VP keep the pay
      // row (UX-UG-WEB-PAY-CATALOG-PUBLISHER-UNREACHABLE-WRITE-HATS-CANNOT-OPEN-M-PAY-20260921),
      // and admin keeps the organization setup review page.
      .toEqual({ steward: 26, coordinator: 21, advisor: 22, admin: 44, vp: 30 });

    for (const [role, items] of Object.entries(STAFF_ROLE_NAVIGATION)) {
      expect(items[0]).toMatchObject({ key: role, viewKey: role, path: `/m/${role}` });
      expect(items.at(-1)).toMatchObject({ key: "tasks", viewKey: "tasks", path: "/m/tasks" });
      // Union Ground's staff Organize row opens the organizing lifecycle tab
      // of the hub, its core plane, rather than the hub's landing.
      expect(items).toContainEqual({ key: "hub", viewKey: "hub", labelKey: "hub.title", path: "/m/organize/organize", icon: "⌂" });
      expect(items).toContainEqual({ key: "campaigns", viewKey: "campaigns", labelKey: "nav.campaigns", path: "/m/campaigns", icon: "C" });
      expect(items).toContainEqual({ key: "coordination", viewKey: "coordination", labelKey: "nav.coordination", path: "/m/coordination", icon: "◎" });
      expect(items).toContainEqual({ key: "member-support", viewKey: "memberSupport", labelKey: "nav.memberSupport", path: "/m/support", icon: "🤝" });
      expect(items).toContainEqual({ key: "analytics", viewKey: "analytics", labelKey: "nav.analytics", path: "/m/analytics", icon: "📊" });
      expect(items).toContainEqual({ key: "organization-map", viewKey: "organizationMap", labelKey: "nav.organizationMap", path: "/m/organization-map", icon: "◎" });
      expect(items).toContainEqual({ key: "actions", viewKey: "actions", labelKey: "nav.collectiveActions", path: "/m/actions", icon: "✊" });
      expect(items).toContainEqual({ key: "qa-queue", viewKey: "qaQueue", labelKey: "nav.qaQueue", path: "/m/qa-queue", icon: "❓", alsoCurrentFor: [{ viewKey: "steward", sectionId: "steward-qa" }] });
      expect(items).toContainEqual({ key: "messages", viewKey: "messages", labelKey: "nav.inbox", path: "/m/messages", icon: "💬" });
      expect(items).toContainEqual({ key: "automations", viewKey: "automations", labelKey: "workspace.automations", path: "/m/automations", icon: "⚙" });
      if (role !== "admin") {
        expect(items).toContainEqual({ key: "events-desk", viewKey: "eventsDesk", labelKey: "eventsDesk.navLabel", path: "/m/events-desk", icon: "📅" });
      }
      expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
      // Left-out destinations are offered on no hat, by key or by path.
      for (const key of LEFT_OUT_KEYS) expect(items.map((item) => item.key), `${role} ${key}`).not.toContain(key);
      for (const item of items) {
        expect(LEFT_OUT_PATHS.some((path) => item.path === path || item.path.startsWith(`${path}/`)), `${role} ${item.path}`).toBe(false);
      }
    }
  });

  it("freezes the Purple route/icon order consumed by every rail", () => {
    expect(Object.fromEntries(Object.entries(STAFF_ROLE_NAVIGATION).map(([role, items]) => [
      role,
      items.filter((item) => item.icon !== "◦").map(({ key, icon }) => [key, icon]),
    ]))).toEqual({
      steward: [["steward", "📁"], ["steward-caseload", "⚖"], ["steward-requests", "📨"], ["steward-appointments", "📅"], ["steward-forms", "🖊"], ["steward-messages", "💬"], ["steward-checkins", "✓"], ["steward-broadcasts", "📣"], ["steward-qa", "❓"], ["messages", "💬"], ["workload-history", "⏲"], ["hub", "⌂"], ["events-desk", "📅"], ["campaigns", "C"], ["coordination", "◎"], ["member-support", "🤝"], ["analytics", "📊"], ["organization-map", "◎"], ["actions", "✊"], ["qa-queue", "❓"], ["automations", "⚙"], ["tasks", "☑"]],
      coordinator: [["coordinator", "📋"], ["coordinator-cases", "📁"], ["coordinator-deadlines", "⏰"], ["chapter-notices", "📣"], ["messages", "💬"], ["workload-history", "⏲"], ["hub", "⌂"], ["events-desk", "📅"], ["campaigns", "C"], ["coordination", "◎"], ["member-support", "🤝"], ["analytics", "📊"], ["organization-map", "◎"], ["actions", "✊"], ["qa-queue", "❓"], ["automations", "⚙"], ["tasks", "☑"]],
      advisor: [["advisor", "🧭"], ["advisor-workload", "⏲"], ["advisor-turnout", "🗳"], ["advisor-risks", "⚠"], ["advisor-leadership", "👥"], ["messages", "💬"], ["workload-history", "⏲"], ["hub", "⌂"], ["events-desk", "📅"], ["campaigns", "C"], ["coordination", "◎"], ["member-support", "🤝"], ["analytics", "📊"], ["organization-map", "◎"], ["actions", "✊"], ["qa-queue", "❓"], ["pay", "💲"], ["automations", "⚙"], ["tasks", "☑"]],
      admin: [["admin", "🛡"], ["admin-access", "👥"], ["admin-mfa", "🔐"], ["admin-events", "📅"], ["admin-form-templates", "🧾"], ["admin-audit", "📋"], ["admin-organization-audit", "📜"], ["admin-job-health", "⏱"], ["messages", "💬"], ["requests", "📨"], ["hub", "⌂"], ["campaigns", "C"], ["coordination", "◎"], ["member-support", "🤝"], ["analytics", "📊"], ["organization-map", "◎"], ["actions", "✊"], ["qa-queue", "❓"], ["integrations", "🔌"], ["pay", "💲"], ["automations", "⚙"], ["tasks", "☑"]],
      vp: [["vp", "🏛"], ["vp-trend", "📈"], ["vp-attention", "⚖"], ["vp-leadership", "👥"], ["vp-priorities", "🎯"], ["vp-events", "📅"], ["messages", "💬"], ["chapter-notices", "📣"], ["workload-history", "⏲"], ["requests", "📨"], ["hub", "⌂"], ["events-desk", "📅"], ["campaigns", "C"], ["coordination", "◎"], ["member-support", "🤝"], ["analytics", "📊"], ["organization-map", "◎"], ["actions", "✊"], ["qa-queue", "❓"], ["integrations", "🔌"], ["pay", "💲"], ["automations", "⚙"], ["tasks", "☑"]],
    });
  });

  it("groups each staff hat rail by the job, keeping every row once", () => {
    const shape = (hat) => staffRailGroups(hat, visibleStaffNavigation(STAFF_ROLE_NAVIGATION[hat], false)).map((group) => [group.key, group.labelKey, group.items.map((item) => item.key)]);
    expect(shape("steward")).toEqual([
      ["today", "shell.jobToday", ["steward", "steward-requests", "steward-appointments", "messages", "tasks"]],
      ["cases", "shell.jobCases", ["steward-caseload", "steward-forms", "steward-email-intake", "steward-casework-hub"]],
      ["members", "shell.jobMembers", ["steward-messages", "steward-broadcasts", "steward-checkins", "qa-queue", "member-support"]],
      ["chapter", "shell.jobChapter", ["steward-workplace-issues", "events-desk", "campaigns", "actions", "steward-workload", "workload-history"]],
      ["more", "shell.jobMore", ["hub", "coordination", "analytics", "organization-map", "automations"]],
    ]);
    // Each desk's core tools sit in a named group, never in More.
    const more = (hat) => shape(hat).find(([key]) => key === "more")?.[2] ?? [];
    const named = (hat) => shape(hat).filter(([key]) => key !== "more").flatMap(([, , keys]) => keys);
    for (const [hat, core] of Object.entries({
      steward: ["messages", "actions", "workload-history"],
      coordinator: ["messages", "qa-queue"],
      vp: ["organization-map", "hub", "vp-handshake-documents", "vp-history"],
      advisor: ["analytics", "organization-map"],
    })) {
      for (const key of core) {
        expect(named(hat), `${hat} ${key}`).toContain(key);
        expect(more(hat), `${hat} ${key}`).not.toContain(key);
      }
    }
    const firstGroups = {
      steward: ["shell.jobToday", "steward"],
      coordinator: ["shell.jobQueue", "coordinator"],
      advisor: ["shell.jobOverview", "advisor"],
      admin: ["shell.jobChapterAdmin", "admin"],
      vp: ["shell.jobOverview", "vp"],
    };
    for (const [hat, [labelKey, firstRow]] of Object.entries(firstGroups)) {
      const items = visibleStaffNavigation(STAFF_ROLE_NAVIGATION[hat], false);
      const groups = staffRailGroups(hat, items);
      expect([groups[0].labelKey, groups[0].items[0].key]).toEqual([labelKey, firstRow]);
      const keys = groups.flatMap((group) => group.items.map((item) => item.key));
      expect(keys.toSorted()).toEqual(items.map((item) => item.key).toSorted());
      expect(new Set(groups.map((group) => group.key)).size).toBe(groups.length);
    }
    // A desk that does not list a row skips it; an empty group is not drawn.
    expect(staffRailGroups("coordinator", [{ key: "coordinator" }, { key: "messages" }]).map((group) => group.key)).toEqual(["queue", "chapter"]);
  });

  it.each(["desktop", "tablet"])("labels role links as desk destinations from shared Work in %s mode", (renderMode) => {
    if (renderMode === "desktop") window.sessionStorage.setItem("sg:demo:desktop-main-rail:collapsed", "true");
    const onNavigate = vi.fn();
    render(
      <LanguageProvider lang="en">
        <DesktopRail
          active="tasks"
          activeHat="steward"
          demo
          renderMode={renderMode}
          staffPlanes={[{ key: "steward", view: "steward", labelKey: "demo.hatSteward", path: "/m/steward" }]}
          onSwitchHat={vi.fn(() => true)}
          onNavigate={onNavigate}
          onAsk={vi.fn()}
          user={{ name: "Sam Okafor", initials: "SO", onProfile: vi.fn() }}
        />
      </LanguageProvider>,
    );

    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.queryByText("Pages")).not.toBeInTheDocument();
    expect(screen.queryByText("On this page")).not.toBeInTheDocument();
    const requests = screen.getByRole("link", { name: "Worker requests" });
    requests.focus();
    expect(requests).toHaveFocus();
    fireEvent.click(requests, { detail: 0 });
    expect(onNavigate).toHaveBeenCalledWith("steward", "/m/steward/requests", "steward-requests");
    if (renderMode === "desktop") expect(document.querySelector(".desktop-rail")).toHaveAttribute("data-collapsed", "true");
    else expect(document.querySelector(".desktop-rail")).not.toHaveAttribute("data-collapsed");
  });

  it("labels destinations as pages even while the matching role overview is active", () => {
    render(
      <LanguageProvider lang="en">
        <DesktopRail
          active="steward"
          activeHat="steward"
          demo
          renderMode="desktop"
          staffPlanes={[{ key: "steward", view: "steward", labelKey: "demo.hatSteward", path: "/m/steward" }]}
          onSwitchHat={vi.fn(() => true)}
          onNavigate={vi.fn()}
          onAsk={vi.fn()}
          user={{ name: "Sam Okafor", initials: "SO", onProfile: vi.fn() }}
        />
        <section id="steward-requests" tabIndex="-1">Request queue target</section>
      </LanguageProvider>,
    );
    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.queryByText("Pages")).not.toBeInTheDocument();
    expect(screen.queryByText("On this page")).not.toBeInTheDocument();
    expect(screen.queryByText("Desk destinations")).not.toBeInTheDocument();
  });

  it("gives admins none of Union Ground's union catalog verification pages", () => {
    // Organization claims, vouching and platform verification belong to the
    // public union catalog, which Union Ground leaves out.
    for (const page of ["catalog-verification", "catalog-vouch", "catalog-verifier"]) {
      expect(STAFF_ROLE_NAVIGATION.admin.map((item) => item.key)).not.toContain(`admin-${page}`);
      expect(STAFF_ROLE_NAVIGATION.admin.map((item) => item.path)).not.toContain(`/m/admin/${page}`);
      expect(STAFF_ROLE_SECTION_IDS.has(`admin-${page}`)).toBe(false);
    }
  });

  // The President may share chapter documents into an active handshake (the
  // database admits every chapter staff grant to share_chapter_handshake_document),
  // so that page is on the President's desk. Binding and connection setup
  // stay Admin-only: their RPCs admit the admin role alone.
  it("gives the President the handshake document page, and no Admin-only handshake page", () => {
    expect(STAFF_ROLE_NAVIGATION.vp).toContainEqual({
      key: "vp-handshake-documents",
      sectionId: "vp-handshake-documents",
      viewKey: "vp",
      labelKey: "admin.chapterLifecycle.documentsTitle",
      path: "/m/vp/handshake-documents",
      icon: "◦",
    });
    const vpKeys = STAFF_ROLE_NAVIGATION.vp.map((item) => item.key);
    expect(vpKeys).not.toContain("vp-chapter-handshake");
    expect(vpKeys).not.toContain("admin-chapter-handshake");
    for (const hat of ["steward", "coordinator", "advisor"]) {
      expect(STAFF_ROLE_NAVIGATION[hat].map((item) => item.key).filter((key) => key.includes("handshake")), hat).toEqual([]);
    }
  });

  it("gives admins the People waiting page for the platform operator's intake queue", () => {
    expect(STAFF_ROLE_NAVIGATION.admin).toContainEqual({
      key: "admin-people-waiting",
      sectionId: "admin-people-waiting",
      viewKey: "admin",
      labelKey: "admin.peopleWaitingTitle",
      path: "/m/admin/people-waiting",
      icon: "◦",
    });
  });

  // #12804 (U01-43, U01-47): the demo has no public catalog, so Vouch for
  // chapters was a sentence and a back link. It leaves the demo rail with the
  // other catalog pages and stays for a live organization.
  // Guide governance is platform-operator work, and no demo account is an operator.
  it("leaves the platform operator's pages out of the demo navigation only", () => {
    const keys = (demoNavigation) => visibleStaffNavigation(STAFF_ROLE_NAVIGATION.admin, demoNavigation).map((item) => item.key);
    for (const key of ["admin-compass-governance", "admin-people-waiting"]) {
      expect(keys(false)).toContain(key);
      expect(keys(true)).not.toContain(key);
    }
    expect(keys(true)).toContain("admin-chapter-handshake");
  });

  it("offers the notice action only after the coordinator audience is confirmed", () => {
    const link = (scope) => visibleOrganizationWorkspaceLinks(STAFF_ROLE_NAVIGATION.coordinator, scope).find((row) => row.key === "chapter-notices");
    expect(link(null)).toBeUndefined();
    expect(link({ hat: "coordinator" })).toBeUndefined();
    expect(link({ hat: "advisor", coordinatorNotices: true })).toBeUndefined();
    expect(link({ hat: "coordinator", coordinatorNotices: true })).toMatchObject({ path: "/m/messages?filter=announcement" });
  });

  it("gives admins a direct destination for the backed template registry", () => {
    expect(STAFF_ROLE_NAVIGATION.admin).toContainEqual({
      key: "admin-form-templates",
      viewKey: "admin",
      labelKey: "admin.templates.title",
      path: "/m/admin/form-templates",
      sectionId: "admin-form-templates",
      icon: "🧾",
    });
  });

  it("maps every page destination to an explicit mounted-section boundary", () => {
    const contractIds = Object.values(STAFF_ROLE_NAVIGATION).flat().map((item) => item.sectionId).filter(Boolean);
    expect(STAFF_ROLE_SECTION_IDS.size).toBe(contractIds.length);

    for (const [role, files] of Object.entries(roleSources)) {
      const source = files.map((file) => readFileSync(file, "utf8")).join("\n");
      for (const item of STAFF_ROLE_NAVIGATION[role].filter((entry) => entry.sectionId)) {
        expect(source).toContain(`"${item.sectionId}"`);
        expect(item.path).not.toBe(`/m/${role}`);
        expect(item.path).not.toContain("#");
      }
    }
  });

});

describe("staff-section hash decode", () => {
  it("treats a malformed fragment as no section, matching currentStaffSection", () => {
    for (const href of ["/m#%", "/m#%E0%A4%A", "/m#100%", "/m#50%-raise", "/m/admin#%zz"]) {
      window.history.replaceState({}, "", href);
      expect(currentStaffSection()).toBe("");
    }
    window.history.replaceState({}, "", "/m#steward-caseload");
    expect(currentStaffSection()).toBe("steward-caseload");
  });

  it("wraps MemberApp's hash-focus decode so URIError cannot escape the effect", () => {
    const source = readFileSync("src/App.jsx", "utf8");
    const start = source.indexOf("Role links are real deep links");
    const end = source.indexOf("const [guideOpen, setGuideOpen]");
    const effect = source.slice(start, end);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(effect).toMatch(/try\s*\{[\s\S]*decodeURIComponent\(window\.location\.hash\.replace\(\/\^#\/, ""\)\)/);
    expect(effect).toMatch(/catch\s*\{/);
    expect(effect).not.toMatch(/^\s*const sectionId = decodeURIComponent\(window\.location\.hash/m);
  });

  it.each(["#%", "#%E0%A4%A", "#100%", "#50%-raise"])(
    "keeps the member shell mounted when the fragment is malformed (%s)",
    (hash) => {
      primeDemoHat("member");
      window.scrollTo = vi.fn();
      window.history.replaceState({}, "", `/m${hash}`);
      render(
        <HashCrashBoundary>
          <App />
        </HashCrashBoundary>,
      );
      expect(screen.queryByRole("heading", { name: "This screen stopped working" })).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: PHONE_HOME_GREETING })).toBeInTheDocument();
    },
  );

  it("keeps a staff desk mounted when the fragment is malformed", async () => {
    primeDemoHat("steward");
    window.scrollTo = vi.fn();
    window.history.replaceState({}, "", "/m/steward?demo=1#%");
    render(
      <HashCrashBoundary>
        <App />
      </HashCrashBoundary>,
    );
    expect(screen.queryByRole("heading", { name: "This screen stopped working" })).not.toBeInTheDocument();
    // This assertion exercises malformed hashes, not lazy bundle latency.
    // Give the Steward import scheduling headroom on a loaded runner.
    expect(await screen.findByRole("heading", { level: 1, name: "Committee desk" }, { timeout: 15_000 })).toBeInTheDocument();
  });
});
