import { createClient } from "@supabase/supabase-js";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VpView } from "../src/views/VpView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { StaffSwitcher } from "../src/components/StaffSwitcher.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { downloadEventIcs } from "../src/lib/ics.js";
import { t } from "../src/lib/i18n.js";
import { loadVpOverview, markVpCaseReviewed, MemberApiError } from "../src/lib/memberApi.js";
import { declaredFor, mediaRule, mountStylesheets } from "./helpers/appStylesheet.js";
import { expectOneWriteFromOneTick } from "./helpers/busyWriteFocus.js";
import { afterRenderingUpdate, enableFocusFixup } from "./helpers/focusFixup.js";

const observabilityStubs = vi.hoisted(() => ({
  captureSanitizedDiagnostic: vi.fn(() => true),
}));

vi.mock("../src/lib/ics.js", () => ({ downloadEventIcs: vi.fn() }));

vi.mock("../src/lib/deferredObservability.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, captureSanitizedDiagnostic: observabilityStubs.captureSanitizedDiagnostic };
});

function renderVp(lang = "en", overrides = {}) {
  const api = overrides.api || {
    loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.vpOverview))),
    markReviewed: vi.fn().mockResolvedValue({ caseId: "att-case-1" }),
  };
  render(
    <LanguageProvider lang={lang}>
      <WorkspaceThemeContext.Provider value={overrides.theme ?? IDENTITY_WORKSPACE_THEME}>
        <VpView
          data={{ member: { initials: "TM" }, roles: overrides.roles || [] }}
          api={api}
          automationControl={overrides.automationControl}
        />
      </WorkspaceThemeContext.Provider>
    </LanguageProvider>,
  );
  return api;
}


// Mark reviewed opens a confirmation first (Lovable audit APP-VP-01).
async function reviewFirst(name = "Mark reviewed") {
  fireEvent.click((await screen.findAllByRole("button", { name }))[0]);
  const dialog = await screen.findByTestId("confirm-action");
  fireEvent.click(within(dialog).getByRole("button", { name }));
}
describe("vp view", () => {
  it.each([
    [null, "No closed vote yet"],
    [{ title: "Closed vote, no totals disclosed" }, "Closed vote, no totals disclosed"],
  ])("keeps the Fern turnout state for %j without inventing figures", async (turnout, note) => {
    renderVp("en", { theme: "union-ground", api: { loadDesk: vi.fn(async () => ({
      overview: { memberCount: 0, turnout },
    })) } });
    const group = (await screen.findByText(t("en", "vp.kpiMembers"))).closest('[role="group"]');
    expect(within(group).getByText("0")).toBeVisible();
    expect(within(group).queryByText(t("en", "vp.kpiNewYear"))).toBeNull();
    expect(within(group).queryByText(t("en", "vp.kpiChapterOpenCases"))).toBeNull();
    expect(within(group).queryByText(t("en", "vp.kpiTurnout"))).toBeNull();
    expect(screen.getAllByText(note).some((item) => item.closest(".vp-body") && !item.closest(".pkpi"))).toBe(true);
  });

  // #12439: the last vote's title follows the reader's language when the
  // ballot has a Spanish title; one with none keeps its stored title.
  it.each([
    ["es", "union-ground", { title: "Relief coverage ballot · results", titleEs: "Votación sobre cobertura de relevos · resultados" }, "Votación sobre cobertura de relevos · resultados"],
    ["es", undefined, { title: "Relief coverage ballot · results", titleEs: "Votación sobre cobertura de relevos · resultados", totalVotes: 3 }, "Votación sobre cobertura de relevos · resultados"],
    ["en", undefined, { title: "Relief coverage ballot · results", titleEs: "Votación sobre cobertura de relevos · resultados", totalVotes: 3 }, "Relief coverage ballot · results"],
    ["es", "union-ground", { title: "Relief coverage ballot · results", titleEs: null }, "Relief coverage ballot · results"],
  ])("shows the last vote's title in the reader's language (%s, theme %s, %j)", async (lang, theme, turnout, shown) => {
    renderVp(lang, { theme, api: { loadDesk: vi.fn(async () => ({ overview: { memberCount: 0, turnout } })) } });
    expect(await screen.findByText(shown)).toBeVisible();
    const other = turnout.titleEs && shown === turnout.titleEs ? turnout.title : turnout.titleEs;
    if (other) expect(screen.queryByText(other)).toBeNull();
  });

  it("keeps a recorded zero without drawing a quorum meter in Fern", async () => {
    renderVp("en", { theme: "union-ground", api: { loadDesk: vi.fn(async () => ({
      overview: { turnout: { title: "Closed vote", totalVotes: 0 } },
    })) } });
    const tile = (await screen.findByText(t("en", "vp.kpiTurnout"))).closest(".pkpi");
    expect(within(tile).getByText("0")).toBeVisible();
    expect(within(tile).getByText("Closed vote")).toBeVisible();
    expect(tile.querySelector(".fern-staff-home__meter")).toBeNull();
  });

  it("keeps the actual Spanish quorum percentage above the capped bar in Fern", async () => {
    renderVp("es", { theme: "union-ground", api: { loadDesk: vi.fn(async () => ({
      overview: { memberCount: 1506, newThisYear: 0, activeGrievances: 2, turnout: { title: "Votación cerrada", totalVotes: 138, quorumTarget: 100 } },
    })) } });
    const tile = (await screen.findByText(t("es", "vp.kpiTurnout"))).closest(".pkpi");
    expect(within(tile).getByText("138")).toBeVisible();
    expect(within(tile).getByText(t("es", "vp.turnoutPctOfQuorum"))).toBeVisible();
    expect(tile.querySelector(".fern-staff-home__meter")).toHaveAttribute("aria-hidden", "true");
    expect(tile.querySelector(".fern-staff-home__meter-fill")).toHaveStyle({ width: "100%" });
    expect(screen.getByText("1.506")).toBeVisible();
  });

  it.each([
    ["en", "Dec 31, 2026, 6:30 PM EST"],
    ["es", "31 dic 2026, 6:30 p. m. EST"],
  ])("shows upcoming chapter events in the group zone in %s", async (lang, stamp) => {
    const event = { id: "coverage-briefing", title: "Coverage briefing", location: "Chapter hall", startsAt: "2026-12-31T23:30:45Z" };
    renderVp(lang, { api: { loadDesk: vi.fn(async () => ({ overview: { upcomingEvents: [event] } })) } });

    const card = (await screen.findByText(event.title)).closest("article");
    expect(card).toHaveTextContent(`${stamp} · Chapter hall`);
    fireEvent.click(within(card).getByRole("button", { name: t(lang, "events.addToCalendar") }));
    expect(downloadEventIcs).toHaveBeenLastCalledWith(event);
  });

  // tooling ledger 1300: every agenda row leads
  // with its date tile (month over day), a delegates' meeting included. The
  // people icon it once got from a guess on the event's code ("delegate" in
  // its id) is not brought back, and no row is marked from its id.
  it.each([
    ["en", "Dec", "18"],
    ["es", "dic", "18"],
  ])("leads a delegates' meeting with its date tile, never a people icon, in %s", async (lang, month, day) => {
    const events = [
      { id: "delegate-assembly-december", title: "Delegates' meeting", location: "Union hall", startsAt: "2026-12-18T23:00:00Z" },
      { id: "coverage-briefing", title: "Coverage briefing", location: "Chapter hall", startsAt: "2026-12-18T23:00:00Z" },
    ];
    renderVp(lang, { api: { loadDesk: vi.fn(async () => ({ overview: { upcomingEvents: events } })) } });
    const delegates = (await screen.findByText("Delegates' meeting")).closest("article");
    const briefing = screen.getByText("Coverage briefing").closest("article");
    for (const card of [delegates, briefing]) {
      const tile = card.querySelector(".vp-agenda-date");
      expect(tile.querySelector("small")).toHaveTextContent(new RegExp(`^${month}$`, "iu"));
      expect(tile.querySelector("b")).toHaveTextContent(day);
      expect(tile.querySelector("svg")).toBeNull();
      expect(card.querySelector("svg.lucide-users")).toBeNull();
    }
    expect(delegates.querySelector(".vp-agenda-date").outerHTML).toBe(briefing.querySelector(".vp-agenda-date").outerHTML);
  });

  // An agenda event without a readable start shows the calendar mark and
  // says its time is unavailable, never a 1970 date.
  it.each(["en", "es"])("says when an upcoming event has no readable start in %s", async (lang) => {
    const event = { id: "undated-briefing", title: "Undated briefing", location: "Chapter hall", startsAt: null };
    renderVp(lang, { api: { loadDesk: vi.fn(async () => ({ overview: { upcomingEvents: [event] } })) } });
    const card = (await screen.findByText(event.title)).closest("article");
    expect(card).toHaveTextContent(`${t(lang, "operations.audit.timeUnavailable")} · Chapter hall`);
    expect(card.querySelector(".vp-agenda-date svg")).not.toBeNull();
    expect(card).not.toHaveTextContent("1970");
  });

  it("says when a leadership review has no readable time", async () => {
    const review = { caseId: "case-undated", caseReference: "GR-2026-9", caseType: "Pay", caseStep: "Step 1",
      reviewedAt: null, reviewerName: "Avery Ruiz", caseTitle: "Private case topic", topicShown: false };
    const api = { loadDesk: vi.fn(async () => ({ overview: { activeGrievances: 0, attention: [] }, reviews: [review] })) };
    try {
      renderVpPages("/m/vp/attention", api, "en");
      const history = await screen.findByRole("region", { name: t("en", "admin.leadershipReviewsTitle") });
      expect(within(history).getByText(t("en", "operations.audit.timeUnavailable"))).toBeVisible();
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it.each([
    ["en", "No closed vote yet", "No open issues are visible to you in this campaign."],
    ["es", "Aún no hay votación cerrada", "No ves ningún asunto abierto en esta campaña."],
  ])("distinguishes an empty leadership desk from zero turnout or on-time cases (%s)", async (lang, noVote, noCases) => {
    renderVp(lang, { api: { loadDesk: vi.fn(async () => ({
      overview: { activeGrievances: 0, turnout: null, attention: [] },
    })) } });
    // #12758: the Fern staff Home says there is no vote in a line of its own
    // and draws no turnout figure at all, so neither a 0 nor a dash.
    const line = await screen.findByText(noVote);
    expect(line.closest(".pkpi")).toBeNull();
    expect(screen.getByText(noCases)).toBeVisible();
  });

  // #15888: attentionQueue arrives with the list that counts step deadlines
  // (#15823). Until then the page says what it does not count.
  it.each([
    ["en", undefined, [], "No issue is past its own date. Deadlines of single steps are not counted here yet."],
    ["es", undefined, [], "Ningún asunto ha pasado su propia fecha. Aquí aún no se cuentan los plazos de cada paso."],
    ["en", undefined, [{ id: "case-1", reference: "CASE-1", step: "Step 1", deadline: "2026-01-02" }], "Deadlines of single steps are not counted here yet."],
    ["en", [], [], "No overdue issues to show."],
    ["en", [], [{ id: "case-1", reference: "CASE-1", step: "Step 1", deadline: "2026-01-02" }], null],
  ])("says whether step deadlines are counted (%s, case %#)", async (lang, attentionQueue, attention, line) => {
    renderVp(lang, { api: { loadDesk: vi.fn(async () => ({ overview: { activeGrievances: 2, attention, ...(attentionQueue ? { attentionQueue } : {}) } })) } });
    const card = await waitFor(() => { const node = document.querySelector(".vp-attention-card"); expect(node).not.toBeNull(); return node; });
    if (line) expect(within(card).getByText(line)).toBeVisible();
    else expect(card).not.toHaveTextContent(/not counted here yet/u);
  });

  it("keeps a measured zero for a closed vote and does not claim the queue is empty", async () => {
    renderVp("en", { api: { loadDesk: vi.fn(async () => ({
      overview: { activeGrievances: 2, turnout: { title: "Closed vote", totalVotes: 0 }, attention: [] },
    })) } });
    const tile = (await screen.findByText("Closed vote")).parentElement;
    expect(within(tile).getByText("0")).toBeVisible();
    expect(screen.getByText("No issue is past its own date. Deadlines of single steps are not counted here yet.")).toBeVisible();
  });

  it.each([
    ["en", "Campaign workers", "Issues and workers in this campaign. Turnout is from the latest closed vote for this campaign or the organization."],
    ["es", "Trabajadores de la campaña", "Asuntos y trabajadores de esta campaña. La participación corresponde a la última votación cerrada de esta campaña o de toda la organización."],
  ])("names the count population in %s", async (lang, metric, scope) => {
    renderVp(lang);
    const group = (await screen.findByText(metric)).closest('[role="group"]');
    expect(within(group).getByText(scope)).toBeVisible();
    expect(group).toHaveAccessibleDescription(scope);
  });

  beforeEach(() => {
    observabilityStubs.captureSanitizedDiagnostic.mockClear();
  });

  // BUG-UG-STAFF-DESK-FAILED-LOAD-STICKS-ACROSS-PAGES-20261106: the
  // President desk reads its desk again when another of its pages opens after
  // a failed read, and never re-reads a desk that loaded.
  function renderVpPages(path, api, lang = "en") {
    window.history.replaceState({}, "", path);
    const tree = (location) => (
      <LanguageProvider lang={lang}>
        <WorkspacePages view="vp" hat="vp" location={location} navigate={vi.fn()}>
          <VpView data={{ member: { initials: "TM" } }} api={api} />
        </WorkspacePages>
      </LanguageProvider>
    );
    const view = render(tree(window.location.href));
    return (next) => {
      window.history.replaceState({}, "", next);
      view.rerender(tree(window.location.href));
    };
  }

  it.each([
    ["en", "Dec 16, 2025, 10:00 AM EST"],
    ["es", "16 dic 2025, 10:00 a. m. EST"],
  ])("pages chapter reviews outside the active attention queue in %s", async (lang, oldestDate) => {
    const recent = Array.from({ length: 6 }, (_, index) => ({
      caseId: `case-${index}`, caseReference: `GR-2026-${index}`,
      caseType: "Pay", caseStep: "Step 1", reviewedAt: "2026-11-07T15:00:00Z",
      reviewerName: "Avery Ruiz", caseTitle: "Private case topic", topicShown: false,
    }));
    const archived = {
      ...recent[0], caseId: "past-case", caseReference: "GR-2025-7",
      reviewedAt: "2025-12-16T15:00:00Z",
    };
    const api = {
      loadDesk: vi.fn(async () => ({
        overview: { activeGrievances: 0, attention: [] },
        reviews: [...recent, archived],
      })),
    };

    try {
      renderVpPages("/m/vp/attention", api, lang);
      const history = await screen.findByRole("region", { name: t(lang, "admin.leadershipReviewsTitle") });
      expect(within(history).getByText(/GR-2026-5/)).toBeVisible();
      // Record 12880 (U04-R2-19): the case leads; its step and reviewer are
      // the muted line under it. #14656: the case is named
      // by its reference only, never its title or type.
      const lead = within(history).getByText(t(lang, "vp.caseReference", { reference: "GR-2026-5" }));
      expect(lead).toHaveClass("vp-review__case");
      const meta = lead.nextElementSibling;
      expect(meta).toHaveClass("vp-review__meta");
      expect(meta).toHaveTextContent(t(lang, "admin.leadershipReviewBy", { name: "Avery Ruiz" }));
      expect(within(history).queryByText(/Pay/)).toBeNull();
      expect(history).toHaveClass("vp-review-history");
      expect(within(history).queryByText(/GR-2025-7/)).toBeNull();

      fireEvent.click(within(history).getByRole("button", { name: t(lang, "workspace.next") }));
      expect(within(history).getByText(/GR-2025-7/)).toBeVisible();
      expect(within(history).getByText(oldestDate)).toBeVisible();
      expect(within(history).queryByText("Private case topic")).toBeNull();
      expect(api.loadDesk).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("clears the previous chapter's reviews while the new chapter loads", async () => {
    const reviewedAt = "2025-12-16T15:00:00Z";
    const reviews = Array.from({ length: 7 }, (_, index) => ({
      caseId: `case-${index}`,
      caseReference: `GR-2025-${index}`,
      reviewerName: "Avery Ruiz",
      reviewedAt,
    }));
    const firstApi = { loadDesk: vi.fn(async () => ({ overview: { attention: [] }, reviews })) };
    const nextApi = { loadDesk: vi.fn(async () => ({ overview: { attention: [] }, reviews: [] })) };
    const page = (chapterId, api) => (
      <LanguageProvider lang="en">
        <VpView data={{ member: { id: "president", chapterId, initials: "AR" } }} api={api} />
      </LanguageProvider>
    );
    const view = render(page("first-chapter", firstApi));
    const history = await screen.findByRole("region", { name: "Campaign chair reviews" });
    expect(within(history).queryByText(/GR-2025-6/)).toBeNull();
    fireEvent.click(within(history).getByRole("button", { name: t("en", "coordinator.showMore", { count: 1 }) }));
    expect(within(history).getByText(/GR-2025-6/)).toBeVisible();

    view.rerender(page("next-chapter", nextApi));
    expect(screen.queryByRole("region", { name: "Campaign chair reviews" })).toBeNull();
    await screen.findByText("No issue is past its own date. Deadlines of single steps are not counted here yet.");
    expect(screen.queryByText(/GR-2025-/)).toBeNull();
  });

  it("reads a failed President desk again when another President page opens", async () => {
    const loadDesk = vi.fn()
      .mockRejectedValueOnce(new MemberApiError("VP overview", { message: "statement timeout" }))
      .mockResolvedValueOnce(JSON.parse(JSON.stringify(fallbackData.vpOverview)));
    try {
      const open = renderVpPages("/m/vp/trend", { loadDesk, markReviewed: vi.fn() });
      expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
      expect(loadDesk).toHaveBeenCalledTimes(1);
      await act(async () => open("/m/vp/attention"));
      expect(await screen.findAllByRole("button", { name: "Mark reviewed" })).not.toHaveLength(0);
      expect(loadDesk).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("does not read a loaded President desk again when another page opens", async () => {
    const loadDesk = vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.vpOverview)));
    try {
      const open = renderVpPages("/m/vp/trend", { loadDesk, markReviewed: vi.fn() });
      await screen.findByText("2026");
      await act(async () => open("/m/vp/attention"));
      expect(await screen.findAllByRole("button", { name: "Mark reviewed" })).not.toHaveLength(0);
      expect(loadDesk).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("records nothing when the review confirmation is cancelled", async () => {
    const api = renderVp();
    fireEvent.click((await screen.findAllByRole("button", { name: "Mark reviewed" }))[0]);
    const dialog = await screen.findByTestId("confirm-action");
    fireEvent.click(within(dialog).getByRole("button", { name: t("en", "confirmAction.cancel") }));
    expect(screen.queryByTestId("confirm-action")).toBeNull();
    expect(api.markReviewed).not.toHaveBeenCalled();
  });

  // UB-UG-STAFF-DESK-TITLE-TREATMENT-PER-HAT-20261106: the President
  // desk used a small sans ScreenHeader while every other staff desk renders
  // the shared 28 px serif PageHeader title.
  it("titles the desk with the shared serif page header, the desk line as its purpose", async () => {
    renderVp();
    const title = await screen.findByRole("heading", { level: 1, name: "Leadership overview" });
    expect(title).toHaveClass("phead__title");
    expect(title.closest("header")).toHaveClass("sg-page-header");
    expect(within(title.closest("header")).getByText("Campaign leadership")).toHaveClass("phead__sub");
  });

  it("keeps the automation control room reachable for an authorized VP", () => {
    renderVp("en", { automationControl: <div data-testid="vp-automation-control">Automation controls</div> });
    expect(screen.getByTestId("vp-automation-control")).toBeInTheDocument();
  });

  it.each([
    ["en", "Open campaign issues you can see"],
    ["es", "Asuntos abiertos de la campaña que puedes ver"],
  ])("labels the President's visible open case count in %s", async (lang, label) => {
    renderVp(lang);
    const kpi = (await screen.findByText(label)).closest(".pkpi");
    expect(within(kpi).getByText(String(fallbackData.vpOverview.overview.activeGrievances))).toBeVisible();
  });

  it("renders chapter aggregates, quorum-based turnout, and the join-year trend", async () => {
    renderVp();
    expect(await screen.findByText("Campaign workers")).toBeInTheDocument();
    expect(screen.getAllByText("812").length).toBeGreaterThan(0);
    // 213 votes / 300 quorum = 71%.
    expect(screen.getByText("71")).toBeInTheDocument();
    expect(screen.getByText("213 of 300 votes needed for quorum")).toBeInTheDocument();
    expect(screen.getByText("% of quorum")).toBeInTheDocument();
    // Years also appear as roster member-since values — assert presence, not uniqueness.
    expect(screen.getAllByText("2021").length).toBeGreaterThan(0);
    expect(screen.getAllByText("2026").length).toBeGreaterThan(0);
  });

  // BUG-UG-WEB-PRESIDENT-TREND-BARS-WRAP-20261002: the chart used
  // repeat(auto-fit, minmax(64px, 1fr)), which fits four columns at phone
  // width and wrapped 2025-2026 onto a second row with its own baseline, so
  // bar heights stopped comparing on one scale.
  it("lays the join-year trend out as one row with one equal column per year", async () => {
    const unmountStyles = mountStylesheets();
    try {
      renderVp();
      await screen.findByText("Campaign workers");
      const chart = document.querySelector(".vp-trend-chart");
      const columns = chart.querySelectorAll(":scope > .vp-trend-chart__column");
      expect([...columns].map((column) => column.querySelector("small").textContent)).toEqual(["2021", "2022", "2023", "2024", "2025", "2026"]);
      const style = getComputedStyle(chart);
      expect(style.display).toBe("grid");
      expect(style.gridAutoFlow).toBe("column");
      expect(style.gridAutoColumns).toBe("minmax(0px, 1fr)");
      // No explicit track list, so nothing can auto-fit or auto-fill and wrap.
      expect(declaredFor(".vp-trend-chart")).not.toMatch(/auto-fit|auto-fill|grid-template-columns/);
      expect(mediaRule("(max-width", ".vp-trend-chart")).toBeNull();
    } finally {
      unmountStyles();
    }
  });

  // BUG-UG-VP-DESK-REPEATED-TITLES-AND-SQUEEZED-TURNOUT-NOTE-20261106:
  // a focused President page named its section twice, once as the page
  // heading and again as a section heading directly under it.
  it.each([
    ["/m/vp/trend", "Participation trend", "vp.trendSub"],
    // Its line repeated the About card ("Review active cases past their
    // contractual deadline ..."), so the page draws none.
    ["/m/vp/attention", "Needs exec attention", null],
    ["/m/vp/events", "Upcoming meetings", "vp.agendaSub"],
  ])("shows the title of %s once and keeps any explanatory line the About card does not already give", async (path, title, subKey) => {
    window.history.replaceState({}, "", path);
    try {
      render(
        <LanguageProvider lang="en">
          <WorkspacePages view="vp" hat="vp" location={window.location.href} navigate={vi.fn()}>
            <VpView data={{ member: { initials: "TM" } }} api={{ loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.vpOverview))), markReviewed: vi.fn() }} />
          </WorkspacePages>
        </LanguageProvider>,
      );
      if (subKey) expect(await screen.findByText(t("en", subKey))).toBeTruthy();
      expect(await screen.findAllByRole("heading", { name: title })).toHaveLength(1);
      if (!subKey) expect(document.querySelector(".section-title--sub-only")).toBeNull();
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("cancelling the review confirmation records nothing", async () => {
    const api = renderVp();
    fireEvent.click((await screen.findAllByRole("button", { name: "Mark reviewed" }))[0]);
    const dialog = await screen.findByTestId("confirm-action");
    fireEvent.click(within(dialog).getByRole("button", { name: t("en", "confirmAction.cancel") }));
    expect(screen.queryByTestId("confirm-action")).toBeNull();
    expect(api.markReviewed).not.toHaveBeenCalled();
  });

  it("keeps the section headings when there is no page heading", async () => {
    renderVp();
    await screen.findByText("Campaign workers");
    expect(screen.getByRole("heading", { name: "Participation trend" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Upcoming meetings" })).toBeTruthy();
  });

  it("routes a President without admin access to the President invitation page", async () => {
    const seed = structuredClone(fallbackData.vpOverview);
    seed.overview.stewardCount = 0;
    seed.overview.unstaffed = true;
    seed.roster = [];
    renderVp("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect(await screen.findByText("No committee members assigned")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Invite a worker" })[0]).toHaveAttribute("href", expect.stringContaining("/m/vp/invitations"));
    expect(screen.getAllByText(/An Admin names committee members for this campaign/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Organization roles & access" })).toBeNull();
  });

  it("keeps admin setup links for a President who also holds admin", async () => {
    const seed = structuredClone(fallbackData.vpOverview);
    seed.overview.stewardCount = 0;
    seed.overview.unstaffed = true;
    seed.roster = [];
    renderVp("en", { roles: ["vp", "admin"], api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect(await screen.findByText("No committee members assigned")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Organization roles & access" })[0]).toHaveAttribute("href", expect.stringContaining("/m/admin/access"));
    expect(screen.getAllByRole("link", { name: "Invite a worker" })[0]).toHaveAttribute("href", expect.stringContaining("/m/admin/invitations"));
  });

  // UB-UG-STAFF-DESK-STAT-CARDS-THREE-TREATMENTS-20261108: the
  // President's headline numbers used the member StatCard (letterspaced caps,
  // no edge) flush against the header rule, with a section list wider than
  // the cards. They now use the staff-desk tile inside the same inset column
  // as Advisor and Admin.
  it("draws its headline numbers with the shared staff-desk tile in the shared inset column", async () => {
    renderVp();
    await screen.findByText("Campaign workers");
    const body = document.querySelector(".screen > .vp-body");
    expect(body).not.toBeNull();
    expect(body.querySelectorAll(".pkpi-grid > .pkpi")).toHaveLength(4);
    expect(document.querySelector(".stat-card")).toBeNull();
    expect(screen.getByText("213 of 300 votes needed for quorum")).toHaveClass("pkpi__sub");
    expect(screen.getByText("% of quorum")).toHaveClass("pkpi__suffix");

    const unmountStyles = mountStylesheets();
    try {
      expect(declaredFor(".vp-body")).toMatch(/padding: 22px 28px 28px/);
      expect(declaredFor(".ach-body")).toMatch(/padding: 22px 28px 28px/);
      expect(declaredFor(".vp-body .message-section")).toMatch(/padding-inline: 0/);
      expect(mediaRule("(max-width: 900px)", ".vp-body")?.cssText).toMatch(/padding: 12px 16px 24px/);
      // A wide figure and unit ("138% of quorum") must wrap inside its tile,
      // not widen its column past a 320 px screen.
      expect(declaredFor(".pkpi-grid")).toMatch(/repeat\(4, minmax\(0(px)?, 1fr\)\)/);
      expect(mediaRule("(max-width: 900px)", ".pkpi-grid")?.cssText).toMatch(/repeat\(2, minmax\(0(px)?, 1fr\)\)/);
      expect(declaredFor(".pkpi__value--suffixed")).toMatch(/flex-wrap: wrap/);
      expect(declaredFor(".pkpi__value")).toMatch(/overflow-wrap: anywhere/);
    } finally {
      unmountStyles();
    }
  });

  // #12775 (U04-143, U04-149, U04-155): a card is headed by words, not by a
  // lone icon where its title belongs.
  it.each([
    ["en", "Issues past deadline: {count}"],
    ["es", "Asuntos con el plazo vencido: {count}"],
  ])("names the attention card's list beside its icon and heads no card with a lone icon (%s)", async (lang, template) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
    const count = seed.overview.attention.length;
    expect(count).toBeGreaterThan(0);
    renderVp(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed), markReviewed: vi.fn() } });
    const title = await screen.findByRole("heading", { name: template.replace("{count}", String(count)) });
    expect(title.closest(".vp-attention-card")).not.toBeNull();
    expect(title.querySelector("svg.vp-attention-card__icon")).not.toBeNull();
    expect(document.querySelector(".vp-trend-card > svg")).toBeNull();
  });

  it("shows no count title on an empty attention card", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
    seed.overview.attention = [];
    renderVp("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed), markReviewed: vi.fn() } });
    expect(await screen.findByText(/No issue is past its own date|No open issues are visible/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^Cases past deadline/ })).toBeNull();
  });

  it("persists an attention review and keeps the server marker after reload", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
    const api = {
      loadDesk: vi.fn()
        .mockResolvedValueOnce(seed)
        .mockResolvedValueOnce({ ...seed, reviews: [{ caseId: "att-case-1", reviewedAt: "2026-08-10T15:00:00Z", reviewerName: "Taylor Morgan" }] }),
      markReviewed: vi.fn().mockResolvedValue({ caseId: "att-case-1" }),
    };
    renderVp("en", { api });
    expect(await screen.findByText(`Issue reference ${seed.overview.attention[0].reference}`)).toBeInTheDocument();
    const button = screen.getAllByRole("button", { name: "Mark reviewed" })[0];
    expect(button).toHaveStyle({ minHeight: "44px" });
    fireEvent.click(button);
    // The tap opens a confirmation that says what is recorded (APP-VP-01).
    expect(api.markReviewed).not.toHaveBeenCalled();
    const confirm = await screen.findByTestId("confirm-action");
    expect(within(confirm).getByText("The issue, its deadline and its step do not change.")).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "Mark reviewed" }));
    expect(api.markReviewed).toHaveBeenCalledWith("att-case-1");
    // #12775 (U04-144): done shows as a chip, not a greyed button.
    const done = await screen.findByText("Reviewed");
    expect(done.closest(".xus-chip--on")).not.toBeNull();
    expect(done.closest("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reviewed" })).toBeNull();
    expect(api.loadDesk).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Reviewed by Taylor Morgan/)).toBeInTheDocument();
  });

  it("records nothing when the review confirmation is cancelled", async () => {
    const api = renderVp();
    fireEvent.click((await screen.findAllByRole("button", { name: "Mark reviewed" }))[0]);
    const confirm = await screen.findByTestId("confirm-action");
    fireEvent.click(within(confirm).getByRole("button", { name: t("en", "confirmAction.cancel") }));
    expect(screen.queryByTestId("confirm-action")).toBeNull();
    expect(api.markReviewed).not.toHaveBeenCalled();
  });

  // BUG-UG-DESK-COUNTS-NO-THOUSANDS-SEPARATOR-20261106
  it("writes large chapter counts with a thousands separator", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
    seed.overview.memberCount = 1506;
    renderVp("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed), markReviewed: vi.fn() } });
    const card = (await screen.findByText("Campaign workers")).closest(".pkpi");
    expect(card.querySelector(".pkpi__value")).toHaveTextContent("1,506");
  });

  it.each([
    ["en", 403, { code: "42501", message: "president role with MFA required" }, "This session isn’t allowed to mark the issue as reviewed."],
    ["es", 403, { code: "42501", message: "president role with MFA required" }, "Tu sesión no permite marcar el asunto como revisado."],
    ["en", 404, { code: "P0002", message: "attention case not found" }, "This issue is no longer available for review here."],
    ["es", 404, { code: "P0002", message: "attention case not found" }, "Este asunto ya no está disponible para revisión aquí."],
    ["en", 404, { code: "P0002", message: "query returned no rows" }, "We couldn’t confirm whether the review was saved."],
    ["en", 500, { code: "55P03", message: "canceling statement due to lock timeout" }, "The server timed out before saving the review. Try marking it reviewed again."],
    ["es", 500, { code: "55P03", message: "canceling statement due to lock timeout" }, "El servidor agotó el tiempo de espera y no guardó la revisión. Puedes volver a marcar el asunto como revisado."],
    ["en", 500, { code: "57014", message: "canceling statement due to statement timeout" }, "The server timed out before saving the review. Try marking it reviewed again."],
    ["es", 500, { code: "57014", message: "canceling statement due to statement timeout" }, "El servidor agotó el tiempo de espera y no guardó la revisión. Puedes volver a marcar el asunto como revisado."],
    ["en", 429, { message: "Too Many Requests" }, "We couldn’t confirm whether the review was saved."],
    ["es", 503, { code: "PGRST000", message: "Database connection error" }, "No pudimos confirmar si se guardó la revisión."],
    ["en", 0, null, "We couldn’t confirm whether the review was saved."],
  ])("announces the President review outcome in %s for HTTP %s", async (lang, status, body, expected) => {
    const fetch = vi.fn(async () => {
      if (!status) throw new TypeError("Failed to fetch");
      return Response.json(body, { status });
    });
    const client = createClient("https://vp.test", "synthetic-key", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch },
    });
    renderVp(lang, { api: {
      loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.vpOverview))),
      markReviewed: (id) => markVpCaseReviewed(client, id),
    } });

    await reviewFirst(t(lang, "vp.markReviewed"));
    const row = document.querySelector('[data-attention-case="att-case-1"]');
    const alert = await within(row).findByRole("alert");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetch.mock.calls[0][0])).pathname).toBe("/rest/v1/rpc/mark_vp_case_reviewed");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ p_case_id: "att-case-1" });
    expect(alert).toHaveTextContent(expected);
    expect(within(row).queryByRole("button", { name: t(lang, "vp.reviewed") })).not.toBeInTheDocument();
  });

  it("reports a persistence failure without claiming the case is reviewed", async () => {
    const api = {
      loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.vpOverview))),
      markReviewed: vi.fn().mockRejectedValue(new Error("write denied")),
    };
    renderVp("en", { api });
    await reviewFirst("Mark reviewed");
    expect(await screen.findByRole("alert")).toHaveTextContent(t("en", "vp.reviewFailed"));
    expect(document.body.textContent).not.toContain("write denied");
    expect(screen.getAllByRole("button", { name: "Mark reviewed" }).length).toBeGreaterThan(0);
    expect(observabilityStubs.captureSanitizedDiagnostic).toHaveBeenCalledWith({
      kind: "vp_mark_reviewed_failure",
      code: null,
      name: "Error",
      label: null,
      details: null,
      hint: null,
    });
    expect(JSON.stringify(observabilityStubs.captureSanitizedDiagnostic.mock.calls)).not.toContain("write denied");
  });

  it("logs a nameless rejection with a null name", async () => {
    const api = {
      loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.vpOverview))),
      markReviewed: vi.fn().mockRejectedValue({ code: "57014" }),
    };
    renderVp("en", { api });
    await reviewFirst("Mark reviewed");
    expect(await screen.findByRole("alert")).toHaveTextContent(t("en", "vp.reviewFailed"));
    expect(observabilityStubs.captureSanitizedDiagnostic).toHaveBeenCalledWith({
      kind: "vp_mark_reviewed_failure", code: "57014", name: null, label: null, details: null, hint: null,
    });
  });

  describe("mark-reviewed MemberApiError copy and placement", () => {
    beforeEach(() => {
      observabilityStubs.captureSanitizedDiagnostic.mockClear();
    });

    function rejectWithMemberApiError() {
      return new MemberApiError("Leadership review", {
        message: "permission denied",
        code: "42501",
        details: "RPC mark_vp_case_reviewed refused",
        hint: "check grants",
      });
    }

    async function expectFailedCaseAAlert(lang) {
      const copy = t(lang, "vp.reviewNotAllowed");
      const alerts = await screen.findAllByRole("alert");
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toHaveTextContent(copy);
      expect(document.body.textContent).not.toContain("Leadership review");
      expect(document.body.textContent).not.toContain("mark_vp_case_reviewed");
      expect(document.body.textContent).not.toContain("permission denied");
      expect(document.body.textContent).not.toContain("RPC mark_vp_case_reviewed refused");
      expect(document.body.textContent).not.toContain("check grants");
      const attention = document.querySelector("#vp-attention");
      expect(attention).not.toBeNull();
      expect(attention.contains(alerts[0])).toBe(true);
      expect(document.querySelector(".vp-trend-card")?.contains(alerts[0])).toBe(false);
      const caseA = document.querySelector('[data-attention-case="att-case-1"]');
      const caseB = document.querySelector('[data-attention-case="att-case-2"]');
      expect(caseA.contains(alerts[0])).toBe(true);
      expect(caseB.querySelector("[role='alert']")).toBeNull();
      expect(observabilityStubs.captureSanitizedDiagnostic).toHaveBeenCalledWith({
        kind: "vp_mark_reviewed_failure",
        code: "42501",
        name: "MemberApiError",
        label: "Leadership review",
        details: "RPC mark_vp_case_reviewed refused",
        hint: "check grants",
      });
      const logged = JSON.stringify(observabilityStubs.captureSanitizedDiagnostic.mock.calls);
      expect(logged).toContain("Leadership review");
      expect(logged).toContain("RPC mark_vp_case_reviewed refused");
      expect(logged).toContain("check grants");
      expect(logged).not.toContain("permission denied");
    }

    it("shows translated EN copy in the failing attention row only", async () => {
      const api = {
        loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.vpOverview))),
        markReviewed: vi.fn().mockRejectedValue(rejectWithMemberApiError()),
      };
      renderVp("en", { api });
      await reviewFirst(t("en", "vp.markReviewed"));
      await expectFailedCaseAAlert("en");
      expect(screen.getAllByRole("button", { name: t("en", "vp.markReviewed") }).length).toBeGreaterThan(0);
    });

    it("shows translated ES copy in the failing attention row only", async () => {
      const api = {
        loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.vpOverview))),
        markReviewed: vi.fn().mockRejectedValue(rejectWithMemberApiError()),
      };
      renderVp("es", { api });
      await reviewFirst(t("es", "vp.markReviewed"));
      await expectFailedCaseAAlert("es");
      expect(screen.getAllByRole("button", { name: t("es", "vp.markReviewed") }).length).toBeGreaterThan(0);
    });

    it("disables every attention row while one review is in flight so a later success cannot erase an earlier failure", async () => {
      let rejectA;
      const markReviewed = vi.fn((id) => {
        if (id === "att-case-1") {
          return new Promise((_, reject) => {
            rejectA = reject;
          });
        }
        return Promise.resolve({ caseId: id });
      });
      const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
      const api = {
        loadDesk: vi.fn()
          .mockResolvedValueOnce(seed)
          .mockResolvedValueOnce({
            ...seed,
            reviews: [{ caseId: "att-case-2", reviewedAt: "2026-08-10T15:00:00Z", reviewerName: "Taylor Morgan" }],
          }),
        markReviewed,
      };
      renderVp("en", { api });
      await reviewFirst(t("en", "vp.markReviewed"));
      expect(await screen.findByRole("button", { name: t("en", "vp.reviewing") })).toHaveAttribute("aria-disabled", "true");
      const idleButtons = screen.getAllByRole("button", { name: t("en", "vp.markReviewed") });
      expect(idleButtons.length).toBeGreaterThan(0);
      idleButtons.forEach((button) => expect(button).toHaveAttribute("aria-disabled", "true"));
      fireEvent.click(idleButtons[0]);
      expect(markReviewed).toHaveBeenCalledTimes(1);
      expect(markReviewed).toHaveBeenCalledWith("att-case-1");

      await act(async () => {
        rejectA(rejectWithMemberApiError());
      });
      await expectFailedCaseAAlert("en");

      const retryButtons = screen.getAllByRole("button", { name: t("en", "vp.markReviewed") });
      expect(retryButtons).toHaveLength(2);
      retryButtons.forEach((button) => expect(button).toBeEnabled());
      fireEvent.click(retryButtons[1]);
      fireEvent.click(within(await screen.findByTestId("confirm-action")).getByRole("button", { name: t("en", "vp.markReviewed") }));
      expect(markReviewed).toHaveBeenCalledTimes(2);
      expect(markReviewed).toHaveBeenNthCalledWith(2, "att-case-2");
      expect((await screen.findByText(t("en", "vp.reviewed"))).closest("button")).toBeNull();
      expect(document.querySelector('[data-attention-case="att-case-1"]')?.querySelector("[role='alert']")).toBeNull();
    });
  });

  it("renders the live staff roster with localized role chips", async () => {
    renderVp();
    expect(await screen.findByText("Taylor Morgan")).toBeInTheDocument();
    expect(screen.getByText("Campaign chair")).toBeInTheDocument(); // vp role chip label
    expect(screen.getByText("Campaign lead")).toBeInTheDocument();
  });

  it("surfaces open ballots and surveys as priorities and real events with ICS download", async () => {
    renderVp();
    expect(await screen.findByText("Should we file the representation petition this month?")).toBeInTheDocument();
    expect(screen.getByText("Weekly pulse — mandated overtime")).toBeInTheDocument();
    expect(screen.getByText("Recognition strategy session")).toBeInTheDocument();
    const calendarButtons = screen.getAllByRole("button", { name: "Add to calendar" });
    expect(calendarButtons).toHaveLength(3);
    fireEvent.click(calendarButtons[0]);
    expect(downloadEventIcs).toHaveBeenCalledWith(expect.objectContaining({ id: fallbackData.vpOverview.overview.upcomingEvents[0].id }));
  });

  it("keeps backed empty states honest when trend, priorities, and events are absent", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
    seed.overview.membershipTrend = null;
    seed.overview.turnout = null;
    seed.overview.priorities = [];
    seed.overview.upcomingEvents = [];
    renderVp("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });

    expect(await screen.findByText("No closed vote yet")).toBeInTheDocument();
    expect(screen.getByText("No ballots or surveys to show here.")).toBeInTheDocument();
    expect(screen.getByText("No upcoming meetings scheduled.")).toBeInTheDocument();
    // #8216: an absent trend says so instead of drawing an empty chart.
    expect(document.querySelector(".vp-trend-chart")).toBeNull();
    expect(screen.getByText("There are no workers to show for this campaign, so there is no chart.")).toBeInTheDocument();
  });

  it.each(["en", "es"])("shows an empty Leadership team only after the roster read succeeds (%s)", async (lang) => {
    const first = Promise.withResolvers();
    const retry = Promise.withResolvers();
    const readRoster = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(retry.promise);
    const overview = { ...fallbackData.vpOverview.overview, priorities: [] };
    const client = { rpc: vi.fn((name) => {
      if (name === "get_staff_roster") return readRoster();
      return Promise.resolve({ data: name === "get_vp_overview" ? overview : [], error: null });
    }) };
    renderVp(lang, { api: { loadDesk: () => loadVpOverview(client) } });
    const empty = t(lang, "vp.rosterEmpty");
    expect(screen.queryByText(empty)).not.toBeInTheDocument();
    await act(async () => { first.resolve({ data: null, error: { message: "read failed" } }); });
    const roster = within(document.querySelector("#vp-leadership"));
    expect(roster.queryByText(empty)).not.toBeInTheDocument();
    expect(roster.getByRole("alert")).toHaveTextContent(t(lang, "vp.rosterLoadFailed"));

    fireEvent.click(roster.getByRole("button", { name: t(lang, "app.tryAgain") }));
    expect(roster.queryByText(empty)).not.toBeInTheDocument();
    await act(async () => { retry.resolve({ data: [], error: null }); });
    expect(roster.getByText(empty)).toBeVisible();
    expect(roster.queryByRole("alert")).not.toBeInTheDocument();
    expect(client.rpc.mock.calls.filter(([name]) => name === "get_staff_roster"))
      .toEqual([["get_staff_roster", { p_chapter_only: true }], ["get_staff_roster", { p_chapter_only: true }]]);
  });

  it.each(["en", "es"])("retries unavailable organization surveys before saying priorities are empty (%s)", async (lang) => {
    const api = { loadDesk: vi.fn().mockResolvedValue({ overview: { priorities: [] }, roster: [] }) };
    const retry = Promise.withResolvers();
    const retrySnapshot = vi.fn(() => retry.promise);
    const makeView = (unavailable) => <LanguageProvider lang={lang}>
      <VpView data={{ member: { initials: "TM" }, organizationSurveys: [], organizationSurveysUnavailable: unavailable }}
        api={api} retrySnapshot={retrySnapshot} />
    </LanguageProvider>;
    const view = render(makeView(true));
    const section = (await screen.findByText(t(lang, "vp.prioritiesTitle"))).closest("section");
    const priorities = within(section);
    const empty = t(lang, "vp.prioritiesEmpty");
    expect(priorities.queryByText(empty)).not.toBeInTheDocument();
    expect(priorities.getByRole("alert")).toHaveTextContent(t(lang, "voting.organizationSurveysLoadFailed"));
    fireEvent.click(priorities.getByRole("button", { name: t(lang, "app.tryAgain") }));
    expect(retrySnapshot).toHaveBeenCalledWith("rpc:get_member_engagement_snapshot");
    expect(priorities.queryByText(empty)).not.toBeInTheDocument();
    await act(async () => { retry.resolve(); });

    view.rerender(makeView(false));
    expect(priorities.getByText(empty)).toBeVisible();
    expect(priorities.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps a loaded ballot visible when organization surveys fail", async () => {
    const api = { loadDesk: vi.fn().mockResolvedValue({ overview: { priorities: [{ id: "ballot", kind: "ballot", title: "Chapter election" }] } }) };
    render(<VpView data={{ member: { initials: "TM" }, organizationSurveysUnavailable: true }} api={api} />);
    const ballot = await screen.findByText("Chapter election");
    expect(within(ballot.closest("section")).getByRole("alert")).toHaveTextContent("Organization surveys could not be loaded.");
  });

  // #10025: the Leadership team is the open chapter's, and its line says so.
  it.each([
    ["en", "Leadership team", "Everyone holding a staff role in this campaign right now."],
    ["es", "Equipo de liderazgo", "Quienes tienen un rol de personal en esta campaña ahora mismo."],
  ])("says the Leadership team is this campaign's in %s", async (lang, title, sub) => {
    renderVp(lang);
    const roster = (await screen.findAllByText(title)).map((node) => node.closest("#vp-leadership")).find(Boolean);
    expect(roster).toBeTruthy();
    expect(within(roster).getByText(sub)).toBeInTheDocument();
  });

  it("renders fully in Spanish", async () => {
    renderVp("es");
    expect(await screen.findByText("Panorama de liderazgo")).toBeInTheDocument();
    expect(screen.getByText("Trabajadores de la campaña")).toBeInTheDocument();
    expect(screen.getByText("Equipo de liderazgo")).toBeInTheDocument();
  });

  // E1 card layer. The plane surface is the .plane-card CSS class now, not a
  // spread style object. `{...undefined}` is legal JavaScript, so dropping the
  // export or the className would strip the background, radius and shadow with
  // no error and no lint warning. Anchored on a roster row because the roster
  // is the consumer that has no plane-card ancestor to mask a regression.
  it("keeps the .plane-card surface on the roster and the plane sections", async () => {
    renderVp();
    const rosterRow = await screen.findByText("Taylor Morgan");
    expect(rosterRow.closest(".plane-card")).not.toBeNull();
    // Trend, attention, priorities and the agenda cards are plane surfaces too.
    expect(document.querySelectorAll(".plane-card").length).toBeGreaterThan(1);
  });

  it("reads a desk that omits priorities and an attention case with no member name", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
    delete seed.overview.priorities;
    const [first] = seed.overview.attention;
    seed.overview.attention = [{ id: first.id, reference: first.reference, step: first.step, deadline: first.deadline }];
    renderVp("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect(await screen.findByText("No ballots or surveys to show here.")).toBeInTheDocument();
    const row = document.querySelector(`[data-attention-case="${first.id}"]`);
    expect(row).not.toBeNull();
    expect(row.textContent).toContain(first.reference);
  });

  // #14656: the overdue list is the count and case
  // references only. A row says what the reference is and who to ask, and a
  // title or member name an older server still sends is never shown.
  it.each([
    ["en", "Issue reference", "Issues past deadline: 9", "This list holds only the earliest deadlines, reviewed or not. Listed: 1. Not listed: 8. Ask a campaign lead about the other issues.", "For the issue’s details, ask its campaign lead or the committee member assigned to it."],
    ["es", "Referencia del asunto", "Asuntos con el plazo vencido: 9", "Esta lista solo tiene los asuntos con el plazo más antiguo, revisados o no. En la lista: 1. Fuera de la lista: 8. Pregunta por los demás asuntos a quien sea líder de campaña.", "Para conocer los detalles del asunto, pregunta a su líder de campaña o al miembro del comité que lo tiene asignado."],
  ])("names overdue cases by reference with the full count and who to ask in %s", async (lang, reference, count, shown, ask) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
    const [first] = seed.overview.attention;
    seed.overview.attention = [{ ...first, title: "Private case topic", memberName: "Private Member Name" }];
    seed.overview.attentionTotal = 9;
    renderVp(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed), markReviewed: vi.fn() } });
    expect(await screen.findByText(`${reference} ${first.reference}`)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: count })).toBeInTheDocument();
    expect(screen.getByText(shown)).toBeInTheDocument();
    const row = document.querySelector(`[data-attention-case="${first.id}"]`);
    expect(row.querySelector(".vp-attention-row__ask")).toHaveTextContent(ask);
    const card = document.querySelector(".vp-attention-card");
    expect(card.textContent).not.toContain("Private case topic");
    expect(card.textContent).not.toContain("Private Member Name");
  });

  it("counts the listed rows when the overview sends no total", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
    delete seed.overview.attentionTotal;
    renderVp("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed), markReviewed: vi.fn() } });
    expect(await screen.findByRole("heading", { name: `Issues past deadline: ${seed.overview.attention.length}` })).toBeInTheDocument();
    expect(document.querySelector(".vp-attention-card__more")).toBeNull();
  });

  // BUG-UG-PRESIDENT-MEMBERSHIP-TREND-CANNOT-SHOW-A-LOSS-20261224
  // (#15818): the series counts today's members by the year they joined, so a
  // member who leaves drops out of every past year. The page never compares
  // two columns as growth and says who is not counted.
  it.each([
    ["en", "Workers today: 1,162. Joined in 2026: 12.", /have left are not counted in any year/u, /\bgrow(?:n|th|ing)?\b|\+\s?12|since 2025/iu],
    ["es", "Trabajadores hoy: 1.162. Ingresaron en 2026: 12.", /ya se fueron no se cuentan en ningún año/u, /creci|\+\s?12|desde 2025/iu],
  ])("says the membership trend shows today's members, never a gain since last year (%s)", async (lang, sentence, notCounted, growth) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
    seed.overview.membershipTrend = [{ year: 2024, count: 1140 }, { year: 2025, count: 1150 }, { year: 2026, count: 1162 }];
    renderVp(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    const section = document.querySelector("#vp-trend");
    expect(section).toHaveTextContent(notCounted);
    expect(section.textContent).not.toMatch(growth);
    expect(section.querySelector('[role="img"]').getAttribute("aria-label")).toContain(t(lang, "vp.trendChartLabel", { series: "" }).trim());
    for (const key of ["pageExplainer.vpTrend.purpose", "pageExplainer.vpTrend.membershipTrend.what", "pageExplainer.vpTrend.currentYear.what"]) {
      expect(t(lang, key), key).not.toBe(key);
      expect(t(lang, key), key).not.toMatch(growth);
      expect(t(lang, key), key).toMatch(lang === "es" ? /trabajadores de hoy/iu : /today's/iu);
    }
  });

  // BUG-UG-PRESIDENT-OVERDUE-LIST-STOPS-AT-SIX-20261224 (#15823).
  describe("the whole overdue list", () => {
    const row = (index, reviewed = false) => ({ id: `case-${index}`, reference: `GR-${index}`, step: "Step 1", deadline: "2026-12-19", reviewed });
    const deskOf = (queue, reviews = []) => ({ overview: { activeGrievances: 9, attention: [1, 2, 3, 4, 5, 6].map((index) => row(index)), attentionQueue: queue, attentionTotal: queue.length }, reviews });
    const listed = () => [...document.querySelectorAll("[data-attention-case]")].map((node) => node.dataset.attentionCase);

    it.each(["en", "es"])("reaches the seventh and eighth case once the first six are reviewed (%s)", async (lang) => {
      const queue = [row(7), row(8), ...[1, 2, 3, 4, 5, 6].map((index) => row(index, true))];
      try {
        renderVpPages("/m/vp/attention", { loadDesk: vi.fn(async () => deskOf(queue)), markReviewed: vi.fn() }, lang);
        await screen.findByRole("heading", { name: t(lang, "vp.attentionCount", { count: 8 }) });
        expect(listed()).toEqual(["case-7", "case-8", "case-1", "case-2", "case-3", "case-4"]);
        expect(screen.getAllByRole("button", { name: t(lang, "vp.markReviewed") })).toHaveLength(2);
        expect(screen.getByText(t(lang, "vp.attentionToReview", { count: 2 }))).toBeVisible();
        const pager = screen.getByRole("navigation", { name: t(lang, "vp.attentionPages") });
        fireEvent.click(within(pager).getByRole("button", { name: t(lang, "workspace.next") }));
        expect(listed()).toEqual(["case-5", "case-6"]);
        // Reviewed by someone whose name is no longer readable: still a chip.
        expect(screen.queryByRole("button", { name: t(lang, "vp.markReviewed") })).toBeNull();
        expect(screen.getAllByText(t(lang, "vp.reviewed"))).toHaveLength(2);
      } finally {
        window.history.replaceState({}, "", "/");
      }
    });

    it("shows more of the list where the desk has no separate pages", async () => {
      const queue = Array.from({ length: 8 }, (_, index) => row(index + 1));
      renderVp("en", { api: { loadDesk: vi.fn(async () => deskOf(queue)), markReviewed: vi.fn() } });
      fireEvent.click(await screen.findByRole("button", { name: t("en", "coordinator.showMore", { count: 2 }) }));
      expect(listed()).toHaveLength(8);
    });

    it.each([
      ["en", /^Last reviewed .*2026.*A deadline of this issue has passed, or was added or changed, since then\.$/],
      ["es", /^Última revisión: .*2026.*Desde entonces venció, se agregó o cambió un plazo de este asunto\.$/],
    ])("asks for a new review when another deadline has passed since the last one (%s)", async (lang, since) => {
      const review = (index) => ({ caseId: `case-${index}`, reviewerName: "Fictional Reviewer", reviewedAt: "2026-12-10T15:00:00Z" });
      renderVp(lang, { api: { loadDesk: vi.fn(async () => deskOf([row(1), row(2, true)], [review(1), review(2)])), markReviewed: vi.fn() } });
      const card = (index) => within(document.querySelector(`[data-attention-case="case-${index}"]`));
      expect(await screen.findByText(since)).toBeVisible();
      expect(card(1).getByText(since)).toBeVisible();
      expect(card(1).getByRole("button", { name: t(lang, "vp.markReviewed") })).toBeEnabled();
      expect(card(1).queryByText(/Fictional Reviewer/)).toBeNull();
      expect(card(2).getByText(/Fictional Reviewer/)).toBeVisible();
      expect(card(2).queryByRole("button")).toBeNull();
    });

    // #16232: a renewed review leaves the earlier one in President reviews.
    it.each(["en", "es"])("lists every review of a case, and names the newest on its row (%s)", async (lang) => {
      const reviews = [
        { caseId: "case-1", caseReference: "GR-1", caseStep: "Step 1", reviewerName: "Newer Reviewer", reviewedAt: "2026-12-20T15:00:00Z" },
        { caseId: "case-1", caseReference: "GR-1", caseStep: "Step 1", reviewerName: "Earlier Reviewer", reviewedAt: "2026-12-01T15:00:00Z" },
      ];
      const errors = vi.spyOn(console, "error");
      renderVp(lang, { api: { loadDesk: vi.fn(async () => deskOf([row(1, true)], reviews)) } });
      const history = within(await screen.findByRole("region", { name: t(lang, "admin.leadershipReviewsTitle") }));
      expect(history.getAllByText(/(Newer|Earlier) Reviewer/).map((node) => node.textContent.match(/(Newer|Earlier) Reviewer/)[0])).toEqual(["Newer Reviewer", "Earlier Reviewer"]);
      const card = within(document.querySelector('[data-attention-case="case-1"]'));
      expect(card.getByText(/Newer Reviewer/)).toBeVisible();
      expect(card.queryByText(/Earlier Reviewer/)).toBeNull();
      expect(errors.mock.calls.filter(([message]) => /same key/.test(String(message)))).toEqual([]);
      errors.mockRestore();
    });

    // #16420: a deleted reviewer's newer review shows the name unavailable
    // fallback and never lets an older review stand in on the overdue row.
    it.each(["en", "es"])("shows the name unavailable label when the newest reviewer is null instead of falling back to an older review (%s)", async (lang) => {
      const reviews = [
        { caseId: "case-1", caseReference: "GR-1", caseStep: "Step 1", reviewedBy: null, reviewerName: null, reviewedAt: "2026-12-20T15:00:00Z" },
        { caseId: "case-1", caseReference: "GR-1", caseStep: "Step 1", reviewedBy: "vp-1", reviewerName: "Earlier Reviewer", reviewedAt: "2026-12-01T15:00:00Z" },
      ];
      renderVp(lang, { api: { loadDesk: vi.fn(async () => deskOf([row(1, true)], reviews)) } });
      const unavailable = t(lang, "admin.leadershipReviewNameUnavailable");
      const history = within(await screen.findByRole("region", { name: t(lang, "admin.leadershipReviewsTitle") }));
      expect(history.getByText(new RegExp(unavailable))).toBeVisible();
      expect(history.getByText(/Earlier Reviewer/)).toBeVisible();
      const card = within(document.querySelector('[data-attention-case="case-1"]'));
      expect(card.getByText(new RegExp(unavailable))).toBeVisible();
      expect(card.queryByText(/Earlier Reviewer/)).toBeNull();
    });

    it.each(["en", "es"])("says the reviews could not be loaded, and reads again on Try again (%s)", async (lang) => {
      const loadDesk = vi.fn()
        .mockResolvedValueOnce({ ...deskOf([row(1)]), reviewsUnavailable: true })
        .mockResolvedValue(deskOf([row(1, true)], [{ caseId: "case-1", caseReference: "GR-1", caseStep: "Step 1", reviewerName: "Newer Reviewer", reviewedAt: "2026-12-20T15:00:00Z" }]));
      renderVp(lang, { api: { loadDesk } });
      const history = within(await screen.findByRole("region", { name: t(lang, "admin.leadershipReviewsTitle") }));
      expect(history.getByRole("alert")).toHaveTextContent(t(lang, "admin.leadershipReviewsUnavailable"));
      fireEvent.click(history.getByRole("button", { name: t(lang, "app.tryAgain") }));
      expect((await screen.findAllByText(/Newer Reviewer/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(t(lang, "admin.leadershipReviewsUnavailable"))).toBeNull();
    });

    it("says every case is reviewed when none is left", async () => {
      renderVp("en", { api: { loadDesk: vi.fn(async () => deskOf([row(1, true), row(2, true)])) } });
      expect(await screen.findByText(t("en", "vp.attentionAllReviewed"))).toBeVisible();
    });

    it("says which review was saved and moves focus to the card when its button is gone", async () => {
      enableFocusFixup();
      const before = Array.from({ length: 8 }, (_, index) => row(index + 1));
      const after = [...before.slice(1), row(1, true)];
      const api = { loadDesk: vi.fn().mockResolvedValueOnce(deskOf(before)).mockResolvedValue(deskOf(after)), markReviewed: vi.fn(async () => ({ caseId: "case-1" })) };
      renderVp("en", { api });
      const button = (await screen.findAllByRole("button", { name: "Mark reviewed" }))[0];
      button.focus();
      fireEvent.click(button);
      fireEvent.click(within(await screen.findByTestId("confirm-action")).getByRole("button", { name: "Mark reviewed" }));
      const saved = await screen.findByText("Issue GR-1 is marked reviewed.");
      expect(saved).toHaveAttribute("aria-live", "polite");
      expect(api.markReviewed).toHaveBeenCalledWith("case-1");
      expect(listed()).toEqual(["case-2", "case-3", "case-4", "case-5", "case-6", "case-7"]);
      await act(async () => { await afterRenderingUpdate(); });
      expect(screen.getByRole("heading", { name: "Issues past deadline: 8" })).toHaveFocus();
    });
  });

  it("shows the calm empty state when nothing is overdue", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.vpOverview));
    seed.overview.attention = [];
    renderVp("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect(await screen.findByText("No issue is past its own date. Deadlines of single steps are not counted here yet.")).toBeInTheDocument();
  });
});

describe("staff switcher", () => {
  it("renders one chip per granted real plane plus Member, and navigates", () => {
    const onNavigate = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StaffSwitcher roles={["coordinator"]} activeView="today" onNavigate={onNavigate} />
      </LanguageProvider>,
    );
    expect(screen.getByRole("button", { name: "Worker" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Committee" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Campaign lead" }));
    expect(onNavigate).toHaveBeenCalledWith("coordinator", "/m/coordinator");
  });

  it("renders nothing for plain members", () => {
    const { container } = render(
      <LanguageProvider lang="en">
        <StaffSwitcher roles={[]} activeView="today" onNavigate={vi.fn()} />
      </LanguageProvider>,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows advisor and admin chips now those planes are real (PR4b)", () => {
    render(
      <LanguageProvider lang="en">
        <StaffSwitcher roles={["admin", "advisor"]} activeView="today" onNavigate={vi.fn()} />
      </LanguageProvider>,
    );
    expect(screen.getByRole("button", { name: "Advisor" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Admin" })).toBeInTheDocument();
  });
});

// Record 8435 (and #8903): Mark reviewed keeps focus while the
// review is saved, and the review lock refuses a second save in the same tick.
describe("vp view while a review is saved", () => {
  it("returns focus to Mark reviewed, which stays focused and pending while the review is saved", async () => {
    enableFocusFixup();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const markReviewed = vi.fn(async () => { await held; return { caseId: "att-case-1" }; });
    renderVp("en", { api: { loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.vpOverview))), markReviewed } });
    const row = (await screen.findAllByRole("button", { name: t("en", "vp.markReviewed") }))[0];
    row.focus();
    fireEvent.click(row);
    const dialog = await screen.findByTestId("confirm-action");
    fireEvent.click(within(dialog).getByRole("button", { name: t("en", "vp.markReviewed") }));
    await act(async () => { await afterRenderingUpdate(); });
    expect(markReviewed).toHaveBeenCalledTimes(1);
    expect(row).toHaveTextContent(t("en", "vp.reviewing"));
    expect(row).toHaveAttribute("aria-disabled", "true");
    expect(row).toBeEnabled();
    expect(row).toHaveFocus();
    fireEvent.click(row);
    expect(screen.queryByTestId("confirm-action")).not.toBeInTheDocument();
    await act(async () => { release(); });
    expect(markReviewed).toHaveBeenCalledTimes(1);
  });

  it("saves one review when the confirmation is activated twice in one tick", async () => {
    const markReviewed = vi.fn(async () => ({ caseId: "att-case-1" }));
    renderVp("en", { api: { loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.vpOverview))), markReviewed } });
    fireEvent.click((await screen.findAllByRole("button", { name: t("en", "vp.markReviewed") }))[0]);
    const confirm = within(await screen.findByTestId("confirm-action")).getByRole("button", { name: t("en", "vp.markReviewed") });
    await expectOneWriteFromOneTick(markReviewed, [() => fireEvent.click(confirm), () => fireEvent.click(confirm)]);
  });
});

