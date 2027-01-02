import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VpView } from "../src/views/VpView.jsx";
import { CampaignsView } from "../src/views/CampaignsView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SHELL_LOAD_DEADLINE_MS } from "../src/lib/loadDeadline.js";
import { loadVpPriorityTitles } from "../src/lib/vpPriorityTitles.js";

const loaded = { overview: { priorities: [{ id: "p1", kind: "pulse", title: "Safety priorities" }] }, roster: [] };
function setup(api, lang = "en", organizationSurveys = []) {
  window.history.replaceState({}, "", "/m/vp/priorities");
  return render(<LanguageProvider lang={lang}><WorkspacePages view="vp" hat="vp" location="/m/vp/priorities" navigate={vi.fn()}>
    <VpView data={{ member: { initials: "TM" }, organizationSurveys }} api={api} />
  </WorkspacePages></LanguageProvider>);
}
afterEach(() => { vi.useRealTimers(); window.history.replaceState({}, "", "/"); });

describe("/m/vp/priorities authoring", () => {
  it("uses the reader's language for matched ballot and Pulse titles without changing the desk list", async () => {
    const priorities = [
      { id: "schedule", kind: "ballot", title: "Shift ballot" },
      { id: "survey", kind: "survey", title: "Overtime check-in" },
      { id: "untranslated", kind: "ballot", title: "Leave ballot" },
      { id: "wrong-kind", kind: "ballot", title: "campaign ballot" },
    ];
    const ballots = vi.fn().mockResolvedValue({ data: [{ id: "schedule", title_es: "Votación de turnos" },
      { id: "untranslated", title_es: "  " }, { id: "unrelated", title_es: "No se muestra" }] });
    const surveys = vi.fn().mockResolvedValue({ data: [{ id: "survey", title_es: "Consulta sobre horas extra" },
      { id: "wrong-kind", title_es: "Tipo incorrecto" }] });
    const client = { from: (table) => ({ select: (columns) => {
      expect(columns).toBe("id,title_es,closes_at");
      return { in: table === "member_ballots" ? ballots : surveys };
    } }) };
    const api = {
      loadDesk: vi.fn().mockResolvedValue({ overview: { priorities } }),
      loadPriorityTitles: (rows) => loadVpPriorityTitles(client, rows),
    };
    const navigate = vi.fn();
    window.history.replaceState({}, "", "/m/vp/priorities");
    const view = lang => <LanguageProvider lang={lang}><WorkspacePages view="vp" hat="vp" location="/m/vp/priorities" navigate={navigate}>
      <VpView data={{ member: { initials: "TM" } }} api={api} />
    </WorkspacePages></LanguageProvider>;
    const { rerender, container } = render(view("en"));
    const titles = () => [...container.querySelectorAll("#vp-priorities strong")].map(item => item.textContent);
    await screen.findByText("Shift ballot");
    expect(titles()).toEqual(["Shift ballot", "Overtime check-in", "Leave ballot", "campaign ballot"]);
    rerender(view("es"));
    await screen.findByText("Votación de turnos");
    expect(titles()).toEqual(["Votación de turnos", "Consulta sobre horas extra", "Leave ballot", "campaign ballot"]);
    rerender(view("en"));
    expect(titles()).toEqual(["Shift ballot", "Overtime check-in", "Leave ballot", "campaign ballot"]);
    expect(api.loadDesk).toHaveBeenCalledOnce();
    expect(ballots.mock.calls).toEqual([["id", ["schedule", "untranslated", "wrong-kind"]]]);
    expect(surveys.mock.calls).toEqual([["id", ["survey"]]]);
  });

  // #12882:
  // each row also says when it closes, from the same optional read
  // as the Spanish title, and an organization survey from its own closing time.
  it.each([
    ["en", "Closes Dec 18, 2026, 5:00 PM EST", "Closes Dec 31, 2026, 11:59 PM EST"],
    ["es", "Cierra 18 dic 2026, 5:00 p. m. EST", "Cierra 31 dic 2026, 11:59 p. m. EST"],
  ])("shows each priority row's closing date in %s", async (lang, ballotCloses, surveyCloses) => {
    // The survey is listed only while it is open, so the clock stands before its close.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T17:00:00Z") });
    const priorities = [
      { id: "ratify", kind: "ballot", title: "Ratification vote" },
      { id: "pulse", kind: "survey", title: "Weekly pulse" },
    ];
    const client = { from: (table) => ({ select: () => ({ in: vi.fn().mockResolvedValue({ data: table === "member_ballots"
      ? [{ id: "ratify", title_es: null, closes_at: "2026-12-18T22:00:00Z" }]
      : [{ id: "pulse", title_es: null, closes_at: null }] }) }) }) };
    const api = { loadDesk: vi.fn().mockResolvedValue({ overview: { priorities } }), loadPriorityTitles: (rows) => loadVpPriorityTitles(client, rows) };
    setup(api, lang, [{ id: "org-survey", title: "Quarterly check-in", closesAt: "2027-01-01T04:59:00Z", answered: false }]);
    const row = (title) => screen.getByText(title).closest(".vp-priority-row");
    await waitFor(() => expect(row("Ratification vote")).toHaveTextContent(ballotCloses));
    expect(row("Quarterly check-in")).toHaveTextContent(surveyCloses);
    // A row whose closing date is not known shows no date, never a guess.
    expect(row("Weekly pulse").querySelector(".vp-priority-row__closes")).toBeNull();
  });

  // Standards 2.5: the closing date is in the person's own zone, not always Eastern.
  it("shows the closing date in the member's own zone", async () => {
    const priorities = [{ id: "ratify", kind: "ballot", title: "Ratification vote" }];
    const client = { from: () => ({ select: () => ({ in: vi.fn().mockResolvedValue({ data: [{ id: "ratify", title_es: null, closes_at: "2026-12-18T22:00:00Z" }] }) }) }) };
    const api = { loadDesk: vi.fn().mockResolvedValue({ overview: { priorities } }), loadPriorityTitles: (rows) => loadVpPriorityTitles(client, rows) };
    window.history.replaceState({}, "", "/m/vp/priorities");
    render(<LanguageProvider lang="en"><WorkspacePages view="vp" hat="vp" location="/m/vp/priorities" navigate={vi.fn()}>
      <VpView data={{ member: { initials: "TM", timeZone: "America/Los_Angeles" } }} api={api} />
    </WorkspacePages></LanguageProvider>);
    const row = await screen.findByText("Ratification vote");
    await waitFor(() => expect(row.closest(".vp-priority-row")).toHaveTextContent("Closes Dec 18, 2026, 2:00 PM PST"));
  });

  it("shows the rows without closing dates when that read fails", async () => {
    const desk = { overview: { priorities: [{ id: "b1", kind: "ballot", title: "Authorized ballot" }] } };
    setup({ loadDesk: vi.fn().mockResolvedValue(desk), loadPriorityTitles: vi.fn().mockRejectedValue(new Error("read failed")) }, "en");
    const title = await screen.findByText("Authorized ballot");
    expect(title.closest(".vp-priority-row").querySelector(".vp-priority-row__closes")).toBeNull();
  });

  it("keeps the original title when the Spanish title read fails", async () => {
    const loadPriorityTitles = vi.fn().mockRejectedValue(new Error("translation read failed"));
    const desk = { overview: { priorities: [{ id: "b1", kind: "ballot", title: "Authorized ballot" }] } };
    setup({ loadDesk: vi.fn().mockResolvedValue(desk), loadPriorityTitles }, "es");
    expect(await screen.findByText("Authorized ballot")).toBeVisible();
    expect(loadPriorityTitles).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Pulse", "Organization survey", "Open Campaigns", "Open", "This overview can include ballots and pulses from your campaign and the whole organization, plus organization surveys you can see. Campaigns lists the ballots and pulses you can manage."],
    ["es", "Encuesta rápida", "Encuesta de la organización", "Abrir Campañas", "Abiertas", "Este resumen puede incluir votaciones y encuestas rápidas de tu campaña y de toda la organización, además de encuestas de la organización que puedes ver. En Campañas ves las votaciones y las encuestas rápidas que puedes administrar."],
  ])("distinguishes visible priorities from the Campaigns management list in %s (#9533)", async (lang, pulse, survey, action, open, scope) => {
    const desk = { overview: { priorities: [
      { id: "org-ballot", title: "Member program ballot", kind: "ballot" },
      { id: "chapter-pulse", title: "Chapter scheduling check-in", kind: "survey" },
    ] } };
    const priorities = setup({ loadDesk: vi.fn().mockResolvedValue(desk) }, lang, [
      { id: "org-survey", title: "Organization staffing survey", answered: false },
    ]);
    expect(await screen.findByText("Member program ballot")).toBeVisible();
    expect(within(screen.getByText("Chapter scheduling check-in").parentElement).getByText(pulse)).toBeVisible();
    const surveyRow = within(screen.getByText("Organization staffing survey").parentElement);
    expect(surveyRow.getByText(survey)).toBeVisible();
    expect(surveyRow.queryByText(pulse)).not.toBeInTheDocument();
    expect(screen.getByText(scope)).toBeVisible();
    expect(screen.getByRole("link", { name: action })).toHaveAttribute("href", "/m/campaigns");

    priorities.unmount();
    const api = { load: vi.fn().mockResolvedValue({ campaigns: [], chapterId: "chapter", canManageUnion: false, canManageChapter: true }) };
    render(<LanguageProvider lang={lang}><CampaignsView api={api} /></LanguageProvider>);
    expect(await screen.findByRole("button", { name: new RegExp(`^${open} 0$`, "i") })).toBeVisible();
    expect(screen.queryByText("Organization staffing survey")).not.toBeInTheDocument();
    expect(screen.queryByText("Member program ballot")).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Safety priorities", loaded, "Open Campaigns"],
    ["es", "Safety priorities", loaded, "Abrir Campañas"],
    ["en", "No ballots or surveys to show here.", { overview: { priorities: [] }, roster: [] }, "Open Campaigns"],
    ["es", "Aquí no hay votaciones ni encuestas para mostrar.", { overview: { priorities: [] }, roster: [] }, "Abrir Campañas"],
  ])("links to Campaigns in %s when the overview shows %s", async (lang, expected, desk, action) => {
    setup({ loadDesk: vi.fn().mockResolvedValue(desk) }, lang);
    expect(await screen.findByText(expected)).toBeVisible();
    expect(screen.getByRole("link", { name: action })).toHaveAttribute("href", "/m/campaigns");
  });
});

describe("/m/vp/priorities request recovery", () => {
  it.each(["en", "es"])("announces a rejected priorities request and retries successfully (%s)", async (lang) => {
    const api = { loadDesk: vi.fn().mockRejectedValueOnce(new Error("private backend detail")).mockResolvedValueOnce(loaded) };
    setup(api, lang);
    expect(await screen.findByRole("alert")).toHaveTextContent(lang === "en" ? "Load failed" : "Error al cargar");
    expect(document.body).not.toHaveTextContent("private backend detail");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Try again" : "Reintentar" }));
    expect(await screen.findByText("Safety priorities")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(api.loadDesk).toHaveBeenCalledTimes(2);
  });

  it("times out a hung request, recovers on retry, and ignores the old request's late response", async () => {
    vi.useFakeTimers();
    let finishOld;
    const api = { loadDesk: vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; })).mockResolvedValueOnce(loaded) };
    setup(api);
    expect(screen.getByRole("status")).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(SHELL_LOAD_DEADLINE_MS));
    expect(screen.getByRole("alert")).toHaveTextContent("Load failed");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
    expect(screen.getByText("Safety priorities")).toBeInTheDocument();
    await act(async () => finishOld({ overview: { priorities: [] }, roster: [] }));
    expect(screen.getByText("Safety priorities")).toBeInTheDocument();
  });
});
