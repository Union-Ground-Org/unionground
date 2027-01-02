import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseList } from "../src/components/CaseList.jsx";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { SeniorityPanel } from "../src/features/seniority/SeniorityPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { expectRefusedEveryWay } from "./helpers/blockedPress.js";

afterEach(() => { cleanup(); window.history.replaceState({}, "", "/m/coordinator"); });
const show = (lang, node) => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

describe.each(["en", "es"])("ledger 1594: written blocked-control reasons (%s)", (lang) => {
  const text = (key) => t(lang, key);
  it("keeps an unnamed saved view reachable and explains what enables Save", async () => {
    const api = { listSavedViews: vi.fn().mockResolvedValue([]), saveSavedView: vi.fn(), deleteSavedView: vi.fn() };
    show(lang, <CaseList plane="coordinator" rows={[]} onOpenCase={vi.fn()} savedViewsApi={api} />);
    const save = await screen.findByRole("button", { name: text("caseList.saveView") });
    await waitFor(() => expect(save).not.toHaveAttribute("aria-busy", "true"));
    expectRefusedEveryWay(save, text("caseList.viewNameNeeded"), () => api.saveSavedView.mock.calls.length > 0);
    fireEvent.change(screen.getByLabelText(text("caseList.viewName")), { target: { value: "Morning issues" } });
    expect(save).not.toHaveAttribute("aria-disabled", "true");
  });

  it("describes bargaining/history page boundaries and marks filter reads as busy", async () => {
    const workspaces = Array.from({ length: 11 }, (_, i) => ({ id: `work-${i}`, title: `Workspace ${i}`, status: "live", proposals: [], timeline: [], pulse: [] }));
    const history = { rows: [{ id: "case-1", reference: "CASE-1", title: "Schedule", status: "active", case_type: "Grievance", member: { full_name: "Fictional Member" } }], total: 1, page: 0, pageSize: 50 };
    const api = { loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces, drafts: [], patterns: [] }), loadCaseworkHistory: vi.fn().mockResolvedValue(history) };
    const view = show(lang, <CaseworkHubPanel chapterId="chapter" caseOptions={[]} api={api} />);
    await screen.findByText("Fictional Member");
    const bargaining = view.container.querySelector("#casework-hub-bargaining");
    const historyPanel = view.container.querySelector("#casework-hub-history");
    const previous = lang === "es" ? "Anterior" : "Previous";
    const next = lang === "es" ? "Siguiente" : "Next";
    const firstReason = lang === "es" ? "Estás en la primera página." : "You’re on the first page.";
    const lastReason = lang === "es" ? "Estás en la última página." : "You’re on the last page.";
    expectRefusedEveryWay(within(bargaining).getByRole("button", { name: previous }), firstReason, () => !within(bargaining).queryByText("Workspace 0"));
    fireEvent.click(within(bargaining).getByRole("button", { name: next }));
    expectRefusedEveryWay(within(bargaining).getByRole("button", { name: next }), lastReason, () => !within(bargaining).queryByText("Workspace 10"));
    for (const [name, reason] of [[previous, firstReason], [next, lastReason]]) {
      expectRefusedEveryWay(within(historyPanel).getByRole("button", { name }), reason, () => api.loadCaseworkHistory.mock.calls.length > 1);
    }
    let finish;
    api.loadCaseworkHistory.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const apply = within(historyPanel).getByRole("button", { name: lang === "es" ? "Aplicar filtros" : "Apply filters" });
    fireEvent.click(apply);
    expect(apply).toHaveAttribute("aria-busy", "true");
    const reads = api.loadCaseworkHistory.mock.calls.length;
    fireEvent.click(apply);
    fireEvent.submit(apply.form);
    expect(api.loadCaseworkHistory).toHaveBeenCalledTimes(reads);
    await act(async () => finish(history));
  });

  it("explains the missing import file and an interrupted import before another preview", async () => {
    const api = {
      list: vi.fn().mockResolvedValue({ items: [], nextCursor: null, openQuestions: 0 }),
      listBids: vi.fn().mockResolvedValue({ windows: [], total: 0, nextOffset: null }),
      importRows: vi.fn(async (_chapter, rows, apply) => {
        if (apply) throw new Error("connection lost");
        return { applied: false, saved: 0, rows: rows.map((_, i) => ({ row: i + 1, outcome: "ready", name: "Fictional Member", seniorityDate: "2008-01-15" })) };
      }),
    };
    show(lang, <SeniorityPanel api={api} chapterId="chapter" />);
    const preview = await screen.findByRole("button", { name: text("seniority.importPreview") });
    const csv = "Email,Seniority date\nmember@example.invalid,2008-01-15\n";
    const file = new File([csv], "members.csv", { type: "text/csv" });
    let finishRead;
    Object.defineProperty(file, "text", { value: () => new Promise((resolve) => { finishRead = resolve; }) });
    fireEvent.change(screen.getByLabelText(text("seniority.importFile")), { target: { files: [file] } });
    expectRefusedEveryWay(preview, text("seniority.importChooseFileReason"), () => api.importRows.mock.calls.length > 0);
    await act(async () => finishRead(csv));
    await waitFor(() => expect(preview).not.toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(preview);
    fireEvent.click(await screen.findByRole("button", { name: text("seniority.importApply") }));
    await screen.findByRole("button", { name: text("seniority.importRetry") });
    const writes = api.importRows.mock.calls.length;
    expectRefusedEveryWay(preview, text("seniority.importResumeReason"), () => api.importRows.mock.calls.length !== writes);
  });
});
