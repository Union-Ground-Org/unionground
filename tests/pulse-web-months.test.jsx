import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPulseApi } from "../src/features/pulse/pulseApi.js";
import { chartMonths, monthChange } from "../src/features/pulse/pulseMonths.js";
import { recentChange } from "../src/features/pulse/pulseInsights.js";
import { PulseExplorer } from "../src/features/pulse/ui/PulseExplorer.jsx";
import { PulseChartStudio } from "../src/features/pulse/ui/PulseSavedCharts.jsx";
import { SharedChart } from "../src/features/pulse/ui/SharedChart.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SharedChartContext } from "../src/lib/sharedChartContext.js";

// #15725: a chart of meeting check-ins leaves a month out while one of its
// meetings waits for its week to be stored. Friday, January 1, 2027 is the first
// day on which the month left out is a finished one.
const FRIDAY = "2027-01-01T15:00:00Z";
const ID = "0f6b4c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b";
const MEETINGS = { version: 1, measure: "meeting_turnout", breakdown: "month", period: "12m", form: "bars" };
const ALL = ["2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01"];
const rowsFor = (labels, value = (i) => 60 + i) => labels.map((label, i) => ({ label, value: label === "2027-01" ? 0 : value(i) }));
const without = (...left) => rowsFor(ALL.filter((label) => !left.includes(label)));
const answer = (rows, more = {}) => ({ rows, withheld: false, privacyFloor: 25, person: false,
  countedFrom: "Recorded check-ins at non-cancelled chapter meetings that have started. RSVPs and unrecorded attendance are excluded.", ...more });
const finishedWeeks = { finishedWeeks: true };
const at = (iso) => vi.spyOn(Date, "now").mockReturnValue(Date.parse(iso));
const months = (rows, more = finishedWeeks, spec = MEETINGS) => chartMonths(spec, { rows, floor: 25, person: false, ...more });
const left = (...labels) => labels.map((label) => ({ label }));
// Weekday or month names with a day, or any other day: no sentence promises one.
const DAY = /monday|lunes|\b(jan|ene|dec|dic)[a-z]* \d{1,2}\b|\b\d{1,2} (de )?(jan|ene|dec|dic)|\bfrom \w+day|\d{1,2}, 20\d\d/i;

afterEach(() => vi.restoreAllMocks());

describe("which months of a chart are finished and which are left out", () => {
  it("keeps the last row in progress with a server that leaves no month out", () => {
    expect(months(without(), {})).toEqual({ certain: true, current: "2027-01", finished: 11, missing: [] });
    expect(months(without("2026-12"), {})).toBeNull();
  });

  it("names the months left out from the period the server sent", () => {
    expect(months(without())).toEqual({ certain: true, current: "2027-01", finished: 11, missing: [] });
    expect(months(without("2026-12"))).toEqual({ certain: true, current: "2027-01", finished: 10, missing: left("2026-12") });
    expect(months(without("2027-01"))).toEqual({ certain: true, current: "2027-01", finished: 11, missing: left("2027-01") });
    expect(months(without("2026-12", "2027-01"))).toEqual({ certain: true, current: "2027-01", finished: 10, missing: left("2026-12", "2027-01") });
    // Three months: only November is left on January 2.
    expect(months(rowsFor(["2026-11"]), finishedWeeks, { ...MEETINGS, period: "3m" }))
      .toEqual({ certain: true, current: "2027-01", finished: 1, missing: left("2026-12", "2027-01") });
  });

  it("claims nothing when the rows do not fit their period", () => {
    for (const [rows, period] of [[without(), "3m"], [without().slice(0, 6), "12m"], [without(), undefined]]) {
      expect(months(rows, finishedWeeks, { ...MEETINGS, period })).toMatchObject({ certain: false, missing: [], finished: rows.length - 1 });
    }
  });

  it("refuses any other gap, a withheld read and a chart that is not by month", () => {
    expect(months(without("2026-11"))).toBeNull();
    expect(months(without("2026-11", "2026-12"))).toBeNull();
    expect(months(without("2026-12"), { ...finishedWeeks, withheld: true })).toBeNull();
    expect(chartMonths({ ...MEETINGS, breakdown: "meeting" }, { rows: without(), floor: 25 })).toBeNull();
  });

  it("finds the same change as before when the last row is in progress", () => {
    const rows = without();
    for (let i = 0; i < rows.length - 1; i += 1) expect(monthChange(rows, i)).toEqual(recentChange(rows.slice(0, i + 2)));
    expect(monthChange(rows, -1)).toBeNull();
  });
});

function chartRow(rows, more = {}) {
  return { id: ID, title: "Check-ins", scope: "chapter", pinned: false, owned: true, spec: MEETINGS, goal: 65,
    notes: [{ month: "2026-11", text: "Bargaining update", shared: true, revision: 2 }], figures: answer(rows, finishedWeeks), ...more };
}

function client(row, previews = {}) {
  return { rpc: vi.fn(async (name, args) => {
    if (name === "pulse_chart_options") return { data: { measures: ["published_actions", "meeting_turnout"], levels: ["chapter"], units: [] } };
    if (name === "list_pulse_charts") return { data: [row] };
    if (name === "read_pulse_chart") return { data: row };
    if (name === "preview_pulse_chart") return { data: previews[args.p_spec.measure] ?? answer([]) };
    if (name === "save_pulse_chart_note") return { data: { month: args.p_month, text: args.p_text, shared: false, revision: args.p_revision + 1 } };
    return { data: null };
  }) };
}

async function saved(row, { lang = "en", previews } = {}) {
  const connection = client(row, previews);
  render(<LanguageProvider lang={lang}><PulseChartStudio api={createPulseApi(connection)} hat="member" /></LanguageProvider>);
  const card = within((await screen.findByRole("heading", { name: row.title })).closest("li"));
  return { card, rpc: connection.rpc, slider: card.getByRole("slider") };
}

describe("a saved chart that leaves out a month", () => {
  it("keeps its goal and notes and says December is left out for now", async () => {
    at(FRIDAY);
    const { card, slider, rpc } = await saved(chartRow(without("2026-12")));
    expect(card.getByText("Dec 2026 is left out for now because its weekly count is not done yet.")).toBeVisible();
    expect(slider).toHaveAttribute("aria-valuetext", "Jan 2027 so far: 0");
    expect(card.getByText("Goal: 65")).toBeVisible();
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider).toHaveAttribute("aria-valuetext", "Nov 2026: 69 (+1 vs. Oct 2026)");
    expect(card.getByText("4 above goal")).toBeVisible();
    expect(card.getByText(/Bargaining update/)).toBeVisible();
    fireEvent.click(card.getByRole("button", { name: "Edit note" }));
    fireEvent.change(card.getByRole("textbox"), { target: { value: "New text" } });
    fireEvent.click(card.getByRole("button", { name: "Save privately" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_pulse_chart_note", expect.objectContaining({ p_month: "2026-11", p_revision: 2, p_text: "New text" })));
    expect(await card.findByText(/Note saved/)).toBeVisible();
  });

  it("does not call a finished last month “so far” when this month is left out", async () => {
    at("2027-01-13T15:00:00Z");
    const { card, slider } = await saved(chartRow(without("2027-01")), { previews: { meeting_turnout: answer([{ label: "2026-12-02 18:00 · Winter meeting", value: 70 }], finishedWeeks) } });
    expect(slider).toHaveAttribute("aria-valuetext", "Dec 2026: 70 (+1 vs. Nov 2026)");
    expect(card.getByText("Jan 2027 is left out for now because its weekly count is not done yet.")).toBeVisible();
    expect(card.getByText(/six months before Dec 2026: 66\.5/)).toBeVisible();
    fireEvent.click(card.getByRole("button", { name: /^Compare months/ }));
    expect(within(card.getByLabelText("Through month")).getByRole("option", { name: "Dec 2026" }).selected).toBe(true);
    fireEvent.click(card.getByRole("button", { name: /^By meeting/ }));
    expect(await card.findByRole("table", { name: /Full period: Feb 2026 through Jan 2027 so far/ })).toBeVisible();
  });

  it("says it in Spanish", async () => {
    at(FRIDAY);
    const { card, slider } = await saved(chartRow(without("2026-12")), { lang: "es" });
    expect(slider).toHaveAttribute("aria-valuetext", "ene 2027 hasta ahora: 0");
    expect(card.getByText("dic 2026 no aparece por ahora porque su recuento semanal aún no ha terminado.")).toBeVisible();
  });

  // The turn of the month in both directions, and the hours before the weekly count.
  it.each([
    ["11 PM on December 31 in New York, for a group already in January", "2027-01-01T04:00:00Z", without("2027-01"), "Dec 2026: 70 (+1 vs. Nov 2026)", ["Jan 2027"]],
    ["1 AM on January 1 in London, for a group still in December", "2027-01-01T01:00:00Z", rowsFor(["2026-01", ...ALL.slice(0, -1)]), "Dec 2026 so far: 71", []],
    ["3 AM Eastern on Monday, January 4", "2027-01-04T08:00:00Z", without("2026-12", "2027-01"), "Nov 2026: 69 (+1 vs. Oct 2026)", ["Dec 2026", "Jan 2027"]],
    ["a device whose clock is years off", "2031-05-01T15:00:00Z", without("2027-01"), "Dec 2026: 70 (+1 vs. Nov 2026)", ["Jan 2027"]],
  ])("says the same at any hour and never names a day: %s", async (_, iso, rows, text, names) => {
    at(iso);
    const { card, slider } = await saved(chartRow(rows));
    expect(slider).toHaveAttribute("aria-valuetext", text);
    expect(card.queryAllByText(/left out for now/).map((node) => node.textContent.trim())).toEqual(names.length
      ? [names.map((month) => `${month} is left out for now because its weekly count is not done yet.`).join(" ")] : []);
    expect(document.body.textContent).not.toMatch(DAY);
  });

  it.each([["en", "The newest month may still be missing because its weekly count is not done yet.", "Jan 2027: 0"],
    ["es", "Es posible que todavía falte el mes más reciente porque su recuento semanal aún no ha terminado.", "ene 2027: 0"]])(
    "calls the last month neither open nor finished when it is not certain, in %s", async (lang, sentence, text) => {
      const { card, slider } = await saved(chartRow(without(), { spec: { ...MEETINGS, period: "3m" } }), { lang });
      expect(slider).toHaveAttribute("aria-valuetext", text);
      expect(card.getByText(sentence)).toBeVisible();
      expect(card.queryByRole("button", { name: /^(Compare months|Comparar meses)/ })).toBeNull();
      expect(document.body.textContent).not.toMatch(DAY);
    });

  it("keeps a three-month chart’s goal and tools and offers no comparison of one month", async () => {
    at(FRIDAY);
    const short = without("2026-12").slice(-2);
    const { card } = await saved(chartRow(short, { spec: { ...MEETINGS, period: "3m" } }));
    expect(card.getByText("Goal: 65")).toBeVisible();
    expect(card.queryByRole("button", { name: /^Compare months/ })).toBeNull();
    expect(card.getByRole("button", { name: /^By meeting/ })).toBeVisible();
    expect(card.getByText(/Dec 2026 is left out for now/)).toBeVisible();
  });

  it("changes nothing with a server that leaves no month out", async () => {
    at(FRIDAY);
    const { card, slider } = await saved(chartRow(without(), { figures: answer(without()) }));
    expect(slider).toHaveAttribute("aria-valuetext", "Jan 2027 so far: 0");
    expect(card.getByText("Goal: 65")).toBeVisible();
    expect(card.queryByText(/left out for now/)).toBeNull();
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider).toHaveAttribute("aria-valuetext", "Dec 2026: 70 (+1 vs. Nov 2026)");
  });

  it("does not let a chart change its audience over a note whose month is left out", async () => {
    at(FRIDAY);
    const api = createPulseApi(client(chartRow(without("2026-12"), { notes: [{ month: "2026-12", text: "Holiday", shared: false, revision: 1 }] })));
    const [chart] = await api.list("member");
    expect(api.notes.hasNotes(ID, chart)).toBe(true);
    expect(() => api.notes.read("member", chart, "2026-12")).toThrow();
  });
});

describe("comparing with a measure that leaves out a month", () => {
  const actions = { ...MEETINGS, measure: "published_actions" };
  async function compare(row, previews) {
    at(FRIDAY);
    const { card } = await saved(row, { previews });
    fireEvent.click(card.getByRole("button", { name: /^Compare months/ }));
    fireEvent.change(card.getByLabelText("Compare with"), { target: { value: row.spec.measure === "published_actions" ? "meeting_turnout" : "published_actions" } });
    return card;
  }

  it("compares the months both have and names the one that is not in yet", async () => {
    const card = await compare(chartRow(without(), { spec: actions, notes: [], figures: answer(without()) }),
      { meeting_turnout: answer(without("2026-12"), finishedWeeks) });
    expect(await card.findByText("Meeting check-ins:")).toBeVisible();
    expect(card.getByText(/Dec 2026 is left out for now/)).toBeVisible();
    expect(card.getByRole("button", { name: /^Nov 2026 · .*: 69 · Meeting check-ins: 69$/ })).toBeVisible();
    expect(card.queryByText(/don’t line up/)).toBeNull();
    fireEvent.change(card.getByLabelText("From month"), { target: { value: "10" } });
    expect(await card.findByText("Meeting check-ins:")).toBeVisible();
    expect(card.queryByRole("button", { name: /^Nov 2026 · / })).toBeNull();
  });

  it("compares meetings with a full series, and asks for a refresh only when months are really different", async () => {
    const card = await compare(chartRow(without("2026-12")), { published_actions: answer(without()) });
    expect(await card.findByRole("button", { name: /^Nov 2026 · Meeting check-ins: 69 · / })).toBeVisible();
    expect(card.queryByText(/don’t line up/)).toBeNull();
  });

  it.each([["starts a month later, outside the chosen months", ALL.slice(1)], ["misses a month nobody left out", ALL.filter((label) => label !== "2026-04")]])(
    "asks for a refresh when the other read %s", async (_, labels) => {
      const card = await compare(chartRow(without("2026-12")), { published_actions: answer(rowsFor(labels)) });
      expect(await card.findByText(/don’t line up/)).toBeVisible();
      expect(card.queryByRole("button", { name: /^Nov 2026 · / })).toBeNull();
    });
});

// 20261221067308: sign-ups to a chapter's actions count once their month has ended.
// Every month such a chart shows is finished, and the running one is always left out.
describe("a chart of action sign-ups that leaves out the running month", () => {
  const SIGN_UPS = { ...MEETINGS, measure: "published_actions" };
  const counted = "Recorded sign-ups to published collective actions for this chapter. Private drafts, cancelled actions and product analytics are excluded.";
  const finishedMonths = { finishedMonths: true, countedFrom: counted };
  const row = (rows, more = {}) => chartRow(rows, { title: "Sign-ups", spec: SIGN_UPS, figures: answer(rows, finishedMonths), ...more });
  const OPEN = { en: "Jan 2027 is left out for now because the month has not ended yet.", es: "ene 2027 no aparece por ahora porque el mes aún no ha terminado." };

  it.each([["12m", 11], ["6m", 5], ["3m", 2]])("counts every month shown as finished and names the running one, over %s", (period, length) => {
    expect(months(without("2027-01").slice(-length), finishedMonths, { ...SIGN_UPS, period }))
      .toEqual({ certain: true, current: "2027-01", finished: length, missing: [{ label: "2027-01", running: true }] });
  });

  it("refuses a gap, and leaves a server that still counts the running month as it was", () => {
    expect(months(without("2026-12"), finishedMonths, SIGN_UPS)).toBeNull();
    expect(months(without(), { countedFrom: counted }, SIGN_UPS)).toEqual({ certain: true, current: "2027-01", finished: 11, missing: [] });
  });

  it.each([["en", "Dec 2026: 70 (+1 vs. Nov 2026)", /six months before Dec 2026: 66\.5/], ["es", "dic 2026: 70 (+1 frente a nov 2026)", /dic 2026: 66[.,]5/]])(
    "takes December for the newest finished month and says why January is left out, in %s", async (lang, text, median) => {
      at(FRIDAY);
      const { card, slider } = await saved(row(without("2027-01")), { lang });
      expect(slider).toHaveAttribute("aria-valuetext", text);
      expect(card.getByText(OPEN[lang])).toBeVisible();
      expect(card.getByText(median)).toBeVisible();
      expect(card.queryByText(/weekly count|recuento semanal|so far|hasta ahora/)).toBeNull();
      expect(document.body.textContent).not.toMatch(DAY);
      fireEvent.click(card.getByRole("button", { name: /^(Compare months|Comparar meses)/ }));
      expect(card.getAllByRole("option", { selected: true }).map((option) => option.textContent)).toContain(lang === "en" ? "Dec 2026" : "dic 2026");
    });

  it.each([["en", /Full period: Feb 2026 through Dec 2026(?! so far)/], ["es", /Periodo completo: de feb 2026 a dic 2026/]])("ends the full period of a list by unit with December, in %s", async (lang, caption) => {
    at(FRIDAY);
    const connection = client(row(without("2027-01")), { published_actions: answer([{ label: "Day shift", value: 70 }], finishedMonths) });
    const base = connection.rpc.getMockImplementation();
    connection.rpc.mockImplementation(async (name, args) => name === "pulse_chart_options"
      ? { data: { measures: ["published_actions", "meeting_turnout"], levels: ["chapter"], units: [{ id: ID, name: "Day shift" }] } } : base(name, args));
    render(<LanguageProvider lang={lang}><PulseChartStudio api={createPulseApi(connection)} hat="admin" /></LanguageProvider>);
    const card = within((await screen.findByRole("heading", { name: "Sign-ups" })).closest("li"));
    fireEvent.click(card.getByRole("button", { name: lang === "en" ? /^By unit/ : /^Por unidad/ }));
    expect(await card.findByRole("table", { name: caption })).toBeVisible();
  });

  // The meetings come first here: the sign-ups' running month is never among the chosen, finished months.
  it.each([["en", /^Compare months/, "Compare with", /^Nov 2026 · Meeting check-ins: 69 · /, "Dec 2026 is left out for now because its weekly count is not done yet."],
    ["es", /^Comparar meses/, "Comparar con", /^nov 2026 · .*: 69 · /, "dic 2026 no aparece por ahora porque su recuento semanal aún no ha terminado."]])(
    "keeps the sign-ups’ own reason when meetings are compared with them, in %s", async (lang, open, compareWith, row, meetings) => {
      at(FRIDAY);
      const { card } = await saved(chartRow(without("2026-12"), { notes: [] }), { lang, previews: { published_actions: answer(without("2027-01"), finishedMonths) } });
      fireEvent.click(card.getByRole("button", { name: open }));
      expect(card.queryByText(OPEN[lang])).toBeNull();
      fireEvent.change(card.getByLabelText(compareWith), { target: { value: "published_actions" } });
      expect(await card.findByRole("button", { name: row })).toBeVisible();
      expect(card.queryByText(/don’t line up/)).toBeNull();
      expect(card.getByText(meetings)).toBeVisible();
      expect(card.getByText(OPEN[lang]).querySelector("strong")).toHaveTextContent(translate(lang, "pulse.measures.published_actions"));
      // Earlier months chosen: the reason stays, it belongs to the whole chart.
      fireEvent.change(card.getByLabelText(lang === "en" ? "Through month" : translate("es", "pulse.rangeEnd")), { target: { value: "8" } });
      expect(await card.findByText(OPEN[lang])).toBeVisible();
    });

  it("names December for the meetings when a sign-up chart is compared with them", async () => {
    at(FRIDAY);
    const { card } = await saved(row(without("2027-01"), { notes: [] }), { previews: { meeting_turnout: answer(without("2026-12"), finishedWeeks) } });
    fireEvent.click(card.getByRole("button", { name: /^Compare months/ }));
    fireEvent.change(card.getByLabelText("Compare with"), { target: { value: "meeting_turnout" } });
    expect(await card.findByText("Meeting check-ins:")).toBeVisible();
    expect(card.getByText(/Dec 2026 is left out for now because its weekly count is not done yet\./)).toBeVisible();
    expect(card.getByText(OPEN.en)).toBeVisible();
    expect(card.queryByText(/don’t line up/)).toBeNull();
  });

  it("does not let the chart change its audience over a note on the running month", async () => {
    at(FRIDAY);
    const api = createPulseApi(client(row(without("2027-01"), { notes: [{ month: "2027-01", text: "Rally", shared: false, revision: 1 }] })));
    const [chart] = await api.list("member");
    expect(api.notes.hasNotes(ID, chart)).toBe(true);
  });

  it("says it in the explorer’s details and in a chart shared in a message", async () => {
    at(FRIDAY);
    const connection = client(row([]), { meeting_turnout: answer(without("2026-12"), finishedWeeks), published_actions: answer(without("2027-01"), finishedMonths) });
    connection.rpc.mockImplementation(((base) => async (name, args) => name === "list_pulse_charts" ? { data: [] } : base(name, args))(connection.rpc.getMockImplementation()));
    const view = render(<LanguageProvider lang="en"><PulseExplorer api={createPulseApi(connection)} hat="member" now={() => new Date(FRIDAY)} organizationName="Tamarack Valley Human Services" /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /^Open details · .*sign-ups/i }));
    const detail = within(document.querySelector(".pulse-detail"));
    expect(await detail.findByText(OPEN.en)).toBeVisible();
    fireEvent.click(detail.getByRole("button", { name: "Table view" }));
    expect(detail.getByText(OPEN.en)).toBeVisible();
    view.unmount();
    render(<LanguageProvider lang="en"><SharedChartContext.Provider value={{ client: client(row(without("2027-01"), { owned: false, notes: [] })), hat: "member", scope: "a" }}><SharedChart id={ID} /></SharedChartContext.Provider></LanguageProvider>);
    expect(await screen.findByRole("slider")).toHaveAttribute("aria-valuetext", "Dec 2026: 70 (+1 vs. Nov 2026)");
    expect(screen.getByText(OPEN.en)).toBeVisible();
  });

  // In Spanish the sentence comes from the chart's flag alone, not from the server's words.
  it("says in Spanish, in a message too, that only finished months are counted", async () => {
    at(FRIDAY);
    render(<LanguageProvider lang="es"><SharedChartContext.Provider value={{ client: client(row(without("2027-01"), { owned: false, notes: [] })), hat: "member", scope: "a" }}><SharedChart id={ID} /></SharedChartContext.Provider></LanguageProvider>);
    expect(await screen.findByText(/de meses que ya terminaron\. Se excluyen borradores privados/)).toBeVisible();
  });
});

describe("the other places a chart is shown", () => {
  it("a chart shared in a message keeps its goal and shared note", async () => {
    at(FRIDAY);
    const row = chartRow(without("2026-12"), { owned: false, notes: [{ month: "2026-11", text: "Bargaining update", shared: true }] });
    render(<LanguageProvider lang="en"><SharedChartContext.Provider value={{ client: client(row), hat: "member", scope: "a" }}><SharedChart id={ID} /></SharedChartContext.Provider></LanguageProvider>);
    const slider = await screen.findByRole("slider");
    expect(screen.getByText("Goal: 65")).toBeVisible();
    expect(screen.getByText(/Dec 2026 is left out for now/)).toBeVisible();
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(screen.getByText(/Bargaining update/)).toBeVisible();
  });

  it("the explorer’s card, details and table say it too", async () => {
    at(FRIDAY);
    const connection = client(chartRow([]), { meeting_turnout: answer(without("2026-12"), finishedWeeks), published_actions: answer(without()) });
    connection.rpc.mockImplementation(((base) => async (name, args) => name === "list_pulse_charts" ? { data: [] } : base(name, args))(connection.rpc.getMockImplementation()));
    render(<LanguageProvider lang="en"><PulseExplorer api={createPulseApi(connection)} hat="member" now={() => new Date(FRIDAY)} organizationName="Tamarack Valley Human Services" /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Open details · Meeting check-ins" }));
    const detail = within(document.querySelector(".pulse-detail"));
    expect(await detail.findByText(/Dec 2026 is left out for now/)).toBeVisible();
    fireEvent.click(detail.getByRole("button", { name: "Table view" }));
    expect(detail.getByRole("table")).toBeVisible();
    expect(detail.getByText(/Dec 2026 is left out for now/)).toBeVisible();
  });
});
