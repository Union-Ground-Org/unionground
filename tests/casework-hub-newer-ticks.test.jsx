// @vitest-environment jsdom
// #17059: in the Steward's Casework hub only the cases that were sent lose their tick
// when a status change ends. A case ticked meanwhile keeps its own.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const row = (n, more = {}) => ({
  id: `case-${n}`, reference: `GRV-${n}`, title: "Schedule issue", status: "active", case_type: "Scheduling", step: "Intake",
  member: { full_name: `Worker ${n}` }, ...more,
});
const pageOf = (rows, page = 0, total = rows.length) => ({ rows, total, page, pageSize: 50 });
const words = {
  en: { status: "New status", update: "Update selected", next: "Next", search: "Search worker's name, reference or title", apply: "Apply filters",
    count: (n) => `${n} selected`, unknown: "We couldn’t confirm the status change." },
  es: { status: "Nuevo estado", update: "Actualizar selección", next: "Siguiente", search: "Buscar nombre del trabajador, referencia o título", apply: "Aplicar filtros",
    count: (n) => `${n} seleccionados`, unknown: "No pudimos confirmar el cambio de estado." },
};

describe.each(["en", "es"])("newer ticks in the case history of the Issue work hub (%s)", (lang) => {
  const say = words[lang];
  const history = () => document.querySelector("#casework-hub-history");
  const box = (n) => within(history()).getByRole("checkbox", { name: new RegExp(`GRV-${n}\\b`) });
  const button = (name) => within(history()).getByRole("button", { name });

  // GRV-1 is sent and its answer is still out.
  async function send(loadCaseworkHistory) {
    const write = Promise.withResolvers();
    const api = { loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [], drafts: [] }), loadCaseworkHistory, bulkUpdateCases: vi.fn(() => write.promise) };
    render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="ch-1" caseOptions={[]} api={api} /></LanguageProvider>);
    await screen.findByRole("checkbox", { name: /GRV-1\b/ });
    fireEvent.click(box(1));
    fireEvent.change(within(history()).getByLabelText(say.status), { target: { value: "resolved" } });
    fireEvent.click(button(say.update));
    await waitFor(() => expect(api.bulkUpdateCases).toHaveBeenCalledTimes(1));
    expect(api.bulkUpdateCases.mock.calls[0][0]).toEqual(["case-1"]);
    const end = async (settle) => {
      const reads = loadCaseworkHistory.mock.calls.length;
      await act(async () => settle(write));
      await waitFor(() => expect(loadCaseworkHistory.mock.calls.length).toBeGreaterThan(reads));
      await waitFor(() => expect(button(say.update)).not.toHaveAttribute("aria-busy", "true"));
    };
    return { api, end };
  }

  it("keeps a newer tick when the change is saved, and says whose change was told", async () => {
    const { end } = await send(vi.fn(async () => pageOf([row(1), row(2)])));
    fireEvent.click(box(2));
    await end((write) => write.resolve({ told: [{ caseId: "case-1", member: "told", steward: "told" }] }));
    expect(box(1)).not.toBeChecked();
    expect(box(2)).toBeChecked();
    expect(within(history()).getByText(say.count(1))).toBeVisible();
    expect(within(history()).getByRole("status")).toHaveTextContent(/^GRV-1: ./);
  });

  it("keeps a newer tick when the change fails, and names the case it was about", async () => {
    const { end } = await send(vi.fn(async () => pageOf([row(1), row(2)])));
    fireEvent.click(box(2));
    await end((write) => write.reject(new TypeError("Failed to fetch")));
    expect(box(1)).not.toBeChecked();
    expect(box(2)).toBeChecked();
    expect(within(history()).getByRole("alert")).toHaveTextContent(`GRV-1: ${say.unknown}`);
    // With nothing else ticked the words stand alone, as before.
    fireEvent.click(box(2));
    expect(within(history()).getByRole("alert").textContent.startsWith(say.unknown)).toBe(true);
  });

  it("keeps a tick made on another page while the change is saved", async () => {
    const { api, end } = await send(vi.fn(async ({ page }) => (page === 1 ? pageOf([row(3)], 1, 51) : pageOf([row(1), row(2)], 0, 51))));
    fireEvent.click(button(say.next));
    await screen.findByRole("checkbox", { name: /GRV-3\b/ });
    fireEvent.click(box(3));
    await end((write) => write.resolve(1));
    expect(api.loadCaseworkHistory).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
    expect(box(3)).toBeChecked();
    expect(within(history()).getByText(say.count(1))).toBeVisible();
  });

  // Filter X is being read, Y is chosen, the save ends and reads Y, and Y answers first.
  it.each(["answers", "fails"])("keeps a tick made in the newest list when an older reading %s late", async (late) => {
    const older = Promise.withResolvers();
    const load = vi.fn(async ({ search }) => (search === "x" ? older.promise : search === "y" ? pageOf([row(4), row(5)]) : pageOf([row(1), row(2)])));
    const { end } = await send(load);
    const filter = (search) => { fireEvent.change(within(history()).getByLabelText(new RegExp(say.search)), { target: { value: search } }); fireEvent.click(button(say.apply)); };
    filter("x");
    filter("y");
    await end((write) => write.resolve(1));
    fireEvent.click(await screen.findByRole("checkbox", { name: /GRV-4\b/ }));
    const reads = load.mock.calls.length;
    await act(async () => { if (late === "answers") older.resolve(pageOf([row(1)])); else older.reject(new TypeError("Failed to fetch")); });
    // The filter that waited for the older reading still runs, and only it.
    await waitFor(() => expect(load).toHaveBeenCalledTimes(reads + 1));
    expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ search: "y" }));
    expect(within(history()).queryByRole("checkbox", { name: /GRV-1\b/ })).toBeNull();
    expect(within(history()).queryByRole("alert")).toBeNull();
    expect(box(4)).toBeChecked();
    expect(within(history()).getByText(say.count(1))).toBeVisible();
  });

  it("never shows an older list while the newest one is still being read", async () => {
    const older = Promise.withResolvers(); const newest = Promise.withResolvers();
    const load = vi.fn(async ({ search }) => (search === "x" ? older.promise : search === "y" ? newest.promise : pageOf([row(1), row(2)])));
    const { end } = await send(load);
    const filter = (search) => { fireEvent.change(within(history()).getByLabelText(new RegExp(say.search)), { target: { value: search } }); fireEvent.click(button(say.apply)); };
    filter("x");
    filter("y");
    const ended = end((write) => write.resolve(1));
    await waitFor(() => expect(load.mock.calls.at(-1)[0].search).toBe("y"));
    await act(async () => older.resolve(pageOf([row(7)])));
    expect(within(history()).queryByText(/GRV-7\b/)).toBeNull();
    await act(async () => newest.resolve(pageOf([row(4)])));
    await ended;
    expect(box(4)).toBeVisible();
  });

  it("does not count a newer tick whose case has left the list", async () => {
    const load = vi.fn(async () => pageOf([row(1)]));
    load.mockResolvedValueOnce(pageOf([row(1), row(2)]));
    const { end } = await send(load);
    fireEvent.click(box(2));
    await end((write) => write.resolve(1));
    expect(within(history()).queryByText(/GRV-2\b/)).toBeNull();
    expect(within(history()).getByText(say.count(0))).toBeVisible();
  });
});
