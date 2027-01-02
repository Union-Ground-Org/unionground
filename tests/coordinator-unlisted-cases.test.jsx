import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readUnlistedCaseCount, unlistedCaseCount } from "../src/features/coordinatorCaseload/useUnlistedCaseCount.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { loadCoordinatorCaseload } from "../src/lib/memberApi.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// The desk counts an open case its list does not hold. One line says how many
// and what to do; it names no case and no reason, and is silent when unsure.
afterEach(() => { cleanup(); vi.restoreAllMocks(); clearDeviceParityState(); });

const ME = "coordinator-jordan";
const cases = (...steps) => steps.map((step, index) => ({ id: `c${index}`, step, subjectUserId: `m${index}` }));
const by = (tally) => Object.entries(tally).map(([step, count]) => ({ step, count }));

describe("the number", () => {
  it("is the difference, step by step", () => {
    expect(unlistedCaseCount(by({ Intake: 2, "Step 1": 2 }), cases("Intake", "Step 1"), ME)).toBe(2);
    expect(unlistedCaseCount(by({ Intake: 1, "Step 1": 1 }), cases("Intake", "Step 1"), ME)).toBe(0);
  });
  it.each([
    ["no tally was read", null, cases("Intake"), ME],
    ["a step's count is hidden", [{ step: "Intake", count: null }, { step: "Step 1", count: 3 }], cases("Step 1"), ME],
    ["a step lists more than it counts", by({ Intake: 5, "Step 1": 1 }), cases("Step 1", "Step 1"), ME],
    ["the reader's own case is on the list", by({ Intake: 3 }), [{ id: "own", step: "Intake", subjectUserId: ME }], ME],
    ["nobody is known to be reading", by({ Intake: 3 }), cases("Intake"), undefined],
  ])("is 0 when %s", (_, tally, listed, reader) => expect(unlistedCaseCount(tally, listed, reader)).toBe(0));

  const reads = (before, tally, after) => ({ loadCaseload: vi.fn().mockResolvedValueOnce(before).mockResolvedValueOnce(after), loadKpis: vi.fn(async () => ({ kpis: { byStep: tally } })) });
  it("is certain only while the list on the screen is whole and stays the same", async () => {
    const list = { cases: cases("Intake"), capped: false };
    const tally = by({ Intake: 2 });
    expect(await readUnlistedCaseCount(reads(list, tally, list), ME, list.cases)).toBe(1);
    expect(await readUnlistedCaseCount(reads(list, tally, list), ME, cases("Intake", "Step 1"))).toBe(0);
    // A case closed, opened or moved while the count was read.
    expect(await readUnlistedCaseCount(reads({ cases: cases("Intake", "Intake"), capped: false }, tally, list), ME, list.cases)).toBe(0);
    expect(await readUnlistedCaseCount(reads({ cases: cases("Step 1"), capped: false }, tally, list), ME, list.cases)).toBe(0);
    expect(await readUnlistedCaseCount(reads(list, tally, { ...list, capped: true }), ME, list.cases)).toBe(0);
  });
  it("gets each case's step from the list's own read", async () => {
    const query = new Proxy({}, { get: (_, key) => key === "then" ? (resolve) => Promise.resolve({ data: [], error: null }).then(resolve) : () => query });
    const client = { rpc: async () => ({ data: [{ id: "c1", user_id: "m1", step: "Step 2", status: "active" }], error: null }), from: () => query };
    expect((await loadCoordinatorCaseload(client)).cases[0]).toMatchObject({ id: "c1", step: "Step 2", subjectUserId: "m1" });
  });
});

describe("the line under the list", () => {
  const LINE = /not in this list right now|no aparecen? en esta lista/;
  async function renderDesk({ missing = 1, lang = "en", api: extra = {}, page = {} } = {}) {
    const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    for (const item of desk.cases) item.subjectUserId = `member-${item.id}`;
    const open = desk.cases.filter((item) => item.status === "active");
    const tally = new Map();
    for (const item of open) tally.set(item.step, (tally.get(item.step) ?? 0) + 1);
    tally.set(open[0].step, tally.get(open[0].step) + missing);
    const kpis = { ...desk.kpis, openCases: null, byStep: [...tally].map(([step, count]) => ({ step, count })) };
    const api = {
      loadDesk: vi.fn(async () => ({ ...desk, kpis, ...page })), loadKpis: vi.fn(async () => ({ kpis })),
      loadCaseload: vi.fn(async () => ({ cases: open, capped: false, overdueUnavailable: false })),
      loadCases: vi.fn(async () => ({ cases: [], nextCursor: null })), ...extra,
    };
    render(<LanguageProvider lang={lang}><CoordinatorView data={{ member: { id: ME, initials: "JP", chapterId: "ch-1", organizationId: "org-1" } }} api={api} /></LanguageProvider>);
    await waitFor(() => expect(document.querySelectorAll(".case-list__open").length).toBeGreaterThan(0));
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    return { api, open };
  }

  it.each([
    ["en", 1, "1 open issue is counted but is not in this list right now. Ask your campaign's committee members or an Admin about it, and check here again later."],
    ["en", 3, "3 open issues are counted but are not in this list right now. Ask your campaign's committee members or an Admin about them, and check here again later."],
    ["es", 1, "1 asunto abierto está contado, pero ahora no aparece en esta lista. Pregunta por él a los miembros del comité de tu campaña o a un Administrador/a, y vuelve a mirar aquí más tarde."],
    ["es", 2, "2 asuntos abiertos están contados, pero ahora no aparecen en esta lista. Pregunta por ellos a los miembros del comité de tu campaña o a un Administrador/a, y vuelve a mirar aquí más tarde."],
  ])("says it in %s for %i", async (lang, missing, line) => {
    await renderDesk({ lang, missing });
    const said = await screen.findByText(line);
    expect(said).toHaveAttribute("role", "status");
    expect(said.closest("#coordinator-cases")).not.toBeNull();
    // Neither the reason nor anything about the person.
    expect(line).not.toMatch(/another campaign|other campaign|two campaigns|otro campaña|Worker|Trabajador/i);
  });

  it("reads nothing more and says nothing while count and list agree", async () => {
    const { api: agreed } = await renderDesk({ missing: 0 });
    expect(screen.queryByText(LINE)).toBeNull();
    const reads = [agreed.loadCaseload.mock.calls.length, agreed.loadKpis.mock.calls.length];
    cleanup();
    const { api: apart } = await renderDesk({ missing: 1 });
    expect([apart.loadCaseload.mock.calls.length, apart.loadKpis.mock.calls.length]).toEqual([reads[0] + 2, reads[1] + 1]);
  });

  it.each([
    ["the check fails", { api: { loadCaseload: vi.fn(async () => { throw new Error("offline"); }) } }],
    ["the list has changed since it was drawn", { api: { loadCaseload: vi.fn(async () => ({ cases: [], capped: false })) } }],
    ["more pages wait on the server", { page: { nextCursor: { deadline: "2027-01-01", id: "x" } } }],
  ])("says nothing when %s", async (_, options) => {
    await renderDesk(options);
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it("goes while the list is filtered and comes back with the whole list", async () => {
    const { open } = await renderDesk();
    expect(await screen.findByText(LINE)).toBeInTheDocument();
    const search = document.querySelector(".gq-search__input");
    fireEvent.change(search, { target: { value: open[0].reference } });
    expect(screen.queryByText(LINE)).toBeNull();
    fireEvent.change(search, { target: { value: "" } });
    expect(await screen.findByText(LINE)).toBeInTheDocument();
  });
});
