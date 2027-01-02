// REQ-UG-PRESIDENT-TRENDS-CHAPTER-HISTORY-PHONE-RESOURCES-20261218
// (#14680, part b): the President desk's cases, votes and members by week,
// month or year on the website. The page keeps what it showed before while a
// database has no get_vp_desk_trends (PGRST202, 42883 or a bare 404), and any
// other failure says so with Try again.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VpView } from "../src/views/VpView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { demoDeskTrends } from "../src/components/staffDesk/demoDeskTrends.js";
import { loadDeskTrends, MemberApiError } from "../src/lib/memberApi.js";

const overview = { memberCount: 40, activeGrievances: 3, membershipTrend: [{ year: 2025, count: 30 }, { year: 2026, count: 40 }], attention: [], priorities: [], upcomingEvents: [] };
const words = {
  en: { title: "Issues, votes and workers over time", figures: ["Open issues", "Resolved issues", "Votes cast", "Workers who joined", "Workers who left"], retry: "Try again", failed: "This figure could not be loaded.", unavailable: "History unavailable", hidden: "Hidden", week: "Week" },
  es: { title: "Asuntos, votos y trabajadores a lo largo del tiempo", figures: ["Asuntos abiertos", "Asuntos resueltos", "Votos emitidos", "Trabajadores que ingresaron", "Trabajadores que se fueron"], retry: "Reintentar", failed: "No se pudo cargar esta cifra.", unavailable: "Historial no disponible", hidden: "Oculto", week: "Semana" },
};
async function show(loadTrends, lang = "en") {
  const api = { loadDesk: vi.fn(async () => ({ overview, roster: [], reviews: [] })), markReviewed: vi.fn(), ...(loadTrends ? { loadTrends } : {}) };
  await act(async () => {
    render(<LanguageProvider lang={lang}><VpView data={{ member: { initials: "TM" }, roles: [] }} api={api} /></LanguageProvider>);
  });
  await screen.findByText("40", { selector: ".vp-trend-chart strong, .vp-trend-chart strong *" });
}
const failure = (code) => new MemberApiError("Desk figures", { code, message: "no" });
const section = () => document.querySelector(".vp-period-trends");
afterEach(cleanup);

describe("the President's period figures (#14680)", () => {
  it.each(["en", "es"])("draws the five figures under the join-year chart, and reads again for a new unit, in %s", async (lang) => {
    const w = words[lang];
    const loadTrends = vi.fn(async (unit) => demoDeskTrends("vp", unit));
    await show(loadTrends, lang);
    await screen.findByRole("heading", { level: 2, name: w.title });
    await waitFor(() => expect(section().querySelectorAll(".ug-desk-tile__value")).toHaveLength(5));
    expect([...section().querySelectorAll(".ug-desk-tile__label")].map((node) => node.textContent)).toEqual(w.figures);
    expect(loadTrends.mock.calls).toEqual([["month"]]);
    const chart = document.querySelector(".vp-trend-card");
    expect(chart.compareDocumentPosition(section()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(section()).getByRole("button", { name: w.week }));
    await waitFor(() => expect(loadTrends).toHaveBeenLastCalledWith("week"));
  });

  it("says Hidden or History unavailable with the reason, never 0", async () => {
    const payload = demoDeskTrends("vp");
    payload.figures.votesCast = { ...payload.figures.votesCast, history: Array(12).fill(null), reasons: Array(12).fill("small_group") };
    payload.figures.membersLeft = { ...payload.figures.membersLeft, history: Array(12).fill(null), reasons: Array(12).fill("history_unavailable") };
    await show(async () => payload);
    const tile = async (label) => (await within(section()).findAllByText(label))[0].closest(".ug-desk-tile");
    await waitFor(() => expect(section().querySelectorAll(".ug-desk-tile__value")).toHaveLength(5));
    expect((await tile("Votes cast")).textContent).toContain(`${words.en.hidden}Hidden to protect a small group.`);
    expect((await tile("Workers who left")).textContent).toContain(words.en.unavailable);
    expect(section().textContent).toContain("when the records cannot show everyone who joined or left");
  });

  // #15611: once deleted accounts are counted, a later month has its figure
  // again beside the earlier ones that stay unavailable.
  it.each(["en", "es"])("shows who left in a month that is counted, after months that are not, in %s", async (lang) => {
    const w = words[lang];
    const payload = demoDeskTrends("vp");
    payload.figures.membersLeft = { ...payload.figures.membersLeft, history: [...Array(11).fill(null), 26], reasons: [...Array(11).fill("history_unavailable"), null] };
    await show(async () => payload, lang);
    await waitFor(() => expect(section().querySelectorAll(".ug-desk-tile__value")).toHaveLength(5));
    const tile = within(section()).getAllByText(w.figures[4])[0].closest(".ug-desk-tile");
    expect(tile.querySelector(".ug-desk-tile__value").textContent).toBe("26");
    expect(tile.textContent).not.toContain(w.unavailable);
  });

  it.each(["PGRST202", "42883"])("shows the page as it was while the read is not in the database (%s)", async (code) => {
    const alerts = [];
    const watch = new MutationObserver(() => alerts.push(...document.querySelectorAll('[role="alert"]')));
    watch.observe(document.body, { childList: true, subtree: true });
    const loadTrends = vi.fn(async () => { throw failure(code); });
    await show(loadTrends);
    await waitFor(() => expect(section()).toBeNull());
    watch.disconnect();
    expect(loadTrends).toHaveBeenCalledTimes(1);
    expect(alerts).toEqual([]);
    expect(screen.queryByRole("button", { name: words.en.retry })).toBeNull();
    expect(screen.queryByText(words.en.title)).toBeNull();
    expect(document.querySelector(".vp-trend-chart")).toBeTruthy();
  });

  it.each(["en", "es"])("says any other failure and reads again on Try again, in %s", async (lang) => {
    const w = words[lang];
    const loadTrends = vi.fn().mockRejectedValueOnce(failure("42501")).mockImplementation(async (unit) => demoDeskTrends("vp", unit));
    await show(loadTrends, lang);
    expect((await screen.findAllByText(w.failed)).length).toBe(5);
    fireEvent.click(within(section()).getAllByRole("button", { name: w.retry })[0]);
    await waitFor(() => expect(section().querySelectorAll(".ug-desk-tile__value")).toHaveLength(5));
    expect(screen.queryByText(w.failed)).toBeNull();
  });

  it.each([["/m/vp", 0], ["/m/vp/trend", 1]])("reads only on the Membership trend page (%s)", async (path, reads) => {
    window.history.pushState({}, "", path);
    const loadTrends = vi.fn(async (unit) => demoDeskTrends("vp", unit));
    const api = { loadDesk: vi.fn(async () => ({ overview, roster: [], reviews: [] })), loadTrends };
    await act(async () => {
      render(<LanguageProvider lang="en"><WorkspacePages view="vp" hat="vp" location={window.location.href} navigate={vi.fn()}>
        <VpView data={{ member: { initials: "TM" }, roles: [] }} api={api} />
      </WorkspacePages></LanguageProvider>);
    });
    await waitFor(() => expect(document.querySelector(reads ? ".vp-trend-chart" : ".pkpi")).toBeTruthy());
    expect(loadTrends).toHaveBeenCalledTimes(reads);
    window.history.pushState({}, "", "/");
  });
});

describe("loadDeskTrends for the President", () => {
  it("asks get_vp_desk_trends for the unit only", async () => {
    const rpc = vi.fn(async () => ({ data: { unit: "year" }, error: null }));
    expect(await loadDeskTrends({ rpc }, "vp", "year")).toEqual({ unit: "year" });
    expect(rpc.mock.calls).toEqual([["get_vp_desk_trends", { p_unit: "year" }]]);
  });

  it("reads a bare 404 as a function this database does not have, and keeps any other code", async () => {
    await expect(loadDeskTrends({ rpc: async () => ({ data: null, error: { message: "Not Found" }, status: 404 }) }, "vp")).rejects.toMatchObject({ code: "PGRST202" });
    await expect(loadDeskTrends({ rpc: async () => ({ data: null, error: { code: "42501", message: "no" }, status: 403 }) }, "vp")).rejects.toMatchObject({ code: "42501" });
  });
});
