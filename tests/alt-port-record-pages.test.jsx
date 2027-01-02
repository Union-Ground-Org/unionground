import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { memberPageTitle } from "../src/alt/nav.js";
import AltChapterPage from "../src/alt/record/AltChapterPage.jsx";
import { t } from "../src/lib/i18n.js";
import { altRecordPagesCatalogue } from "../src/lib/i18n/altRecordPages.js";
import { ChapterMembershipSwitch } from "../src/components/ChapterMembershipSwitch.jsx";
import { createMemoryPayCatalog } from "../src/features/pay/index.js";
import { buildPayActor } from "../src/lib/mi1PayWiring.js";
import { EventsView } from "../src/views/EventsView.jsx";
import { PayToolsView } from "../src/views/PayToolsView.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { expectHeldWriteFocus } from "./helpers/busyWriteFocus.js";

// REQ-UNIONGROUND-ALT-PORT-MEMBER-PAGES-20261030 (E2): under the alternate
// shell My chapter, Pay tools and Contract clauses draw the prototype's
// Chapters, Bargaining and Sources pages on the views' own live data and
// handlers; surfaces with no backend say so; alt=false is the classic page.

const ORG = "11111111-1111-4111-8111-111111111111";
const DAY = 86_400_000;
const iso = (offsetDays) => new Date(Date.now() + offsetDays * DAY).toISOString();
const wrap = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
const h1s = () => document.querySelectorAll("h1");

beforeEach(() => {
  window.history.replaceState({}, "", "/m");
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("the record pages' strings", () => {
  it("declares every key in English and Spanish under the altRecordPages prefix", () => {
    const en = Object.keys(altRecordPagesCatalogue.en).sort();
    const es = Object.keys(altRecordPagesCatalogue.es).sort();
    expect(en).toEqual(es);
    expect(en.length).toBeGreaterThan(80);
    for (const key of en) {
      expect(key.startsWith("altRecordPages.")).toBe(true);
      expect(altRecordPagesCatalogue.en[key]).not.toBe("");
      expect(altRecordPagesCatalogue.es[key]).not.toBe("");
    }
    // Informal register, no invented people or affiliations.
    const spanish = Object.values(altRecordPagesCatalogue.es).join(" ");
    expect(spanish).not.toMatch(/\busted(es)?\b/i);
    expect(JSON.stringify(altRecordPagesCatalogue)).not.toMatch(/Alex Rivera/i);
  });

  it("scopes every stylesheet rule under the alternate shell", () => {
    const css = readFileSync(resolve(process.cwd(), "src/alt/styles/pages-record.css"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = css.match(/[^{}]+(?=\{)/g).map((selector) => selector.trim()).filter((selector) => !selector.startsWith("@media"));
    expect(selectors.length).toBeGreaterThan(40);
    for (const selector of selectors) {
      for (const part of selector.replace(/\([^)]*\)/g, "()").split(",")) expect(part.trim().startsWith(".ugalt ")).toBe(true);
    }
  });
});

// ── Chapters (My chapter) ───────────────────────────────────────────────────

const issue = { id: "thread-issue", space_id: "space-1", title: "Overtime scheduling", kind: "issue", status: "open", posts: [{ id: "p1", body: "Shifts posted late again.", created_at: iso(-2) }] };
const topic = { id: "thread-topic", space_id: "space-1", title: "Picnic planning", kind: "topic", status: "open", posts: [{ id: "p2", body: "Bring chairs.", created_at: iso(-1) }, { id: "p3", body: "Noted.", created_at: iso(-1) }] };
const settled = { id: "thread-done", space_id: "space-1", title: "Break room fix", kind: "issue", status: "resolved", posts: [], created_at: iso(-40) };
const task = { id: "thread-task", space_id: "space-1", title: "Phone tree", kind: "task", status: "closed", posts: [] };

const hubProduct = {
  spaces: [{ id: "space-1", name: "Workplace issues", description: "", visibility: "chapter", threads: [issue, topic, settled, task] }],
  documents: [
    { id: "doc-contract", title: "Master agreement", document_type: "contract", summary: "The current contract.", body: "Article 1.", version: 2 },
    { id: "doc-minutes", title: "May minutes", document_type: "minutes", summary: "", body: "Minutes.", version: 1 },
  ],
  records: [
    { id: "rec-1", title: "Vote to file", record_type: "decision", occurred_at: iso(-10) },
    { id: "rec-2", title: "June minutes", record_type: "minutes", occurred_at: iso(-30) },
    { id: "rec-old", title: "Old milestone", record_type: "milestone", occurred_at: iso(-200) },
  ],
  intake: [],
  handshakes: [],
  governance: [],
  partnerOrgs: [],
};

const memberships = [
  { id: "ch-1", name: "Riverside Chapter", abbreviation: "RC" },
  { id: "ch-2", name: "Harbor Chapter", abbreviation: "HC" },
];

const hubData = {
  member: {
    id: "user-1",
    organizationId: ORG,
    chapterId: "ch-1",
    chapterName: "Riverside Chapter",
    sinceYear: 2019,
    chapterMemberships: [{ chapterId: "ch-1", name: "Riverside Chapter" }, { chapterId: "ch-2", name: "Harbor Chapter" }],
  },
  roles: ["steward"],
  events: [
    { id: "ev-1", title: "General meeting", startsAt: iso(3), eventKind: "meeting" },
    { id: "ev-2", title: "Rally", startsAt: iso(4), eventKind: "action" },
    { id: "ev-3", title: "Cancelled meeting", startsAt: iso(5), eventKind: "meeting", cancelledAt: iso(-1) },
    { id: "ev-4", title: "Past meeting", startsAt: iso(-3), eventKind: "meeting", isPast: true },
  ],
  chapterStewards: [
    { id: "s-1", name: "Dana Ruiz", roleLabel: "steward" },
    { id: "s-2", name: null, roleLabel: "advisor" },
  ],
  conversations: [],
  broadcasts: [],
  product: hubProduct,
};

function hub(props = {}, lang = "en") {
  const handlers = { onOpenHome: vi.fn(), onSelect: vi.fn(), onAssistant: vi.fn(), onCreateSpace: vi.fn(), onSendPost: vi.fn(), onCreateThread: vi.fn(), ...props };
  // Record 12758 area 12: Fern and Proxy both draw the Fern chapter page; these
  // cases pin the plain page, reached only with no workspace theme until area 15.
  wrap(<WorkspaceThemeContext.Provider value={null}><ProductHubView
    alt
    data={hubData}
    onOpenHome={handlers.onOpenHome}
    onAssistant={handlers.onAssistant}
    onCreateSpace={handlers.onCreateSpace}
    onCreateThread={handlers.onCreateThread}
    onSendPost={handlers.onSendPost}
    chapterSwitch={<ChapterMembershipSwitch chapters={memberships} selectedId="ch-1" onSelect={handlers.onSelect} />}
    {...props}
  /></WorkspaceThemeContext.Provider>, lang);
  return handlers;
}

describe("the alternate shell's My campaign (prototype Chapters)", () => {
  it("keeps only the chapter figures backed by the Fern snapshot", () => {
    wrap(<AltChapterPage fern data={{ member: { id: "user-1", chapterId: "ch-1" }, events: [] }} />);
    const figures = screen.getByRole("region", { name: t("en", "altShell.kpisLabel") });
    expect(within(figures).getByText(t("en", "altShell.kpi_chapters")).closest("dt").nextElementSibling).toHaveTextContent("1");
    expect(within(figures).getByText(t("en", "altShell.kpi_meetings")).closest("dt").nextElementSibling).toHaveTextContent("0");
    expect(within(figures).queryByText(t("en", "altShell.kpi_stewards"))).toBeNull();
    expect(within(figures).queryByText(t("en", "altShell.kpi_since"))).toBeNull();
    expect(screen.queryByText(t("en", "altRecordPages.chAboutH2"))).toBeNull();
    expect(screen.queryByText(t("en", "altRecordPages.chCampaignH3"))).toBeNull();
  });

  it("counts the same meetings as the Next meetings list after the chapter day rolls over", () => {
    const events = [
      { id: "yesterday", title: "Yesterday's meeting", startsAt: "2026-12-01T23:00:00Z", isPast: false },
      { id: "today", title: "Today's meeting", startsAt: "2026-12-02T15:00:00Z", isPast: false },
    ];
    wrap(<AltChapterPage data={{ ...hubData, events }} now={new Date("2026-12-02T13:00:00Z")} />);
    const meetings = within(screen.getByRole("heading", { name: "Next meetings" }).parentElement);
    expect(meetings.getAllByRole("listitem")).toHaveLength(1);
    expect(meetings.getByText("Today's meeting")).toBeVisible();
    expect(screen.getByText("Meetings coming up").closest(".ug-kpi").querySelector("dd")).toHaveTextContent(/^1$/);
  });

  it.each([
    ["en", "Next meetings", "Showing 3 of 4 upcoming meetings."],
    ["es", "Próximas reuniones", "Se muestran 3 de 4 próximas reuniones."],
  ])("explains the three-meeting preview when Events has more (%s)", (lang, sectionName, note) => {
    const now = new Date("2026-12-01T15:00:00Z");
    const events = [1, 2, 3, 4].map((index) => ({
      id: `meeting-${index}`, title: `Chapter meeting ${index}`, eventKind: "meeting",
      startsAt: `2026-12-0${index + 1}T15:00:00Z`,
    }));
    const data = { ...hubData, events };
    const view = wrap(<AltChapterPage data={data} now={now} />, lang);
    const section = within(screen.getByRole("heading", { name: sectionName }).parentElement);
    expect(section.getAllByRole("listitem")).toHaveLength(3);
    expect(section.queryByText("Chapter meeting 4")).toBeNull();
    expect(section.getByText(note)).toBeVisible();

    view.rerender(<LanguageProvider lang={lang}><EventsView data={data} checkinWindowEnforced={false} /></LanguageProvider>);
    expect(screen.getAllByText("Chapter meeting 4").some((row) => row.closest(".mevents-list-card"))).toBe(true);
  });

  it.each([
    ["en", "Dec", "Dec 31, 2026, 6:30 PM EST"],
    ["es", "dic", "31 dic 2026, 6:30 p. m. EST"],
  ])("uses the group calendar and zone for chapter meetings in %s", (lang, month, stamp) => {
    const events = [
      { id: "earlier", title: "Morning meeting", startsAt: "2026-12-31T13:00:00Z", eventKind: "meeting" },
      { id: "later", title: "End of year meeting", startsAt: "2026-12-31T23:30:45Z", eventKind: "meeting" },
      { id: "deadline", title: "January filing", eventDate: "2027-01-01", eventKind: "deadline" },
    ];
    wrap(<AltChapterPage data={{ ...hubData, events }} now={new Date("2027-01-01T00:15:00Z")} />, lang);
    const row = screen.getByText("End of year meeting").closest("li");
    expect.soft(row).toHaveTextContent(stamp);
    expect.soft([...row.querySelector(".ug-rec-date").children].map((part) => part.textContent)).toEqual([month, "31"]);
    expect(screen.getByText("Morning meeting")).toBeInTheDocument();
    expect(screen.queryByText("January filing")).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Dec", "Jan", "Dec 31, 2026", "Jan 1, 2027"],
    ["es", "dic", "ene", "31 dic 2026", "1 ene 2027"],
  ])("keeps date-only meetings today and tomorrow alongside timed meetings in %s", (lang, dec, jan, today, tomorrow) => {
    const events = [
      { id: "tomorrow", title: "New Year meeting", eventDate: "2027-01-01", eventKind: "meeting" },
      { id: "today", title: "Year-end meeting", eventDate: "2026-12-31" },
      { id: "timed", title: "Evening meeting", startsAt: "2026-12-31T23:30:45Z", eventKind: "meeting" },
    ];
    wrap(<AltChapterPage data={{ ...hubData, events }} now={new Date("2027-01-01T00:15:00Z")} />, lang);
    const heading = screen.getByRole("heading", { name: altRecordPagesCatalogue[lang]["altRecordPages.chMeetingsH3"] });
    const rows = within(heading.parentElement).getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("b").textContent)).toEqual(["Evening meeting", "Year-end meeting", "New Year meeting"]);
    for (const [row, month, day, date] of [[rows[1], dec, "31", today], [rows[2], jan, "1", tomorrow]]) {
      expect([...row.querySelector(".ug-rec-date").children].map((part) => part.textContent)).toEqual([month, day]);
      expect(row.querySelector("b").nextElementSibling.textContent).toBe(date);
    }
  });

  it.each([
    ["en", "Next meetings", "Under way", "Started"],
    ["es", "Próximas reuniones", "En curso", "Iniciada"],
  ])("labels started meetings and leaves ended ones out of Next meetings (%s)", (lang, heading, underWay, started) => {
    const now = new Date(2026, 9, 16, 12);
    const at = (hour) => new Date(2026, 9, 16, hour).toISOString();
    const events = [
      { id: "handover", title: "Handover meeting", startsAt: at(11), timingStatus: "started" },
      { id: "relief", title: "Relief meeting", startsAt: at(10), endsAt: at(11), timingStatus: "ended" },
      { id: "briefing", title: "Shift briefing", startsAt: at(9), endsAt: at(13) },
    ];
    wrap(<AltChapterPage data={{ ...hubData, events }} now={now} />, lang);
    const list = screen.getByRole("heading", { name: heading }).parentElement;
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("b").textContent)).toEqual(["Shift briefing", "Handover meeting"]);
    expect(rows[0]).toHaveTextContent(`· ${underWay}`);
    expect(rows[1]).toHaveTextContent(`· ${started}`);
  });

  // Record 8435: a chapter card keeps keyboard focus while the switch it
  // started runs (App passes the switch's busy state), and refuses a press.
  it("keeps the pressed chapter card focused and pending while the chapter switch runs", async () => {
    const onSelect = vi.fn(async () => undefined);
    function Host() {
      const [busy, setBusy] = useState(false);
      const select = async (row) => {
        setBusy(true);
        try { await onSelect(row); } finally { setBusy(false); }
      };
      return <ProductHubView alt data={hubData} onOpenHome={vi.fn()} onAssistant={vi.fn()} onCreateSpace={vi.fn()} onCreateThread={vi.fn()} onSendPost={vi.fn()}
        chapterSwitch={<ChapterMembershipSwitch chapters={memberships} selectedId="ch-1" onSelect={select} busy={busy} />} />;
    }
    wrap(<Host />);
    const directory = screen.getByRole("region", { name: "Your campaigns" });
    const harbor = within(directory).getByRole("button", { name: "Open Harbor Chapter" });
    await expectHeldWriteFocus(onSelect, harbor, () => {
      fireEvent.click(harbor);
      const riverside = within(directory).getByRole("button", { name: "Open Riverside Chapter" });
      expect(riverside).toBeEnabled();
      expect(riverside).toHaveAttribute("aria-disabled", "true");
    });
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenCalledWith(memberships[1]);
  });

  it("draws the chapter page hero, figures and the worker's chapters from live data", () => {
    const { onOpenHome, onSelect, onAssistant } = hub();
    expect(h1s()).toHaveLength(1);
    const heading = screen.getByRole("heading", { level: 1, name: "My campaign" });
    expect(within(heading.closest(".ug-rec-ch-title")).getByText("Riverside Chapter")).toBeInTheDocument();
    expect(document.querySelector(".ug-page-hero .ug-av.ug-av-xl")).toHaveTextContent("RC");
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByText("My campaign")).toHaveAttribute("aria-current", "page");
    fireEvent.click(within(crumbs).getByRole("link", { name: "Now" }));
    expect(onOpenHome).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Ask Union Ground Guide/ }));
    expect(onAssistant).toHaveBeenCalledTimes(1);

    const figures = screen.getByRole("region", { name: "At a glance" });
    expect(within(figures).getByText("Your campaigns").closest(".ug-kpi")).toHaveTextContent("2");
    expect(within(figures).getByText("Worker since").closest(".ug-kpi")).toHaveTextContent("2019");

    const directory = screen.getByRole("region", { name: "Your campaigns" });
    const current = within(directory).getByRole("button", { name: "Open Riverside Chapter" });
    expect(current).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(directory).getByRole("button", { name: "Open Harbor Chapter" }));
    expect(onSelect).toHaveBeenCalledWith(memberships[1]);
    // No directory in the snapshot: the other-chapters card says it could
    // not be loaded rather than "none".
    const others = screen.getByRole("region", { name: "Other campaigns" });
    expect(within(others).getByText(/could not be loaded/)).toBeInTheDocument();
  });

  it("keeps every staff control in the workspace and opens threads from the prototype's lists", () => {
    const { onCreateSpace } = hub();
    const workspace = screen.getByRole("heading", { name: "Campaign workspace" }).closest(".ug-panel");
    expect(within(workspace).getByRole("group", { name: "Organizing sections" })).toBeInTheDocument();
    fireEvent.click(within(workspace).getByRole("button", { name: "The record" }));
    expect(within(workspace).getByRole("button", { name: "Add to record" })).toBeInTheDocument();
    fireEvent.click(within(workspace).getByRole("button", { name: /Topics/ }));
    fireEvent.click(within(workspace).getByRole("button", { name: "New space" }));
    const dialog = screen.getByRole("dialog", { name: "New space" });
    expect(dialog.closest(".ug-legacy")).not.toBeNull();
    expect(onCreateSpace).not.toHaveBeenCalled();
  });

  it("opens an issue thread in the hub's own thread dialog", () => {
    hub();
    fireEvent.click(screen.getByRole("heading", { name: "Issues on the floor" }).closest(".ug-panel").querySelector("button"));
    expect(screen.getByRole("dialog", { name: /Overtime scheduling/ })).toBeInTheDocument();
  });

  it("falls back to the worker's own chapters and honest empty states, in Spanish", () => {
    wrap(<ProductHubView
      alt
      data={{ member: { id: "user-1", chapterId: "ch-1", chapterName: "Campaña Río", chapterMemberships: [] }, roles: [], events: [], product: {} }}
    />, "es");
    expect(h1s()).toHaveLength(1);
    const heading = screen.getByRole("heading", { level: 1, name: "Mi campaña" });
    expect(within(heading.closest(".ug-rec-ch-title")).getByText("Campaña Río")).toBeInTheDocument();
    const directory = screen.getByRole("region", { name: "Tus campañas" });
    expect(within(directory).queryByRole("button")).toBeNull();
    expect(within(directory).getByText("La campaña que estás viendo")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Ahora" })).toBeNull();
    expect(screen.getByText("Ahora")).toBeInTheDocument();
    expect(screen.getByText("No hay entradas en el registro de la campaña en los últimos 90 días.")).toBeInTheDocument();
    expect(screen.getByText("Aún no hay publicaciones")).toBeInTheDocument();
    expect(screen.getByText("No hay problemas planteados")).toBeInTheDocument();
    expect(screen.getByText("Aún no hay reuniones publicadas.")).toBeInTheDocument();
    expect(screen.getByText("Todavía no hay miembros del comité en tu lista.")).toBeInTheDocument();
    expect(screen.getByText("Todavía no hay un contrato en la biblioteca de la campaña.")).toBeInTheDocument();
  });

  it("says when the worker is in no campaign", () => {
    wrap(<ProductHubView alt data={{ member: { id: "user-1" }, roles: [], product: {} }} />);
    expect(screen.getByRole("heading", { level: 1, name: "My campaign" })).toBeInTheDocument();
    expect(screen.getByText("No campaign yet")).toBeInTheDocument();
    expect(screen.getByText("Latest from your campaign")).toBeInTheDocument();
  });

  it("keeps the classic hub when alt is off", () => {
    wrap(<ProductHubView data={hubData} onCreateSpace={vi.fn()} />);
    expect(document.querySelector(".ug-page-hero")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "My campaign" })).toHaveClass("hub2-ph__title");
    expect(document.querySelector(".screen.hub2 > .hub2-tabs")).not.toBeNull();
  });
});

// ── Bargaining (Pay tools) ──────────────────────────────────────────────────

const payMember = (extra = {}) => buildPayActor({ userId: "user-a", organizationId: ORG, membershipStatus: "active", ...extra });
const payCatalog = () => createMemoryPayCatalog([
  { kind: "grade", organizationId: ORG, grade: "A", title: "Grade A", stepCount: 2 },
  { kind: "grade", organizationId: ORG, grade: "B", title: "Grade B", stepCount: 1 },
  { kind: "step", organizationId: ORG, grade: "A", effectiveOn: "2026-01-04", stepNumber: 1, hourlyRateCents: 3000 },
  { kind: "step", organizationId: ORG, grade: "A", effectiveOn: "2026-08-25", stepNumber: 2, hourlyRateCents: 3200 },
  { kind: "step", organizationId: ORG, grade: "B", effectiveOn: "2026-03-01", stepNumber: 1, hourlyRateCents: 3500 },
]);

describe("the alternate shell's Pay tools (prototype Bargaining)", () => {

  it("shows only backed figures in the Fern hero and keeps rate tables reachable", async () => {
    wrap(
      <WorkspaceThemeContext.Provider value={IDENTITY_WORKSPACE_THEME}>
        <PayToolsView alt actor={payMember()} api={{ loadCatalog: async () => ({ ok: true, catalog: payCatalog() }) }} />
      </WorkspaceThemeContext.Provider>,
    );
    const hero = screen.getByRole("heading", { level: 1, name: "Pay tools" }).closest("section");
    expect(within(hero).queryByLabelText("At a glance")).toBeNull();
    const figures = await within(hero).findByLabelText("At a glance");
    expect(within(figures).getByText("2")).toBeVisible();
    expect(within(figures).getByText("3")).toBeVisible();
    expect(within(figures).getByText("August 25, 2026")).toBeVisible();
    expect(within(figures).queryByText("Proposals")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pay-scale tables" }));
    expect(screen.getByRole("table")).toBeVisible();
  });

  // #12758 area 8: Fern and Proxy both draw the Fern hero (tested above). The
  // cases below that set an empty workspace theme pin the plain figure tiles, now reached only
  // with no workspace theme, until area 15 removes them.
  it("draws the prototype's hero and figures from the published pay scale", async () => {
    const onOpenHome = vi.fn();
    wrap(<WorkspaceThemeContext.Provider value={null}><PayToolsView alt onOpenHome={onOpenHome} actor={payMember()} api={{ loadCatalog: async () => ({ ok: true, catalog: payCatalog() }) }} /></WorkspaceThemeContext.Provider>);
    const railName = memberPageTitle((key) => t("en", key), "pay");
    const crumbs = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(h1s()).toHaveLength(1);
    expect(railName).toBe("Pay tools");
    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName(railName);
    expect(crumbs.getByText(railName)).toHaveAttribute("aria-current", "page");
    expect(document.querySelector("h1 .ug-accent")).toHaveTextContent("tools");
    expect(screen.getByText("No session posted")).toHaveClass("ug-eyebrow-pill");
    fireEvent.click(crumbs.getByRole("link", { name: "Now" }));
    expect(onOpenHome).toHaveBeenCalledTimes(1);
    const figures = screen.getByRole("region", { name: "At a glance" });
    await waitFor(() => expect(within(figures).getByText("Pay grades").closest(".ug-kpi")).toHaveTextContent("2"));
    expect(within(figures).getByText("Step rates").closest(".ug-kpi")).toHaveTextContent("3");
    expect(within(figures).getByText("Newest rate").closest(".ug-kpi")).toHaveTextContent("August 25, 2026");
    expect(within(figures).getByText("Proposals").closest(".ug-kpi")).toHaveTextContent("—");
  });

  it("folds the pay tools into a panel and keeps their handlers", async () => {
    wrap(<WorkspaceThemeContext.Provider value={null}><PayToolsView alt actor={payMember()} /></WorkspaceThemeContext.Provider>);
    const panel = screen.getByRole("heading", { level: 2, name: "Pay tools" }).closest(".ug-panel");
    const tabs = within(panel).getByRole("group", { name: "Pay tools" });
    expect(tabs).toHaveClass("ug-seg");
    expect(within(tabs).getByRole("button", { name: "Calculator" })).toHaveAttribute("aria-pressed", "true");
    expect(within(panel).getByText("Calculator").closest(".ug-legacy")).toBeNull();
    fireEvent.change(within(panel).getByLabelText("Regular hours"), { target: { value: "40" } });
    fireEvent.change(within(panel).getByLabelText("Hourly rate"), { target: { value: "25" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Calculate" }));
    expect(within(panel).getByText(/Gross owed:/)).toHaveTextContent("$1,000.00");
    expect(within(panel).getByText(/Gross owed:/).closest(".ug-legacy")).not.toBeNull();
    fireEvent.click(within(tabs).getByRole("button", { name: "Pay-scale tables" }));
    expect(within(panel).getByText(/has not added its contract pay rates yet/i)).toBeInTheDocument();
    // An empty scale is a real zero, not an unknown.
    const figures = screen.getByRole("region", { name: "At a glance" });
    expect(within(figures).getByText("Pay grades").closest(".ug-kpi")).toHaveTextContent("0");
    expect(within(figures).getByText("Newest rate").closest(".ug-kpi")).toHaveTextContent("—");
    expect(within(tabs).queryByRole("button", { name: "Bargaining" })).toBeNull();
  });

  it("keeps the live table's surfaces with honest empty states", () => {
    wrap(<PayToolsView alt actor={payMember()} />);
    expect(screen.getByRole("heading", { name: "Proposals" })).toBeInTheDocument();
    expect(screen.getByText("No proposals posted")).toBeInTheDocument();
    expect(screen.getByText("No sessions posted")).toBeInTheDocument();
    expect(screen.getByText("No session notes have been posted here.").closest(".ug-script")).not.toBeNull();
    expect(screen.getByText(/you cast it on the Votes page/)).toBeInTheDocument();
  });

  it("shows a dash while the scale cannot be read, and the leaders' tab to leaders, in Spanish", async () => {
    wrap(<WorkspaceThemeContext.Provider value={null}><PayToolsView alt actor={payMember({ roles: ["admin"], selectedHat: "admin" })} api={{ loadCatalog: async () => ({ ok: false }) }} /></WorkspaceThemeContext.Provider>, "es");
    const railName = memberPageTitle((key) => t("es", key), "pay");
    const crumbs = within(screen.getByRole("navigation", { name: "Ruta de navegación" }));
    expect(railName).toBe("Herramientas de pago");
    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName(railName);
    expect(crumbs.getByText(railName)).toHaveAttribute("aria-current", "page");
    const figures = screen.getByRole("region", { name: "De un vistazo" });
    await waitFor(() => expect(within(figures).getByText("Grados salariales").closest(".ug-kpi")).toHaveTextContent("—"));
    expect(screen.getByText("No hay propuestas publicadas")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Herramientas de pago" }).querySelectorAll("button")).toHaveLength(3);
  });

  it("keeps the classic page when alt is off", () => {
    wrap(<PayToolsView actor={payMember()} />);
    expect(document.querySelector(".ug-page-hero")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Pay tools" })).toHaveClass("phead__title");
    expect(screen.getByRole("group", { name: "Pay tools" })).toHaveClass("mwl-tabs");
  });
});
