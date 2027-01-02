// UX-UNIONGROUND-ADMIN-JOBS-CANNOT-BE-FOUND-BY-NAME-20261224: an Admin finds a
// job by the word they know, in English and Spanish, and the pages say what is
// meant: how long an invitation works, a row that was sent, a meeting's name,
// what a web address must look like, where the usage digest is turned on.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, preloadSignedInShell } from "../src/App.jsx";
import { AdminSecurityConfiguration } from "../src/components/AdminSecurityConfiguration.jsx";
import { DirectoryCard } from "../src/components/AdminCommandCenter.jsx";
import { attendanceEventName, buildAttendanceAnalytics } from "../src/features/analytics/attendance.js";
import { flattenAnalyticsExportRows } from "../src/features/analytics/export.js";
import { createPreviewAnalyticsSnapshot, createPreviewAnalyticsViewer } from "../src/features/analytics/preview.js";
import { composeAnalyticsCore } from "../src/features/analytics/dashboard.js";
import { AnalyticsCoreDesk } from "../src/features/analytics/ui/AnalyticsCoreDesk.jsx";
import { UsageDigestPanel } from "../src/features/analytics/ui/UsageDigestPanel.jsx";
import { RosterOfficeGrants } from "../src/features/chapterAccess/RosterOffice.jsx";
import { commandMatches } from "../src/lib/commandPalette.js";
import { primeDemoData } from "../src/data/demoData.js";
import { catalogue, t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { createAnalyticsSnapshotLoader } from "../src/lib/mi1AnalyticsWiring.js";
import { PAGE_SEARCH_WORD_KEYS, pageSearchWords } from "../src/lib/pageSearchWords.js";
import { STAFF_ROLE_NAVIGATION, STAFF_TAB_PAGES } from "../src/lib/staffNavigation.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { showAnalyticsView } from "./helpers/analyticsView.js";
import { keepKeyboardShortcutsOn } from "./helpers/keyboardShortcuts.js";

await preloadSignedInShell();
keepKeyboardShortcutsOn();

const pagesFor = (word, lang) => [
  ...STAFF_ROLE_NAVIGATION.admin.map((item) => ({ ...item, keywords: pageSearchWords(item.key) })),
  ...STAFF_TAB_PAGES.filter((page) => page.key !== "roster-officer"),
].filter((item) => commandMatches({ label: translate(lang, item.labelKey), keywords: item.keywords }, word)).map((item) => item.key);

describe("search words", () => {
  it.each([
    ["en", "export", "admin-member-directory"], ["en", "phone numbers", "admin-member-directory"], ["en", "contact", "admin-member-directory"],
    ["en", "import", "member-imports"], ["en", "phone", "member-imports"], ["en", "settings", "admin-configuration"], ["en", "delegate", "admin-access"],
    ["es", "exportar", "admin-member-directory"], ["es", "telefono", "admin-member-directory"], ["es", "contacto", "admin-member-directory"],
    ["es", "importar", "member-imports"], ["es", "ajustes", "admin-configuration"], ["es", "configuracion", "admin-configuration"], ["es", "delegar", "admin-access"],
    // A Spanish-speaking Admin may still type the English word, and the reverse.
    ["es", "export", "admin-member-directory"], ["en", "exportar", "admin-member-directory"],
  ])("%s: %s", (lang, word, key) => {
    expect(pagesFor(word, lang)).toContain(key);
  });
});

describe("command search", () => {
  beforeEach(() => {
    window.scrollTo = vi.fn();
    global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
  });
  afterEach(() => primeDemoData(fallbackData));

  async function search(word) {
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(await screen.findByRole("combobox", { name: "Search commands" }), { target: { value: word } });
  }
  const admin = (switches) => ({ ...fallbackData, roles: ["admin"], member: { ...fallbackData.member, organizationId: "org-1", membershipStatus: "active", organizationRoles: ["admin"] },
    organizationConfiguration: { ...fallbackData.organizationConfiguration, switches: { ...fallbackData.organizationConfiguration?.switches, ...switches } } });

  it("opens the import from the word import, and keeps the held roster officer out", async () => {
    primeDemoData(admin({ "features.member_invitations.roster_office": false }));
    window.history.replaceState({}, "", "/m/admin");
    render(<App />);
    await search("delegate");
    expect(await screen.findByRole("option", { name: catalogue.en["admin.rolesTitle"] })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "My campaign: Roster officer" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands" }), { target: { value: "import" } });
    fireEvent.click(await screen.findByRole("option", { name: "Worker operations: Imports" }));
    await waitFor(() => expect(window.location.pathname).toBe("/m/admin/member-operations/imports"));
  }, 60000);

  it("does not offer Imports to an Admin of one chapter only", async () => {
    const data = admin({});
    primeDemoData({ ...data, member: { ...data.member, organizationRoles: [] } });
    window.history.replaceState({}, "", "/m/admin");
    render(<App />);
    await search("import");
    await waitFor(() => expect(screen.getAllByRole("option").length).toBeGreaterThan(0));
    expect(screen.queryByRole("option", { name: "Worker operations: Imports" })).toBeNull();
  }, 60000);

  it("opens the roster officer itself once its switch is on", async () => {
    primeDemoData(admin({ "features.member_invitations.roster_office": true }));
    window.history.replaceState({}, "", "/m/admin");
    render(<App />);
    await search("delegate");
    fireEvent.click(await screen.findByRole("option", { name: "My campaign: Roster officer" }));
    await waitFor(() => expect(`${window.location.pathname}${window.location.search}`).toBe("/m/organize/record?show=roster-officer"));
  }, 60000);
});

describe("links", () => {
  const page = { items: [], nextCursor: null, context: { organizationId: "o", chapterId: "c" } };
  const directory = (props, lang = "en") => render(<LanguageProvider lang={lang}><DirectoryCard initial={page} api={{ exportMemberDirectory: vi.fn() }} roleAdmin {...props} /></LanguageProvider>);

  it.each(["en", "es"])("lead from the Worker directory to the import, beside its export (%s)", (lang) => {
    directory({}, lang);
    expect(screen.getByRole("link", { name: catalogue[lang]["admin.command.directoryImportLink"] })).toHaveAttribute("href", "/m/admin/member-operations/imports");
    expect(screen.getByRole("button", { name: catalogue[lang]["admin.command.directoryExport"] })).toBeVisible();
    expect(screen.queryByRole("link", { name: catalogue[lang]["admin.command.directoryRosterOfficerLink"] })).toBeNull();
  });

  it("name the roster officer only while the switch is on, and offer a campaign officer neither", () => {
    directory({ rosterOffice: true });
    expect(screen.getByRole("link", { name: "Name a roster officer" })).toHaveAttribute("href", "/m/organize/record?show=roster-officer");
  });

  it("do not offer the import to an Admin of one chapter only, who is refused there", () => {
    directory({ roleAdmin: false });
    expect(screen.queryByRole("link", { name: "Import contact details" })).toBeNull();
  });

  it("give a campaign officer no Admin links", () => {
    directory({ rosterOffice: true, officer: true, roleAdmin: false });
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("open at the roster officer panel itself, once", async () => {
    window.history.replaceState({}, "", "/m/organize/record?show=roster-officer");
    const client = { rpc: vi.fn(async (_name, fields) => ({ data: { chapterId: fields.p_chapter_id, enabled: true, holders: [], members: [] }, error: null })) };
    render(<LanguageProvider lang="en"><RosterOfficeGrants client={client} chapterId="c1" /></LanguageProvider>);
    const panel = await screen.findByRole("region", { name: "Roster officer" });
    await waitFor(() => expect(panel).toHaveFocus());
    // Once: a later search in the panel keeps the person where they are.
    const box = screen.getByRole("textbox");
    box.focus();
    fireEvent.change(box, { target: { value: "Ana" } });
    fireEvent.submit(box.closest("form"));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(panel).not.toHaveFocus();
    window.history.replaceState({}, "", "/m");
  });
});

describe("words", () => {
  it("say sent, and no more than the server tells, for a roster row", () => {
    expect(translate("en", "roster.row.sent")).toBe("Sent, if the address is eligible");
    expect(translate("es", "roster.row.sent")).toBe("Enviada, si la dirección cumple los requisitos");
  });

  it.each(["en", "es"])("say what a refused web address must look like (%s)", (lang) => {
    const setting = { key: "text.navigation.custom_link_1_url", kind: "text", label: "Link", description: "Address.", value: "", defaultValue: "", updatedAt: "v1" };
    render(<LanguageProvider lang={lang}><AdminSecurityConfiguration configuration={{ labelKeys: [], labelOverrides: {}, settings: [setting] }} failedLoginInbox={null} api={{}} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>);
    const field = document.querySelector(`[data-setting-key="${setting.key}"] input`);
    fireEvent.change(field, { target: { value: "http://example.org" } });
    expect(field).toHaveAccessibleDescription(expect.stringContaining(catalogue[lang]["admin.config.invalidLink"]));
    expect(screen.queryByText(catalogue[lang]["admin.config.invalidValue"])).toBeNull();
  });

  it.each(["en", "es"])("open the settings at the one a link names, in the reader's language (%s)", (lang) => {
    window.history.replaceState({}, "", "/m/admin/configuration?setting=features.analytics.ai_usage_digest");
    const row = (key, label) => ({ key, kind: "integer", label, description: ".", value: 1, defaultValue: 1, updatedAt: "v1" });
    render(<LanguageProvider lang={lang}><AdminSecurityConfiguration configuration={{ labelKeys: [], labelOverrides: {}, settings: [row("features.analytics.ai_usage_digest", "Digest"), row("a.two", "Other")] }} failedLoginInbox={null} api={{}} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>);
    expect(document.querySelectorAll("[data-setting-key]")).toHaveLength(1);
    expect(screen.getAllByRole("searchbox")[0]).toHaveValue(catalogue[lang]["settings.def.features.analytics.ai_usage_digest.label"]);
    window.history.replaceState({}, "", "/m");
  });

  it("link an Admin, and only an Admin, from the usage digest to its setting", async () => {
    const load = vi.fn().mockResolvedValue({ enabled: false, digests: [] });
    const { rerender } = render(<LanguageProvider lang="en"><UsageDigestPanel load={load} admin /></LanguageProvider>);
    const link = await screen.findByRole("link", { name: catalogue.en["usageDigest.offLink"] });
    const url = new URL(link.href);
    expect(url.pathname).toBe("/m/admin/configuration");
    expect(url.searchParams.get("setting")).toBe("features.analytics.ai_usage_digest");
    rerender(<LanguageProvider lang="en"><UsageDigestPanel load={load} /></LanguageProvider>);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("Attendance", () => {
  // The shape get_organization_analytics_snapshot sends: a chapter's name is its label.
  const events = [
    { organizationId: "o", id: "3f0c-code", chapterId: "n", startsAt: "2026-12-10T23:00:00Z", checkIns: 40, rsvpGoing: 50 },
    { organizationId: "o", id: "9b1d-code", chapterId: "n", startsAt: "2026-12-03T23:00:00Z", checkIns: 30, rsvpGoing: 50 },
  ];
  const snapshot = { organizationId: "o", chapters: [{ organizationId: "o", id: "n", label: "North" }], attendanceEvents: events };
  const client = (reply) => ({
    rpc: () => ({ abortSignal() { return this; }, then: (done) => done({ data: snapshot, error: null }) }),
    from: vi.fn(() => ({ select: () => ({ in: reply }) })),
  });
  const model = async (reply) => ({ attendance: buildAttendanceAnalytics(await createAnalyticsSnapshotLoader(client(reply))(null), { organizationId: "o" }, new Date("2026-12-24T12:00:00Z")) });

  it("lists a meeting by its name, or by day and chapter when the name may not be read, on screen and in the file", async () => {
    const built = await model(async () => ({ data: [{ id: "3f0c-code", title: "December meeting" }], error: null }));
    const words = (lang) => ({ on: catalogue[lang]["analytics.meetingOn"], onIn: catalogue[lang]["analytics.meetingOnIn"] });
    const names = (lang) => built.attendance.recent.map((row) => attendanceEventName(row, words(lang), lang));
    expect(names("en")).toEqual(["December meeting", expect.stringMatching(/^Meeting on Dec 3, 2026, 11:00\sPM UTC, North$/u)]);
    expect(names("es")[1]).toMatch(/^Reunión del 3 dic 2026, 11:00\sp\.\sm\. UTC, North$/u);
    const file = (options) => flattenAnalyticsExportRows(built, options).filter((row) => row.surface === "attendance").map((row) => row.label);
    // Without the page's words, as on the phones, the module's own English serves.
    expect(file()).toEqual(names("en"));
    expect(file({ lang: "es", meetingWords: words("es") })).toEqual(names("es"));
  });

  it("tells two unnamed meetings of one day apart, in the chapter's own zone", () => {
    const at = (startsAt) => attendanceEventName({ title: null, chapterName: "North", timeZone: "America/New_York", startsAt });
    expect(at("2026-12-03T17:00:00Z")).toMatch(/^Meeting on Dec 3, 2026, 12:00\sPM EST, North$/u);
    expect(at("2026-12-03T23:00:00Z")).toMatch(/^Meeting on Dec 3, 2026, 6:00\sPM EST, North$/u);
  });

  it("shows the names on the Attendance page, and the way to the digest to an organization Admin only", async () => {
    const now = new Date("2026-12-24T12:00:00Z");
    const shown = createPreviewAnalyticsSnapshot(now);
    const organizationId = shown.attendanceEvents[0].organizationId;
    shown.chapters = shown.chapters.map((row) => ({ ...row, label: `${row.id[0].toUpperCase()}${row.id.slice(1)} Campaign` }));
    shown.attendanceEvents = events.map((event, index) => ({ ...event, organizationId, chapterId: "north", title: index ? null : "December meeting" }));
    const desk = (organizationRoles) => {
      const viewer = createPreviewAnalyticsViewer({ selectedHat: "admin", roles: ["admin"], organizationRoles });
      return render(<LanguageProvider lang="en"><AnalyticsCoreDesk model={composeAnalyticsCore({ snapshot: shown, viewer, now })} viewer={viewer}
        onLoadUsageDigests={async () => ({ enabled: false, digests: [] })} /></LanguageProvider>);
    };
    const { unmount } = desk(["admin"]);
    showAnalyticsView("Attendance");
    expect(await screen.findByText("December meeting")).toBeVisible();
    expect(screen.getByText(/^Meeting on Dec 3, 2026, 11:00\sPM UTC, North Campaign$/u)).toBeVisible();
    expect(document.body).not.toHaveTextContent("-code");
    showAnalyticsView("Usage");
    expect(await screen.findByRole("link", { name: catalogue.en["usageDigest.offLink"] })).toBeVisible();
    unmount();
    desk(["advisor"]);
    showAnalyticsView("Usage");
    await screen.findByText(catalogue.en["usageDigest.off"]);
    expect(screen.queryByRole("link", { name: catalogue.en["usageDigest.offLink"] })).toBeNull();
  });

  it("still loads when the names cannot be read", async () => {
    const built = await model(async () => { throw new Error("Failed to fetch"); });
    expect(built.attendance.recent).toHaveLength(2);
    expect(JSON.stringify(flattenAnalyticsExportRows(built))).not.toContain("-code");
  });
});
