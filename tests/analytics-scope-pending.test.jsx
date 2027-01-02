import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildMi1AnalyticsActor } from "../src/lib/mi1AnalyticsWiring.js";
import { AnalyticsCoreView } from "../src/views/AnalyticsCoreView.jsx";
import { composeAnalyticsCore, createPreviewAnalyticsSnapshot, createPreviewAnalyticsViewer } from "../src/features/analytics/index.js";
import { showAnalyticsView } from "./helpers/analyticsView.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const denial = "Export is limited to the Campaign lead, Admin, and Campaign chair roles.";
const checking = { en: "Checking your analytics access…", es: "Comprobando tu acceso a los análisis…" };
const failed = { en: "Your analytics access could not be checked. Try again.", es: "No se pudo comprobar tu acceso a los análisis. Inténtalo de nuevo." };
const reply = (roles = ["admin"]) => ({ data: [{ selected: true, organizationId: ORG, chapterId: "chapter-a", organizationRoles: roles, chapterRoles: [] }], error: null });
const actor = (organizationRoles = ["admin"]) => buildMi1AnalyticsActor({ userId: "admin-a", organizationId: ORG, roles: ["admin"], organizationRoles, selectedHat: "admin", mfaSatisfied: true });
const ready = () => composeAnalyticsCore({ snapshot: createPreviewAnalyticsSnapshot(), viewer: createPreviewAnalyticsViewer({ selectedHat: "admin", roles: ["admin"] }) });
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };

function setup({ lang = "en", viewer = actor(), scope = deferred(), deadline = 10000 } = {}) {
  const client = { rpc: vi.fn(() => scope.promise) };
  const api = { loadDesk: vi.fn().mockResolvedValue(ready()), exportDesk: vi.fn() };
  const tree = (nextViewer = viewer) => <LanguageProvider lang={lang}><AnalyticsCoreView viewer={nextViewer} client={client} api={api} loadDeadlineMs={deadline} /></LanguageProvider>;
  return { ...render(tree()), client, api, scope, tree };
}

describe("analytics waits for a confirmed scope (ledger 1595)", () => {
  it.each([[], ["admin"]])("does not turn fallback grants %j into a permission verdict while pending", async (grants) => {
    const test = setup({ viewer: actor(grants) });
    expect(screen.getByText(checking.en)).toBeInTheDocument();
    expect(screen.queryByText(denial)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export CSV" })).not.toBeInTheDocument();
    expect(test.api.loadDesk).not.toHaveBeenCalled();
    await act(async () => test.scope.resolve(reply()));
    expect(await screen.findByRole("button", { name: "Export CSV" })).toBeInTheDocument();
    expect(test.api.loadDesk.mock.calls[0][0].viewer.organizationRoles).toEqual(["admin"]);
  });

  it.each(["en", "es"])("keeps a failed scope unknown and retries its read before loading data in %s", async (lang) => {
    const test = setup({ lang });
    test.client.rpc.mockResolvedValueOnce(reply());
    await act(async () => test.scope.resolve({ data: null, error: new Error("offline") }));
    expect(await screen.findByText(failed[lang])).toBeInTheDocument();
    expect(screen.queryByText(denial)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export CSV" })).not.toBeInTheDocument();
    expect(test.api.loadDesk).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: lang === "en" ? "Try again" : "Intentar de nuevo" }));
    expect(await screen.findByRole("button", { name: lang === "en" ? "Export CSV" : "Exportar CSV" })).toBeInTheDocument();
    expect(test.client.rpc).toHaveBeenCalledTimes(2);
    expect(test.api.loadDesk).toHaveBeenCalledTimes(1);
  });

  it("only asserts denied export after the scope answers, and keeps it across data failure", async () => {
    const test = setup();
    test.api.loadDesk.mockRejectedValueOnce(new Error("snapshot unavailable"));
    await act(async () => test.scope.resolve(reply(["advisor"])));
    expect(await screen.findByText(denial)).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Analytics could not load" })).toBeInTheDocument();
    expect(screen.queryByText(checking.en)).not.toBeInTheDocument();
  });

  it("bounds a hanging scope read without loading from fallback grants", async () => {
    const test = setup({ deadline: 30 });
    expect(await screen.findByText("Checking your analytics access took too long. Try again.")).toBeInTheDocument();
    expect(test.api.loadDesk).not.toHaveBeenCalled();
    await act(async () => test.scope.resolve(reply()));
    expect(screen.queryByRole("button", { name: "Export CSV" })).not.toBeInTheDocument();
  });

  it("keeps a small group's figures withheld after access is confirmed", async () => {
    const test = setup();
    const model = ready();
    test.api.loadDesk.mockResolvedValue({ ...model, stats: { ...model.stats,
      workplaces: { enoughData: false, reason: "small_group_withheld", minCohort: 25, rows: [] },
    } });
    expect(test.api.loadDesk).not.toHaveBeenCalled();
    await act(async () => test.scope.resolve(reply()));
    await screen.findByRole("button", { name: "Export CSV" });
    showAnalyticsView("Issue categories");
    expect(screen.getByText("This table is hidden: a group has fewer than 25, and showing the others would let its number be worked out from the totals.")).toBeInTheDocument();
  });

  it("starts the new actor pending and ignores the earlier actor's scope reply", async () => {
    const test = setup();
    const next = deferred();
    test.client.rpc.mockImplementationOnce(() => next.promise);
    const nextActor = { ...actor(), userId: "admin-b" };
    test.rerender(test.tree(nextActor));
    expect(screen.getByText(checking.en)).toBeInTheDocument();
    await act(async () => test.scope.resolve(reply(["advisor"])));
    expect(test.api.loadDesk).not.toHaveBeenCalled();
    await act(async () => next.resolve(reply()));
    await waitFor(() => expect(test.api.loadDesk).toHaveBeenCalledTimes(1));
    expect(test.api.loadDesk.mock.calls[0][0].viewer.userId).toBe("admin-b");
  });
});
