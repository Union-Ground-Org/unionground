import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { AdvisorView } from "../src/views/AdvisorView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { demoDeskTrends } from "../src/components/staffDesk/demoDeskTrends.js";

// Record #13252: the desk's figures come from its period read.
const trends = (unit) => Promise.resolve(demoDeskTrends("advisor", unit));

function renderAdvisor(lang = "en", overrides = {}) {
  const api = overrides.api || { loadDesk: vi.fn().mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.advisorDesk))), loadTrends: vi.fn(trends) };
  render(
    <LanguageProvider lang={lang}>
      <AdvisorView data={{ member: { initials: "CL" }, roles: overrides.roles || [] }} api={api} onProfile={overrides.onProfile} />
    </LanguageProvider>,
  );
  return api;
}

describe("advisor view", () => {
  // Record #13252: the Advisor desk's figures come from its period read with a
  // Week, Month and Year switch, and members covered and the steward count are
  // today's only: no earlier period can be proved (#13918), so the
  // tile says the earlier period is not on record instead of a change.
  it.each([
    ["en", "Show by", "Week", "Active committee members", "The earlier period is not on record, so there is no change to show"],
    ["es", "Mostrar por", "Semana", "Miembros del comité en activo", "El periodo anterior no consta en los registros, así que no hay cambio que mostrar"],
  ])("switches the Advisor figures by period and shows no earlier steward count in %s", async (lang, legend, week, stewards, unavailable) => {
    const api = renderAdvisor(lang);
    const tile = await screen.findByRole("article", { name: stewards });
    await waitFor(() => expect(tile).toHaveTextContent("41"));
    expect(within(tile).getByText(unavailable)).toBeVisible();
    expect(api.loadTrends).toHaveBeenCalledWith("month");
    fireEvent.click(within(screen.getByRole("group", { name: legend })).getByRole("button", { name: week }));
    await waitFor(() => expect(api.loadTrends).toHaveBeenCalledWith("week"));
    await waitFor(() => expect(within(screen.getByRole("article", { name: stewards })).getByText(unavailable)).toBeVisible());
  });

  it.each([
    ["en", "People counted for coverage", "Workers and issues you can see in this campaign.", "Open issues", "Resolved issues"],
    ["es", "Personas incluidas en la cobertura", "Trabajadores y asuntos que puedes consultar en esta campaña.", "Asuntos abiertos", "Asuntos resueltos"],
  ])("names the case totals and their chapter scope in %s", async (lang, metric, scope, open, resolved) => {
    renderAdvisor(lang);
    await waitFor(() => expect(screen.getByRole("article", { name: metric })).toHaveTextContent(/1[,.]?506/));
    expect(screen.getByText(scope)).toBeVisible();
    expect(screen.getByRole("article", { name: open })).toHaveTextContent("85");
    expect(screen.getByRole("article", { name: resolved })).toHaveTextContent("28");
  });

  // #15813 / #16328: the desk names the chapter the answer counted. Until that
  // answer arrives, and when it names no chapter, the line names no chapter and
  // adds no sentence about other chapters. A late answer for the chapter before
  // changes neither figures nor the membership re-read.
  it("shows no figure of the chapter before under the new chapter's name", async () => {
    const pending = [];
    const read = () => new Promise((resolve, reject) => { pending.push({ resolve, reject }); });
    const refreshMemberships = vi.fn();
    const api = { loadDesk: vi.fn(async () => structuredClone(fallbackData.advisorDesk)), loadTrends: vi.fn(read), refreshMemberships };
    const desk = (chapterId) => <LanguageProvider lang="en">
      <AdvisorView data={{ member: { id: "a", initials: "CL", organizationId: "org", organizationRoles: ["advisor"], chapterId, chapterName: chapterId }, roles: ["advisor"] }} api={api} />
    </LanguageProvider>;
    const answer = async (value, chapterId) => {
      const payload = structuredClone(await trends("month"));
      payload.chapterId = chapterId;
      payload.chapterName = chapterId;
      payload.hasOtherChapters = true;
      payload.figures.membersCovered.history[payload.figures.membersCovered.history.length - 1] = value;
      return payload;
    };
    const tile = () => screen.queryByRole("article", { name: "People counted for coverage" });
    const view = render(desk("Alder"));
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(screen.getByText("Workers and issues you can see in this campaign.")).toBeVisible();
    expect(screen.queryByText(/other campaigns of your organization/u)).toBeNull();
    pending[0].resolve(await answer(4141, "Alder"));
    await waitFor(() => expect(tile()).toHaveTextContent("4,141"));
    expect(screen.getByText("Workers and issues you can see in Alder. The other campaigns of your organization are not counted.")).toBeVisible();
    view.rerender(desk("Birch"));
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(screen.getByText("Workers and issues you can see in this campaign.")).toBeVisible();
    expect(document.body).not.toHaveTextContent("4,141");
    expect(screen.queryByText(/other campaigns of your organization/u)).toBeNull();
    view.rerender(desk("Cedar"));
    await waitFor(() => expect(pending).toHaveLength(3));
    pending[2].reject(new Error("down"));
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(0));
    pending[1].resolve(await answer(5252, "Birch"));
    await waitFor(() => expect(document.body).toHaveTextContent("you can see in this campaign"));
    expect(document.body).not.toHaveTextContent(/4,141|5,252|you can see in Birch|you can see in Cedar/u);
    expect(refreshMemberships).not.toHaveBeenCalled();
  });

  // #16328: when another window switched chapter, the figures show only under
  // the chapter the server counted, and memberships are read again once.
  it("shows a figure only under the chapter get_advisor_desk_trends counted and refreshes memberships once when it differs", async () => {
    const refreshMemberships = vi.fn();
    let chapter = "alder";
    const loadTrends = vi.fn(async (unit) => {
      const payload = structuredClone(await trends(unit));
      payload.chapterId = chapter;
      payload.chapterName = chapter === "birch" ? "Birch" : "Alder";
      payload.hasOtherChapters = true;
      payload.figures.membersCovered.history[payload.figures.membersCovered.history.length - 1] = chapter === "birch" ? 5252 : 4141;
      return payload;
    });
    const api = { loadDesk: vi.fn(async () => structuredClone(fallbackData.advisorDesk)), loadTrends, refreshMemberships };
    const view = render(
      <LanguageProvider lang="en">
        <AdvisorView data={{ member: { id: "a", initials: "CL", organizationId: "org", organizationRoles: ["advisor"], chapterId: "alder", chapterName: "Alder" }, roles: ["advisor"] }} api={api} />
      </LanguageProvider>,
    );
    const tile = await screen.findByRole("article", { name: "People counted for coverage" });
    await waitFor(() => expect(tile).toHaveTextContent("4,141"));
    expect(screen.getByText("Workers and issues you can see in Alder. The other campaigns of your organization are not counted.")).toBeVisible();
    expect(refreshMemberships).not.toHaveBeenCalled();

    chapter = "birch";
    fireEvent.click(within(screen.getByRole("group", { name: "Show by" })).getByRole("button", { name: "Week" }));
    await waitFor(() => expect(screen.getByRole("article", { name: "People counted for coverage" })).toHaveTextContent("5,252"));
    expect(screen.getByText("Workers and issues you can see in Birch. The other campaigns of your organization are not counted.")).toBeVisible();
    expect(screen.queryByText(/Workers and issues you can see in Alder/u)).toBeNull();
    await waitFor(() => expect(refreshMemberships).toHaveBeenCalledTimes(1));
    // The desk opens again for Birch, on Week and not back on Month.
    expect(refreshMemberships).toHaveBeenCalledWith("week");
    api.rereadUnit = { current: "week" };
    loadTrends.mockClear();

    view.rerender(
      <LanguageProvider lang="en">
        <AdvisorView data={{ member: { id: "a", initials: "CL", organizationId: "org", organizationRoles: ["advisor"], chapterId: "birch", chapterName: "Birch" }, roles: ["advisor"] }} api={api} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(screen.getByText("Workers and issues you can see in Birch. The other campaigns of your organization are not counted.")).toBeVisible());
    expect(loadTrends.mock.calls).toEqual([["week"]]);
    expect(api.rereadUnit.current).toBeNull();
    expect(refreshMemberships).toHaveBeenCalledTimes(1);
  });

  // #16328: a local with only one chapter never reads that other chapters are not counted.
  it.each([
    ["en", "Workers and issues you can see in Solo Chapter.", /other campaigns of your organization/u],
    ["es", "Trabajadores y asuntos que puedes consultar en Solo Chapter.", /demás campañas de tu organización/u],
  ])("omits the other-chapters sentence in a one-chapter local and when the answer names no chapter (%s)", async (lang, expected, forbidden) => {
    let named = false;
    const loadTrends = vi.fn(async (unit) => {
      const payload = structuredClone(await trends(unit));
      if (named) {
        payload.chapterId = "solo";
        payload.chapterName = "Solo Chapter";
        payload.hasOtherChapters = false;
      }
      return payload;
    });
    const api = { loadDesk: vi.fn(async () => structuredClone(fallbackData.advisorDesk)), loadTrends };
    render(
      <LanguageProvider lang={lang}>
        <AdvisorView data={{ member: { id: "a", initials: "CL", organizationId: "org", organizationRoles: ["advisor"], chapterId: "solo", chapterName: "Solo Chapter" }, roles: ["advisor"] }} api={api} />
      </LanguageProvider>,
    );
    expect(await screen.findByText(lang === "es" ? "Trabajadores y asuntos que puedes consultar en esta campaña." : "Workers and issues you can see in this campaign.")).toBeVisible();
    expect(document.body.textContent).not.toMatch(forbidden);
    named = true;
    fireEvent.click(within(screen.getByRole("group", { name: lang === "es" ? "Mostrar por" : "Show by" })).getByRole("button", { name: lang === "es" ? "Semana" : "Week" }));
    expect(await screen.findByText(expected)).toBeVisible();
    expect(document.body.textContent).not.toMatch(forbidden);
  });

  it.each([["en", "Profile"], ["es", "Perfil"]])("names the profile with its visible initials first in %s", async (lang, label) => {
    const profile = vi.fn();
    renderAdvisor(lang, { onProfile: profile });
    const avatar = screen.getByRole("button", { name: `CL ${label}` });
    expect(avatar).toHaveTextContent(/^CL$/);
    fireEvent.click(avatar);
    expect(profile).toHaveBeenCalledTimes(1);
    await screen.findByText(lang === "es" ? "Personas incluidas en la cobertura" : "People counted for coverage");
  });

  // Record #13252: the figures are the period read's, floored on the server;
  // the members-per-steward ratio, which beside a floored steward count would
  // give it away, is no longer shown.
  it("renders chapter aggregates, the resolution rate and the steward count, and no ratio", async () => {
    renderAdvisor();
    await waitFor(() => expect(screen.getByRole("article", { name: "People counted for coverage" })).toHaveTextContent("1,506"));
    expect(screen.getByRole("article", { name: "Resolved issues" })).toHaveTextContent("28");
    expect(screen.getByRole("article", { name: "Resolution rate" })).toHaveTextContent("25%");
    expect(screen.getByRole("article", { name: "Active committee members" })).toHaveTextContent("41");
    expect(screen.queryByText("Workers per Steward")).toBeNull();
    // Turnout from the latest closed ballot: 213/300 = 71%.
    expect(screen.getByText("71% of quorum")).toBeInTheDocument();
    expect(screen.getByText("213 of 300 votes needed for quorum")).toBeInTheDocument();
  });

  it("renders the anonymized workload categories with the period banner", async () => {
    renderAdvisor();
    expect(await screen.findByText("Previous full quarter 2026-Q2 · latest log per worker · 25-49 submitters")).toBeInTheDocument();
    expect(screen.getByText("Unread docs")).toBeInTheDocument();
    expect(within(document.querySelector("#advisor-workload")).getByText("41")).toBeInTheDocument();
    expect(screen.getByText(/Full-time/)).toBeInTheDocument();
  });

  it("draws only the categories the server published (#7180)", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.advisorDesk));
    seed.workload.categories = seed.workload.categories.filter((row) => row.key !== "aged_cases");
    renderAdvisor("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    await screen.findByText("Unread docs");
    expect(document.querySelectorAll("#advisor-workload .ach-bar__name")).toHaveLength(seed.workload.categories.length);
    expect(screen.queryByText("Aged issues")).toBeNull();
  });

  it("shows the honest under-threshold state when workload stats are gated", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.advisorDesk));
    seed.workload = { enoughData: false, minSubmitters: 25, period: "2026-Q2" };
    renderAdvisor("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect(await screen.findByText(/stats unlock once at least 25 workers have logged/)).toBeInTheDocument();
  });
  it("keeps unmeasured workload tiles unavailable", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.advisorDesk));
    seed.workload.tiles = { pctFullTime: null, pctPartTime: null, avgOtHours: null };
    renderAdvisor('en', { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    await screen.findByText('Unread docs');
    expect([...document.querySelectorAll('#advisor-workload .ach-tile__value')].map(node => node.textContent)).toEqual(['—', '—', '—']);
  });
  it("keeps omitted workload tiles unavailable when the independent overview read is absent", async () => {
    renderAdvisor('en', { api: { loadDesk: vi.fn().mockResolvedValue({ overview: null, workload: { enoughData: true }, stewards: [] }) } });
    await screen.findByText('Full-time');
    expect([...document.querySelectorAll('#advisor-workload .ach-tile__value')].map(node => node.textContent)).toEqual(['—', '—', '—']);
    expect(document.querySelector('#advisor-workload .ach-bars')).toBeEmptyDOMElement();
  });

  it("says 'unavailable' — not 'below threshold' — when the workload RPC failed", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.advisorDesk));
    seed.workload = null; // loadAdvisorDesk's degrade sentinel for an RPC error
    renderAdvisor("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect(await screen.findByText(/Workplace log stats couldn't be loaded/)).toBeInTheDocument();
    // A transient failure must never claim submissions are below the K gate.
    expect(screen.queryByText(/stats unlock once at least/)).not.toBeInTheDocument();
  });

  // #12331 (Website Advisor, Last ballot turnout): the overview carries the
  // ballot's Spanish title beside the stored one; a ballot with none keeps
  // the stored title in both languages.
  it.each([
    ["es", { title: "Relief coverage ballot · results", titleEs: "Votación sobre cobertura de relevos · resultados" }, "Votación sobre cobertura de relevos · resultados"],
    ["en", { title: "Relief coverage ballot · results", titleEs: "Votación sobre cobertura de relevos · resultados" }, "Relief coverage ballot · results"],
    ["es", { title: "Relief coverage ballot · results", titleEs: null }, "Relief coverage ballot · results"],
  ])("shows the last ballot's title in the reader's language (%s, %j)", async (lang, titles, shown) => {
    const seed = JSON.parse(JSON.stringify(fallbackData.advisorDesk));
    seed.overview.turnout = { ...titles, totalVotes: 12, quorumTarget: 40 };
    renderAdvisor(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    const card = (await screen.findByText(shown)).closest("#advisor-turnout");
    expect(card).not.toBeNull();
    expect(card.querySelector(".ach-turnout__ballot")).toHaveTextContent(shown);
  });

  it("renders no percentage bar when the latest ballot has no quorum target", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.advisorDesk));
    seed.overview.turnout = { title: "Ratification vote", totalVotes: null, quorumTarget: null };
    seed.overview.resolutionRate = null;
    seed.workload = null; // keep the workload bars out so the track query is unambiguous
    const { resolutionRate: _rate, ...figures } = demoDeskTrends("advisor", "month").figures;
    renderAdvisor("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed), loadTrends: async () => ({ ...demoDeskTrends("advisor", "month"), figures }) } });
    expect(await screen.findByText("0 votes cast")).toBeInTheDocument();
    await screen.findByRole("article", { name: "People counted for coverage" });
    // No quorum → no percentage exists; a full-width bar would assert 100%.
    // (workload is null in this seed, so the only track that could exist is
    // the turnout one.)
    expect(document.querySelector(".ach-track")).toBeNull();
    expect(screen.queryByText(/\d+%/)).not.toBeInTheDocument();
    // #12758: the Fern staff Home leaves out a rate it does not have (no 0%, no dash).
    expect(screen.queryByText("Resolution rate")).not.toBeInTheDocument();
  });

  it("surfaces at-risk signals and the roster", async () => {
    renderAdvisor();
    expect(await screen.findByText("2 active issues are past their deadline. Their committee members and the campaign lead follow them up in Issue work. Deadlines of single steps are not counted here yet.")).toBeInTheDocument();
    expect(screen.getByText("Taylor Morgan")).toBeInTheDocument();
    expect(screen.getByText("Campaign chair")).toBeInTheDocument();
  });

  it.each([
    ["en", 1, "1 active issue is past its contractual deadline. Its committee member and the campaign lead follow it up in Issue work."],
    ["es", 1, "1 asunto activo tiene el plazo contractual vencido. Su miembro del comité y su líder de campaña le dan seguimiento en Asuntos."],
    ["es", 2, "2 asuntos activos tienen el plazo vencido. Sus miembros del comité y su líder de campaña les dan seguimiento en Asuntos."],
  ])("uses the right form in %s with %i overdue issues", async (lang, count, message) => {
    const seed = structuredClone(fallbackData.advisorDesk);
    Object.assign(seed.overview.atRisk, { overdueCases: count, countsStepDeadlines: true });
    renderAdvisor(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    const note = await screen.findByText(message);
    expect(note).toBeVisible();
    expect(note.closest("#advisor-risks")).toBeInTheDocument();
  });

  // #12945 (U07-169, U07-R2-31): the overdue alert names who follows the cases
  // up, since an Advisor cannot open them, and offers no case link; the quorum
  // figure is a result drawn as text, not a filled pill.
  it("names who follows overdue cases up and draws the quorum figure as text", async () => {
    renderAdvisor();
    const note = await screen.findByText(/Their committee members and the campaign lead follow them up in Issue work\./);
    expect(note.closest(".ach-risk").querySelector("a, button")).toBeNull();
    const css = (await import("node:fs")).readFileSync(`${process.cwd()}/src/views/fern-advisor-tools.css`, "utf8");
    const rule = /\[data-fern-advisor-tool\] \.ach-turnout__pct \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("color: var(--sg-light-brand-deep)");
    expect(rule).not.toMatch(/background|border-radius|padding/);
  });

  // E1 card layer — see the matching guard in vp-view.test.jsx. The roster has
  // no .plane-card ancestor of its own, so a dropped class cannot be masked by
  // one of the sibling plane cards.
  it("keeps the .plane-card surface on the roster and the plane sections", async () => {
    renderAdvisor();
    const rosterRow = await screen.findByText("Taylor Morgan");
    expect(rosterRow.closest(".plane-card")).not.toBeNull();
    // Turnout, workload and at-risk are plane surfaces too.
    expect(document.querySelectorAll(".plane-card").length).toBeGreaterThan(1);
  });

  // Wave 2e — the plane wears the prototype's Campaign 360 chrome: the shared
  // .phead strip, six accent-left KPI tiles, and the reflowing roster grid.
  it("renders the prototype plane chrome (header strip, KPI tiles, roster grid)", async () => {
    renderAdvisor();
    expect(await screen.findByText("People counted for coverage")).toBeInTheDocument();
    expect(document.querySelector(".phead")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Campaign health" })).toBeInTheDocument();
    expect((await screen.findAllByRole("article", { name: /./ })).filter((tile) => tile.classList.contains("ug-desk-tile"))).toHaveLength(5);
    expect(document.querySelectorAll(".ach-roster__row").length).toBe(6);
    // The workload bars are the real category averages, not scored drivers.
    expect(document.querySelectorAll(".ach-bars .ach-track").length).toBe(8);
  });

  it("shows the calm empty state when nothing is at risk", async () => {
    const seed = JSON.parse(JSON.stringify(fallbackData.advisorDesk));
    seed.overview.atRisk = { overdueCases: 0, unstaffed: false, countsStepDeadlines: true };
    renderAdvisor("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect(await screen.findByText("No risk flags right now.")).toBeInTheDocument();
    // #12804 (U07-168, U07-170): both checks are listed as clear rows.
    const clear = [...document.querySelectorAll("#advisor-risks .ach-risk--clear .ach-risk__title")].map((node) => node.textContent);
    expect(clear).toEqual(["No overdue issues", "Committee members in place"]);
  });

  // #15888: until the server counts step deadlines, the card says only what it checked.
  it.each([
    ["en", 0, "No issue is past its own date", "Deadlines of single steps are not counted here yet."],
    ["es", 0, "Ningún asunto ha pasado su propia fecha", "Aquí aún no se cuentan los plazos de cada paso."],
    ["en", 2, "Overdue issues", "2 active issues are past their deadline. Their committee members and the campaign lead follow them up in Issue work. Deadlines of single steps are not counted here yet."],
  ])("does not say that every deadline is met while steps are not counted (%s, %i)", async (lang, overdueCases, title, note) => {
    const seed = structuredClone(fallbackData.advisorDesk);
    seed.overview.atRisk = { overdueCases, unstaffed: false };
    renderAdvisor(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    const row = (await screen.findByText(title, { selector: ".ach-risk__title" })).closest(".ach-risk");
    expect(row.querySelector(".ach-risk__title").textContent).toBe(title);
    expect(row.querySelector(".ach-risk__note").textContent).toBe(note);
    expect(document.querySelector("#advisor-risks").textContent).not.toMatch(/within its deadline|dentro de su plazo/u);
    expect(screen.queryByText(/No risk flags right now|Sin señales de riesgo ahora mismo/u)).toBeNull();
  });

  it.each([
    ["en", "Overdue issues", "Committee members in place", "Workers have a committee member to turn to. This does not count issues that wait for one."],
    ["es", "Asuntos vencidos", "Hay personas designadas como miembros del comité", "Los trabajadores tienen a quién acudir. Esto no cuenta los asuntos que esperan un miembro del comité."],
  ])("lists a passing check beside a flagged one (%s)", async (lang, flagged, clearTitle, clearNote) => {
    const seed = structuredClone(fallbackData.advisorDesk);
    seed.overview.stewardCount = 3;
    seed.overview.atRisk = { overdueCases: 2, unstaffed: false };
    renderAdvisor(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    await screen.findByText(flagged);
    const card = document.querySelector("#advisor-risks");
    const rows = [...card.querySelectorAll(".ach-risk")];
    expect(rows).toHaveLength(2);
    expect(rows[0]).not.toHaveClass("ach-risk--clear");
    expect(rows[0].querySelector(".ach-risk__title").textContent).toBe(flagged);
    expect(rows[1]).toHaveClass("ach-risk--clear");
    expect(rows[1].querySelector(".ach-risk__title").textContent).toBe(clearTitle);
    expect(rows[1].querySelector(".ach-risk__note").textContent).toBe(clearNote);
  });

  it.each([
    ["en", "2 active issues are past their deadline."], ["es", "2 asuntos activos tienen el plazo vencido."],
  ])("promises no Steward's follow-up where there is no Steward (%s)", async (lang, words) => {
    const seed = structuredClone(fallbackData.advisorDesk);
    Object.assign(seed.overview, { stewardCount: 0, atRisk: { overdueCases: 2, unstaffed: true, countsStepDeadlines: true } });
    renderAdvisor(lang, { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect((await screen.findByText(words, { exact: false })).textContent.trim()).toBe(words);
  });

  it("gives an unstaffed Advisor a plain setup explanation", async () => {
    const seed = structuredClone(fallbackData.advisorDesk);
    seed.overview.stewardCount = 0;
    seed.overview.atRisk.unstaffed = true;
    seed.roster = [];
    renderAdvisor("en", { api: { loadDesk: vi.fn().mockResolvedValue(seed) } });
    expect(await screen.findByText("No committee members assigned")).toBeInTheDocument();
    expect(screen.getAllByText("An Admin or the campaign chair names committee members for this campaign.").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Organization roles & access" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Invite a worker" })).toBeNull();
  });

  it("renders fully in Spanish", async () => {
    renderAdvisor("es");
    expect(await screen.findByText("Escritorio de asesoría")).toBeInTheDocument();
    expect(screen.getByText("Personas incluidas en la cobertura")).toBeInTheDocument();
    expect(screen.getByText("Registro colectivo del centro de trabajo")).toBeInTheDocument();
    expect(screen.getByText("Trimestre completo anterior 2026-Q2 · último registro por trabajador · 25-49 participantes")).toBeInTheDocument();
  });

  //: the Leadership team is the open chapter's, and its line says so.
  it.each([
    ["en", "Leadership team", "Everyone holding a staff role in this campaign right now."],
    ["es", "Equipo de liderazgo", "Quienes tienen un rol de personal en esta campaña ahora mismo."],
  ])("says the Leadership team is this campaign's in %s", async (lang, title, sub) => {
    renderAdvisor(lang);
    const roster = (await screen.findAllByText(title)).map((node) => node.closest("#advisor-leadership")).find(Boolean);
    expect(roster).toBeTruthy();
    expect(within(roster).getByText(sub)).toBeInTheDocument();
  });

  // An organization-wide Advisor manages the whole local, but these pages read
  // the selected chapter only. The other-chapters sentence shows when the local
  // has more than one chapter (#15813, #16328).
  describe("names the one chapter its pages cover", () => {
    const page = (path, organizationRoles, lang = "en", hasOtherChapters = true, counted = {}) => {
      window.history.replaceState({}, "", path);
      const member = { id: "a", initials: "CL", chapterId: "c1", chapterName: "Alder Falls", organizationId: "o1", organizationRoles };
      const desk = JSON.parse(JSON.stringify(fallbackData.advisorDesk));
      // null: the answers as they were before #16328, which name no chapter.
      if (hasOtherChapters !== null) desk.overview.hasOtherChapters = hasOtherChapters;
      Object.assign(desk.overview, counted);
      const refreshMemberships = vi.fn();
      const loadTrends = vi.fn(async (unit) => (hasOtherChapters === null ? trends(unit) : { ...await trends(unit), chapterId: "c1", chapterName: "Alder Falls", hasOtherChapters }));
      const api = { loadDesk: vi.fn().mockResolvedValue(desk), loadTrends, refreshMemberships };
      return { refreshMemberships, ...render(<LanguageProvider lang={lang}>
        <WorkspacePages view="advisor" hat="advisor" location={window.location.href} navigate={vi.fn()}>
          <AdvisorView data={{ member, roles: ["advisor"] }} api={api} />
        </WorkspacePages>
      </LanguageProvider>) };
    };
    afterEach(() => window.history.replaceState({}, "", "/"));

    it.each(["risks", "turnout", "workload", "leadership", "appointments"])("on /m/advisor/%s", async (section) => {
      page(`/m/advisor/${section}`, ["advisor"]);
      expect(await screen.findByText("This page covers Alder Falls only. The other campaigns of your organization are not in it.")).toBeVisible();
    });

    it("in Spanish", async () => {
      page("/m/advisor/risks", ["advisor"], "es");
      expect(await screen.findByText("Esta página solo incluye Alder Falls. Las demás campañas de tu organización no aparecen aquí.")).toBeVisible();
    });

    it("beside the Home figures, where Your campaign lists every campaign", async () => {
      page("/m/advisor", ["advisor"]);
      expect(await screen.findByText("Workers and issues you can see in Alder Falls. The other campaigns of your organization are not counted.")).toBeVisible();
      expect(screen.queryByText(/This page covers/)).toBeNull();
    });

    it("omits the other-chapters wording on sub-pages when the local has only one chapter (#16328)", async () => {
      page("/m/advisor/risks", ["advisor"], "en", false);
      expect(await screen.findByText("Live flags from issues and coverage.")).toBeVisible();
      expect(screen.queryByText(/other campaigns of your organization/u)).toBeNull();
    });

    it.each([
      ["en", "This page covers Alder Falls only.", /other campaigns of your organization/u],
      ["es", "Esta página solo incluye Alder Falls.", /demás campañas de tu organización/u],
    ])("still names the chapter when the answer does not say whether there are others (#16328, %s)", async (lang, expected, forbidden) => {
      page("/m/advisor/risks", ["advisor"], lang, null);
      expect(await screen.findByText(expected)).toBeVisible();
      expect(document.body.textContent).not.toMatch(forbidden);
    });

    // Two windows: the overview counted Birch while this one still shows Alder.
    it.each([
      ["en", "This page covers Birch only. The other campaigns of your organization are not in it."],
      ["es", "Esta página solo incluye Birch. Las demás campañas de tu organización no aparecen aquí."],
    ])("names the chapter the overview counted and reads the memberships again once (#16328, %s)", async (lang, expected) => {
      const { refreshMemberships } = page("/m/advisor/risks", ["advisor"], lang, true, { chapterId: "c2", chapterName: "Birch" });
      expect(await screen.findByText(expected)).toBeVisible();
      expect(document.querySelector(".phead__sub")).not.toHaveTextContent("Alder Falls");
      expect(refreshMemberships).toHaveBeenCalledTimes(1);
    });

    it("but not to a campaign Advisor, whose reach is that campaign", async () => {
      page("/m/advisor/risks", []);
      expect(await screen.findByText("Live flags from issues and coverage.")).toBeVisible();
      expect(screen.queryByText(/other campaigns of your organization/)).toBeNull();
    });
  });

  it("shows an inline error card with retry instead of blanking on load failure", async () => {
    const api = { loadDesk: vi.fn().mockRejectedValueOnce(new Error("Advisor overview: denied")).mockResolvedValue(JSON.parse(JSON.stringify(fallbackData.advisorDesk))) };
    renderAdvisor("en", { api });
    expect(await screen.findByText("Load failed")).toBeInTheDocument();
    expect(screen.queryByText("Advisor overview: denied")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("People counted for coverage")).toBeInTheDocument();
  });
});
