import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// #16695: the caseload's bulk tools are one download. When it failed, the bar
// and every row said so, each with its own Try again.
const tools = vi.hoisted(() => ({
  down: true,
  part(component) {
    if (tools.down) throw new TypeError("Failed to fetch dynamically imported module: CaseBulkActions");
    return component;
  },
}));
vi.mock("../src/components/CaseBulkActions.jsx", () => ({
  get CaseBulkActions() { return tools.part(() => <button type="button">Bulk bar</button>); },
  get CaseSelectBox() { return tools.part(({ label }) => <input type="checkbox" aria-label={label} />); },
}));

const caseload = ["1", "2", "3"].map((id) => ({
  id: `case-${id}`, subjectUserId: `member-${id}`, reference: `GR-${id}`, title: "Overtime",
  memberName: `Member ${id}`, status: "active", step: "Intake", updates: [],
}));

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it.each([["en", "Try again", "Part of the app didn't load", "Loading…"], ["es", "Reintentar", "Una parte de la aplicación no se cargó", "Cargando…"]])(
  "shows one message and one Try again for the whole caseload (%s)", async (lang, retry, failed, loading) => {
    // A download that worked stays for the document, so each case starts afresh.
    vi.resetModules();
    tools.down = true;
    const { LanguageProvider } = await import("../src/lib/LanguageContext.jsx");
    await (await import("../src/lib/i18n.js")).loadLanguage(lang);
    const { StewardView } = await import("../src/views/StewardView.jsx");
    const api = { loadDesk: async () => ({ kpis: {}, caseload, queue: [], threads: [], broadcasts: [], formsInbox: [] }) };
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-a" }, events: [] }} accessActor={{ id: "steward-a" }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
    await screen.findByText("Member 1");
    const panel = within(document.getElementById("steward-caseload"));
    await panel.findAllByText(new RegExp(failed), {}, { timeout: 4000 });
    // Count only once every download here has ended.
    await waitFor(() => expect(panel.queryByText(loading)).toBeNull(), { timeout: 4000 });
    expect(panel.getAllByText(new RegExp(failed))).toHaveLength(1);
    expect(panel.getAllByRole("button", { name: retry })).toHaveLength(1);
    tools.down = false;
    fireEvent.click(panel.getByRole("button", { name: retry }));
    await waitFor(() => expect(panel.getAllByRole("checkbox", { name: /GR-\d/ })).toHaveLength(3), { timeout: 4000 });
    expect(panel.queryByText(new RegExp(failed))).toBeNull();
    await waitFor(() => expect(panel.getByRole("button", { name: "Bulk bar" })).toHaveFocus());
  },
);
