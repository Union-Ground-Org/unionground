import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createPulseApi } from "../src/features/pulse/pulseApi.js";
import { createPreviewPulseApi } from "../src/features/pulse/pulsePreview.js";
import { liveNotes, noteTextAllowed } from "../src/features/pulse/pulseTimeline.js";
import { PulseNotes } from "../src/features/pulse/ui/PulseNotes.jsx";
import { PulseChartStudio } from "../src/features/pulse/ui/PulseSavedCharts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const preview = () => createPreviewPulseApi({ now: () => new Date("2026-11-15T12:00:00Z") });
const month = "2026-11";

describe("saved chart context", () => {
  it("recomputes a completed point’s reference using only months before it", async () => {
    const api = preview();
    const [chart] = await api.list("admin");
    await api.save("admin", { ...chart, goal: 145, spec: { ...chart.spec, period: "12m" } });
    render(<LanguageProvider lang="en"><PulseChartStudio api={api} hat="admin" /></LanguageProvider>);
    const card = within((await screen.findByText("Campaign sign-ups")).closest("li"));
    const slider = card.getByRole("slider");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(card.getByText(/six months before Oct 2026: 123/)).toBeVisible();
    expect(card.getByText("3 below goal")).toBeVisible();
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(card.getByText(/six months before Sep 2026: 119/)).toBeVisible();
    fireEvent.keyDown(slider, { key: "Home" });
    expect(card.queryByText(/six months before/)).toBeNull();
  });

  it("refuses a preview note for a recipient outside the permitted level", async () => {
    const api = preview();
    const [chart] = await api.list("admin");
    await api.save("admin", { ...chart, spec: { ...chart.spec, level: "local" } });
    const [local] = await api.list("admin");
    const note = api.notes.change("admin", local, month, 0, "save", "Local event");
    api.notes.change("admin", local, month, note.revision, "publish", note.text);
    expect(() => api.notes.read("member", local, month, true)).toThrow();
    expect(api.notes.read("admin", local, month, true)).toEqual({ month, text: note.text });
  });

  it("retains month drafts, reviews the saved text and withdraws a published note", async () => {
    const api = preview();
    render(<LanguageProvider lang="en"><PulseChartStudio api={api} hat="admin" /></LanguageProvider>);
    const card = within((await screen.findByText("Campaign sign-ups")).closest("li"));
    const click = (name) => fireEvent.click(card.getByRole("button", { name }));
    const slider = card.getByRole("slider");
    click(/Add note/);
    const input = card.getByRole("textbox");
    fireEvent.change(input, { target: { value: "🗓".repeat(101) } });
    click("Save privately");
    expect(card.getByText((text, node) => SPOKEN(text, node) && node.matches("[data-spoken]")).textContent).toContain("100");
    expect(input).toHaveValue("🗓".repeat(101));
    fireEvent.change(input, { target: { value: "Planning session" } });
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(card.queryByRole("textbox")).toBeNull();
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(card.getByRole("textbox")).toHaveValue("Planning session");
    click("Save privately");
    click("Review and share");
    expect(card.getByText(/Share this exact note for Nov 2026/)).toHaveTextContent("My campaign");
    expect(card.getByText("Planning session")).toBeVisible();
    click("Share in preview");
    expect(card.getByText(/Shared with: My campaign/)).toBeVisible();
    click("Make private");
    expect(card.getByText(/Nov 2026 · Only me/)).toBeVisible();
    click("Remove note");
    click("Remove note");
    expect(card.queryByText("Planning session")).toBeNull();
  });

  it("writes a live goal after the chart it saved and never sends notes in the chart save", async () => {
    const rpc = vi.fn(async (name) => ({ data: name === "save_pulse_chart" ? "chart-id" : { goal: 130 } }));
    const api = createPulseApi({ rpc });
    const [chart] = await preview().list("admin");
    await api.save("admin", { ...chart, goal: 130, notes: ["not for export"] });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["save_pulse_chart", "set_pulse_chart_goal"]);
    expect(rpc.mock.calls[0][1]).toEqual({
      p_id: chart.id, p_title: chart.title, p_scope: chart.scope, p_spec: chart.spec,
      p_pinned: true, p_home: false, p_hat: "admin",
    });
    expect(rpc.mock.calls[1][1]).toEqual({ p_id: "chart-id", p_goal: 130, p_hat: "admin" });
    rpc.mockClear();
    await api.save("admin", { ...chart, title: "Renamed" });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["save_pulse_chart"]);
    await api.save("admin", { ...chart, goal: null });
    expect(rpc.mock.calls.at(-1)).toEqual(["set_pulse_chart_goal", { p_id: "chart-id", p_goal: null, p_hat: "admin" }]);
    await expect(api.save("admin", { ...chart, goal: 1000 })).rejects.toThrow();
  });

  it("reports a goal failure after a saved chart without a refusal code, so the create key is kept", async () => {
    const refusal = { code: "55P03", message: "lock not available" };
    const rpc = vi.fn(async (name) => (name === "save_pulse_chart" ? { data: "chart-id" } : { error: refusal }));
    const api = createPulseApi({ rpc });
    const [chart] = await preview().list("admin");
    const failure = await api.save("admin", { ...chart, id: null, goal: 12, createKey: "key-1" }).catch((error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure.cause.code).toBeUndefined();
    expect(failure.cause).toMatchObject({ goalFailed: true });
    expect(failure.cause.cause.cause).toBe(refusal);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_id: null, p_create_key: "key-1" });
  });

  it("applies the server's note rule before writing and counts only notes in the chart's window", async () => {
    for (const text of ["Walkout", "  Turnout fell 50%  ", "Huelga: 5 días", "x".repeat(100), "🗓".repeat(100)]) expect(noteTextAllowed(text)).toBe(true);
    for (const text of ["", "   ", "x".repeat(101), "Walkout\n", "a\tb", "Turnout < 50%", "a > b", "bell\u0007", "c1\u0085"]) {
      expect(noteTextAllowed(text)).toBe(false);
    }
    const [base] = await preview().list("admin");
    const write = vi.fn();
    const notes = liveNotes(write);
    await expect(notes.change("admin", { ...base, notes: [] }, month, 0, "save", "Turnout < 50%")).rejects.toThrow("Invalid note.");
    expect(write).not.toHaveBeenCalled();
    const gone = { ...base, notes: [{ month: "2025-01", text: "Out of the window", shared: false, revision: 1 }] };
    expect(gone.figures.rows.some((row) => row.label === "2025-01")).toBe(false);
    expect(notes.hasNotes(gone.id, gone)).toBe(false);
    expect(notes.hasNotes(base.id, { ...base, notes: [{ month, text: "In the window", shared: false, revision: 1 }] })).toBe(true);
  });

  it("reads live notes and goals from the list, never from a download read", async () => {
    const [chart] = await preview().list("admin");
    const row = { ...chart, figures: { rows: chart.figures.rows, privacyFloor: 25, withheld: false, person: false, countedFrom: chart.figures.countedFrom } };
    const notes = [
      { month, text: "Contract talks", shared: false, revision: 2 },
      { month: "2026-10", text: "x".repeat(101), shared: false, revision: 1 },
      { month: "2026-09", text: "", shared: false, revision: 4 },
    ];
    const rpc = vi.fn(async (name) => ({ data: name === "list_pulse_charts" ? [{ ...row, notes, goal: 140 }] : { ...row, notes, goal: 140 } }));
    const api = createPulseApi({ rpc });
    const [listed] = await api.list("admin");
    expect(listed.notes).toEqual([notes[0], notes[2]]);
    expect(listed.goal).toBe(140);
    expect(api.notes.read("admin", listed, month)).toEqual({ text: "Contract talks", shared: false, revision: 2 });
    expect(api.notes.read("admin", listed, month, true)).toBeNull();
    const exported = await api.readForExport("admin", chart.id);
    expect(exported).not.toHaveProperty("notes");
    expect(exported).not.toHaveProperty("goal");
  });

  it("changes a live note only through the server and refuses a stale or unverified answer", async () => {
    const [base] = await preview().list("admin");
    const chart = { ...base, notes: [{ month, text: "Contract talks", shared: false, revision: 2 }] };
    const write = vi.fn(async (hat, id, at, revision, action, text) => ({ month: at, text: action === "remove" ? "" : text ?? "Contract talks",
      shared: action === "publish", revision: revision + 1 }));
    const notes = liveNotes(write);
    await expect(notes.change("admin", chart, month, 1, "save", "Stale")).rejects.toThrow();
    await expect(notes.change("admin", chart, month, 2, "save", " ")).rejects.toThrow();
    await expect(notes.change("admin", { ...chart, owned: false }, month, 2, "remove")).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
    const shared = await notes.change("admin", chart, month, 2, "publish", "Contract talks");
    expect(write).toHaveBeenLastCalledWith("admin", chart.id, month, 2, "publish", "Contract talks");
    expect(shared).toEqual({ text: "Contract talks", shared: true, revision: 3 });
    expect(notes.read("member", chart, month, true)).toEqual({ month, text: "Contract talks" });
    expect(notes.read("member", { ...chart, owned: false }, month)).toEqual({ month, text: "Contract talks" });
    await notes.change("admin", chart, month, 3, "remove");
    expect(write).toHaveBeenLastCalledWith("admin", chart.id, month, 3, "remove", null);
    expect(notes.hasNotes(chart.id, chart)).toBe(false);
    write.mockResolvedValueOnce({ month, text: "Late", shared: false, revision: 4 });
    await expect(notes.change("admin", chart, month, 4, "save", "Late")).rejects.toThrow("Note could not be verified.");
  });

  it("waits for the server, keeps the draft on a refusal and shows only published notes to the audience", async () => {
    const [base] = await preview().list("admin");
    const chart = { ...base, notes: [] };
    let answer;
    const notes = liveNotes(() => new Promise((resolve, reject) => { answer = { resolve, reject }; }));
    const copy = { scopes: { personal: "Only me", chapter: "My campaign", organization: "Organization staff" }, cancel: "Cancel" };
    const view = render(<LanguageProvider lang="en"><PulseNotes timeline={{ chart, hat: "admin", copy, notes }} month={month} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: /Add note/ }));
    expect(screen.getByText(/Only you can see this note until you share it/)).toBeVisible();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Vote night" } });
    fireEvent.click(screen.getByRole("button", { name: "Save privately" }));
    expect(screen.getByText("Saving the note…")).toBeVisible();
    await act(async () => answer.reject(new Error("refused")));
    expect(screen.getByRole("textbox")).toHaveValue("Vote night");
    expect(screen.getByText(/The chart or note changed/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save privately" }));
    await act(async () => answer.reject(Object.assign(new Error("refused"), { cause: { code: "22023", message: "note limit reached" } })));
    expect(screen.getByText(/Remove a note before adding another/)).toHaveTextContent("120 months");
    expect(screen.getByRole("textbox")).toHaveValue("Vote night");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Vote < night" } });
    fireEvent.click(screen.getByRole("button", { name: "Save privately" }));
    expect(screen.getByText(/can’t include < or >/)).toBeVisible();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Vote\nnight" } });
    expect(screen.getByRole("textbox")).toHaveValue("Vote night");
    fireEvent.click(screen.getByRole("button", { name: "Save privately" }));
    await act(async () => answer.reject(Object.assign(new Error("refused"), { cause: { code: "22023", message: "invalid note" } })));
    expect(screen.getByText(/can’t include < or >/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save privately" }));
    await act(async () => answer.resolve({ month, text: "Vote night", shared: false, revision: 1 }));
    expect(screen.getByText("Note saved. Only you can see it.")).toBeVisible();
    expect(screen.getByText(/Nov 2026 · Only me/)).toBeVisible();
    view.rerender(<LanguageProvider lang="en"><PulseNotes timeline={{ chart: { ...chart, owned: false }, hat: "member", copy, notes }} month={month} /></LanguageProvider>);
    expect(screen.queryByText("Vote night")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps private text separate from charts, sharing and exports, including after a revision", async () => {
    const api = preview();
    const [chart, mine] = await api.list("admin");
    const audience = () => api.notes.read("member", chart, month, true);
    const note = api.notes.change("admin", chart, month, 0, "save", "Contract talks");
    expect(audience()).toBeNull();
    expect(JSON.stringify(await api.list("admin"))).not.toContain(note.text);
    expect(JSON.stringify(await api.readForExport("admin", chart.id))).not.toContain(note.text);
    expect(() => api.notes.change("admin", chart, month, note.revision, "publish", "Altered")).toThrow();
    const shared = api.notes.change("admin", chart, month, note.revision, "publish", note.text);
    expect(audience()).toEqual({ month, text: note.text });
    const revised = api.notes.change("admin", chart, month, shared.revision, "save", "Rescheduled");
    expect(audience()).toBeNull();
    expect(() => api.notes.change("admin", chart, month, note.revision, "publish", note.text)).toThrow();
    expect(() => api.notes.read("admin", mine, month, true)).toThrow();
    expect(() => api.notes.change("admin", mine, month, 0, "publish", "Private")).toThrow();
    expect(() => api.notes.change("admin", chart, "2026-01", 0, "save", "Outside")).toThrow();
    await expect(api.save("admin", { ...chart, scope: "organization" })).rejects.toThrow();
    await api.archive(chart.id);
    expect(() => api.notes.read("admin", chart, month)).toThrow();
    await api.restore(chart.id);
    expect(api.notes.read("admin", chart, month)).toEqual(revised);
    api.notes.change("admin", chart, month, revised.revision, "remove");
    expect(api.notes.read("admin", chart, month).text).toBe("");
    expect(() => api.notes.change("admin", chart, month, 0, "save", "Late reply")).toThrow();
  });

  it("keeps a goal on a pin change, rejects scope drift and supports explicit clearing", async () => {
    const api = preview();
    const [chart] = await api.list("admin");
    await api.save("admin", { ...chart, goal: 125 });
    await api.save("admin", { ...chart, home: true });
    const [updated] = await api.list("admin");
    expect(updated.goal).toBe(125);
    for (const goal of [-1, 0, 1000, 25.1]) await expect(api.save("admin", { ...chart, goal })).rejects.toThrow();
    await expect(api.save("admin", { ...chart, scope: "organization" })).rejects.toThrow();
    await api.save("admin", { ...chart, goal: null });
    expect((await api.list("admin"))[0]).not.toHaveProperty("goal");
  });
});
