import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadStewardDesk } from "../src/lib/memberApi.js";
import { StewardView } from "../src/views/StewardView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

const summary = { queue: [], threads: [], broadcasts: [], formsInbox: [], caseload: [],
  kpis: { openRequests: 7, membersCovered: 38, awaitingReply: 2, broadcasts30d: 3 } };

function tableResult(result) {
  const chain = new Proxy({}, { get: (_, key) => key === "then"
    ? (...args) => Promise.resolve(result).then(...args) : () => chain });
  return chain;
}

describe("Committee worker initial overview reads", () => {
  it("finishes the overview without starting hidden desk queues or an unnecessary fallback count", async () => {
    const rpc = vi.fn((name) => Promise.resolve({ data: name === "get_steward_desk_kpis"
      ? [{ open_requests: 7, awaiting_reply: 2, broadcasts_30d: 3 }]
      : name === "get_steward_chapter_member_count" ? 38 : [], error: null }));
    const from = vi.fn(() => tableResult({ data: [], error: null }));
    const desk = await loadStewardDesk({ rpc, from }, { overviewOnly: true });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["get_steward_desk_kpis", "get_steward_chapter_member_count"]);
    expect(from).not.toHaveBeenCalled();
    expect(desk.kpis).toEqual(summary.kpis);
  });

  it("reads the new caseload and hides the old rows when the chapter changes", async () => {
    const path = "/m/steward/caseload";
    window.history.replaceState({}, "", path);
    const replacement = Promise.withResolvers();
    const item = { id: "case-a", reference: "GR-A", title: "Prior campaign issue", status: "active", step: "Intake", updates: [] };
    const loadDesk = vi.fn().mockResolvedValueOnce({ ...summary, caseload: [item] }).mockReturnValueOnce(replacement.promise);
    const tree = (chapterId) => <WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()}>
      <StewardView data={{ member: { id: "steward-1", chapterId } }} api={{ loadDesk }} onNotice={vi.fn()} />
    </WorkspacePages>;
    const view = render(tree("chapter-1"));
    expect(await screen.findByText("Prior campaign issue")).toBeVisible();
    view.rerender(tree("chapter-2"));
    expect(loadDesk).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Prior campaign issue")).not.toBeInTheDocument();
    await act(async () => { replacement.resolve(summary); });
    expect(await screen.findByText(/No issues are assigned to you right now/)).toBeVisible();
  });

  it("loads a fallback count only after the campaign count fails and keeps unavailable KPIs honest", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "57014" } });
    const select = vi.fn(() => tableResult({ data: [], count: 19, error: null }));
    const from = vi.fn(() => ({ select }));
    const desk = await loadStewardDesk({ rpc, from }, { overviewOnly: true });
    expect(desk.kpis).toEqual({ openRequests: null, membersCovered: 19, membersCoveredIsEstimate: true, awaitingReply: null, broadcasts30d: null, unavailable: true });
    expect(from).toHaveBeenCalledExactlyOnceWith("member_profiles");
    expect(select).toHaveBeenCalledExactlyOnceWith("id", { count: "estimated", head: true });
  });


  it("clears a failed legacy fallback when refreshed rows carry their own scoped counts", async () => {
    const initial = { ...summary, broadcasts: [{ id: "b1", title: "Campaign notice", body: "Read the notice.",
      publishedAt: "2026-11-01T12:00:00Z", retracted: false, readCount: null }] };
    const fallback = vi.fn().mockRejectedValue(new Error("temporarily unavailable"));
    const api = { loadDesk: vi.fn().mockResolvedValue(initial), getBroadcastReadCounts: fallback };
    const tree = (reader) => <StewardView data={{ member: {}, events: [] }} api={reader} onNotice={vi.fn()} />;
    const view = render(tree(api));
    await screen.findByText("Read counts for the newest broadcasts could not be loaded.");
    expect(fallback).toHaveBeenCalledTimes(1);
    view.rerender(tree({ ...api, loadDesk: vi.fn().mockResolvedValue({ ...initial,
      broadcasts: [{ ...initial.broadcasts[0], readCount: 4 }] }) }));
    await screen.findByText("Read by 4 workers", { exact: false });
    // Row adoption commits before the passive effect clears the old fallback error.
    await waitFor(() => expect(screen.queryByText("Read counts for the newest broadcasts could not be loaded.")).toBeNull());
  });

  it("opens an overview next action through the full caseload's existing case link", async () => {
    window.history.replaceState({}, "", "/m/steward");
    const navigate = vi.fn(), onNotice = vi.fn();
    const rpc = vi.fn((name) => Promise.resolve({ data: name === "get_case_queue_next_actions"
      ? { enabled: true, items: [{ id: "action-a", kind: "deadline_risk", caseId: "case-a", reference: "GR-A", days: 2 }] }
      : { enabled: false }, error: null }));
    render(<WorkspacePages view="steward" hat="steward" location="/m/steward" navigate={navigate}>
      <StewardView data={{ member: {}, events: [] }} api={{ loadDesk: vi.fn().mockResolvedValue(summary) }}
        onNotice={onNotice} caseSignals={{ client: { rpc }, scopeKey: "desk-a" }} />
    </WorkspacePages>);
    fireEvent.click(await screen.findByRole("button", { name: /Open issue.*GR-A/ }));
    expect(navigate).toHaveBeenCalledWith("steward", "/m/steward/caseload?case=case-a", null, { replace: false });
    expect(onNotice).not.toHaveBeenCalled();
  });


  it.each([
    ["/m/steward", "case"],
    ["/m/steward", "thread"],
    ["/m/steward/caseload", "thread"],
  ])("keeps the complete reader for %s with a direct %s link", async (route, target) => {
    const path = `${route}?${target}=record-a`;
    window.history.replaceState({}, "", path);
    const loadDesk = vi.fn().mockResolvedValue(summary);
    render(<WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()}>
      <StewardView data={{ member: {}, events: [] }} api={{ loadDesk }} onNotice={vi.fn()} />
    </WorkspacePages>);
    if (route === "/m/steward") await screen.findByText("7 open requests · 38 worker profiles you can see");
    await waitFor(() => expect(loadDesk).toHaveBeenCalledExactlyOnceWith({ overviewOnly: false }));
  });

  it("opens a direct caseload case from the focused read while the dashboard is pending", async () => {
    const path = "/m/steward/caseload?case=case-a";
    window.history.replaceState({}, "", path);
    const actor = { id: "steward-a" };
    const item = { id: "case-a", subjectUserId: "member-a", reference: "GR-A", title: "A linked case", status: "active", step: "Intake", updates: [] };
    const otherReads = Promise.withResolvers();
    const loadDesk = vi.fn((options) => options.caseloadOnly
      ? Promise.resolve({ ...summary, caseload: [item] }) : otherReads.promise);
    const recordAccess = vi.fn().mockResolvedValue({ ok: true });
    const loadCaseDashboards = vi.fn(() => otherReads.promise);
    render(<WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()}>
      <StewardView data={{ member: actor, events: [] }} accessActor={actor}
        api={{ loadDesk, loadCaseDashboards, recordAccess }} onNotice={vi.fn()} />
    </WorkspacePages>);

    expect(loadDesk).toHaveBeenCalledExactlyOnceWith({ caseloadOnly: true });
    expect(await screen.findByRole("dialog", { name: "GR-A — A linked case" })).toBeVisible();
    expect(loadCaseDashboards).toHaveBeenCalledTimes(1);
    expect(recordAccess).toHaveBeenCalledExactlyOnceWith(actor, {
      subjectUserId: item.subjectUserId, action: "viewed_case", entityType: "case", entityId: item.id,
    });
  });

  it.each([
    ["en", "/m/steward", "That issue is outside the loaded issue list."],
    ["es", "/m/steward", "Ese asunto está fuera de los asuntos cargados."],
    ["en", "/m/steward/caseload", "That issue is outside the loaded issue list."],
    ["es", "/m/steward/caseload", "Ese asunto está fuera de los asuntos cargados."],
  ])("explains a missing %s case link at %s once the caseload arrives", async (lang, route, explanation) => {
    const path = `${route}?case=unloaded-case`;
    window.history.replaceState({}, "", path);
    let finishDesk;
    const loadDesk = vi.fn(() => new Promise((resolve) => { finishDesk = resolve; }));
    const recordAccess = vi.fn();
    render(<LanguageProvider lang={lang}>
      <WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()}>
        <StewardView data={{ member: {}, events: [] }} api={{ loadDesk, recordAccess }} onNotice={vi.fn()} />
      </WorkspacePages>
    </LanguageProvider>);
    const options = route === "/m/steward/caseload" ? { caseloadOnly: true } : { overviewOnly: false };
    await waitFor(() => expect(loadDesk).toHaveBeenCalledExactlyOnceWith(options));
    expect(screen.queryByText(explanation)).not.toBeInTheDocument();
    await act(async () => { finishDesk(summary); });
    expect(await screen.findByText(explanation)).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(recordAccess).not.toHaveBeenCalled();
  });

  it("names a failed caseload read at the linked overview instead of saying the case is absent", async () => {
    const path = "/m/steward?case=unloaded-case";
    window.history.replaceState({}, "", path);
    const loadDesk = vi.fn().mockResolvedValue({ ...summary, caseloadUnavailable: true });
    render(<WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()}>
      <StewardView data={{ member: {}, events: [] }} api={{ loadDesk }} onNotice={vi.fn()} />
    </WorkspacePages>);
    expect(await screen.findByText("Your issues could not be loaded right now — reload the desk to retry.")).toBeVisible();
    expect(screen.queryByText("That issue is outside the loaded issue list.")).not.toBeInTheDocument();
  });

  it("does not report a followed case link as unavailable after a caseload reload", async () => {
    const path = "/m/steward/caseload?case=case-a";
    window.history.replaceState({}, "", path);
    const item = { id: "case-a", reference: "GR-A", title: "A linked case", status: "active", step: "Intake", updates: [] };
    const loadDesk = vi.fn().mockResolvedValue({ ...summary, caseload: [item] });
    const navigate = vi.fn();
    const onNotice = vi.fn();
    const tree = (api) => <WorkspacePages view="steward" hat="steward" location={path} navigate={navigate}>
      <StewardView data={{ member: {}, events: [] }} api={api} onNotice={onNotice} />
    </WorkspacePages>;
    const view = render(tree({ loadDesk }));
    const dialog = await screen.findByRole("dialog", { name: "GR-A — A linked case" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const nextReader = vi.fn().mockResolvedValue(summary);
    view.rerender(tree({ loadDesk: nextReader }));
    await screen.findByText(/No issues are assigned to you right now/);
    expect(nextReader).toHaveBeenCalledExactlyOnceWith({ caseloadOnly: true });
    expect(window.location.search).toBe("?case=case-a");
    expect(screen.queryByText("That issue is outside the loaded issue list.")).not.toBeInTheDocument();
  });
});
