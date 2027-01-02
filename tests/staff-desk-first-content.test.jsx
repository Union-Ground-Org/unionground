import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { countKey, t } from "../src/lib/i18n.js";
import { loadAdvisorDesk, loadCoordinatorDesk, loadStewardDesk } from "../src/lib/memberApi.js";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";
import { AdvisorView } from "../src/views/AdvisorView.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

const data = { member: { id: "reader", chapterId: "chapter-1", initials: "FR" }, events: [] };
const caseRow = { id: "case-1", user_id: "member-1", chapter_id: "chapter-1", status: "active", title: "Fixture case", reference: "GR-F1" };
const request = { id: "request-1", user_id: "member-1", status: "requested", member_name: "Fixture requester", created_at: "2026-11-20T14:00:00Z", total_count: 1 };
const kpis = { byStep: [{ step: "Step 1", count: 6 }] };

const advisorOverview = { membersCovered: 87, turnout: { title: "Fixture ballot" }, atRisk: { overdueCases: 2, countsStepDeadlines: true } };

function advisorTree(path, api, { lang = "en", chapterId = "chapter-1" } = {}) {
  const scopedData = { ...data, member: { ...data.member, organizationId: "fictional-org", chapterId } };
  return <LanguageProvider lang={lang}>{page("advisor", path, <AdvisorView data={scopedData} api={api} />)}</LanguageProvider>;
}

const advisorFullReads = ["get_advisor_overview", "get_workload_stats", "get_staff_roster"];

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

function deferred() {
  let resolve;
  const promise = new Promise((land) => { resolve = land; });
  return { promise, resolve };
}

function answer(data) {
  return { data, error: null };
}

function clientFor(replies, tables = {}) {
  const empty = answer([]);
  const inFilter = vi.fn();
  return {
    inFilter,
    rpc: vi.fn((name) => Promise.resolve(replies[name] ?? empty)),
    from: vi.fn((name) => {
      let result = tables[name] ?? empty;
      const query = new Proxy({}, {
        get: (_, key) => key === "then" ? (...args) => Promise.resolve(result).then(...args) : (column, value) => {
          if (key === "eq" && column === "status" && value === "resolved") result = empty;
          if (key === "in") inFilter(name, column, value);
          return query;
        },
      });
      return query;
    }),
  };
}

function page(view, path, child) {
  window.history.replaceState({}, "", path);
  return <WorkspacePages view={view} hat={view} location={path} navigate={vi.fn()}>{child}</WorkspacePages>;
}

it("shows Advisor chapter health while optional reads are unresolved, then loads the roster on its own page", async () => {
  const workload = deferred();
  const roster = deferred();
  // Record #13252: the desk's figures come from their own period read, so the
  // overview read is marked here by the last ballot's title.
  const client = clientFor({ get_advisor_overview: answer({ turnout: { title: "Ballot 87" } }), get_workload_stats: workload.promise, get_staff_roster: roster.promise });
  const api = { loadDesk: (options) => loadAdvisorDesk(client, options) };
  const tree = (path) => page("advisor", path, <AdvisorView data={data} api={api} />);
  const view = render(tree("/m/advisor/turnout"));
  try {
    await act(async () => {});
    expect(screen.getByText("Ballot 87")).toBeVisible();
    expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["get_advisor_overview"]);
    view.rerender(tree("/m/advisor/leadership"));
    await act(async () => {});
    expect(client.rpc).toHaveBeenCalledWith("get_staff_roster", { p_chapter_only: true });
    expect(screen.getByText("Loading campaign health…")).toHaveAttribute("role", "status");
  } finally {
    await act(async () => { workload.resolve(answer({ enoughData: false })); roster.resolve(answer([])); });
  }
});

it.each(["en", "es"])("uses the loaded Advisor desk across the three narrow pages and back (%s)", async (lang) => {
  const client = clientFor({
    get_advisor_overview: answer(advisorOverview),
    get_workload_stats: answer({ enoughData: false, minSubmitters: 25 }),
    get_staff_roster: answer([]),
  });
  const api = { loadDesk: (options) => loadAdvisorDesk(client, options) };
  const tree = (path) => advisorTree(path, api, { lang });
  const view = render(tree("/m/advisor/workload"));
  await screen.findByText(t(lang, "advisor.workloadNotEnough", { min: 25 }));

  const reads = () => client.rpc.mock.calls.map(([name]) => name);
  expect(reads()).toEqual(advisorFullReads);
  const roundTrip = [
    ["/m/advisor", t(lang, "advisor.kpiCoveragePeople")],
    ["/m/advisor/turnout", "Fixture ballot"],
    ["/m/advisor/risks", `${t(lang, countKey("advisor.riskOverdue", 2), { count: 2 })} ${t(lang, countKey("advisor.riskOverdueHelp", 2))}`],
    ["/m/advisor/workload", t(lang, "advisor.workloadNotEnough", { min: 25 })],
  ];
  const counts = [];
  const waits = [];
  for (const [path, content] of roundTrip) {
    view.rerender(tree(path));
    waits.push(Boolean(screen.queryByText(t(lang, "advisor.loading"))));
    expect(await screen.findByText(content)).toBeVisible();
    counts.push(reads().length);
  }
  expect(counts).toEqual([3, 3, 3, 3]);
  expect(reads()).toEqual(advisorFullReads);
  expect(waits).toEqual([false, false, false, false]);
});

it.each(["en", "es"])("keeps the Advisor's narrow loading and retry after a full read fails (%s)", async (lang) => {
  const failure = { data: null, error: { message: "Unavailable" } };
  const narrow = deferred();
  const replies = { get_advisor_overview: failure };
  const client = clientFor(replies);
  const api = { loadDesk: (options) => loadAdvisorDesk(client, options) };
  const tree = (path) => advisorTree(path, api, { lang });
  const view = render(tree("/m/advisor/workload"));
  const retryLabel = t(lang, "app.tryAgain");
  await screen.findByRole("button", { name: retryLabel });

  replies.get_advisor_overview = narrow.promise;
  view.rerender(tree("/m/advisor/turnout"));
  expect(screen.getByText(t(lang, "advisor.loading"))).toHaveAttribute("role", "status");
  await act(async () => { narrow.resolve(failure); });
  expect(screen.getByText(t(lang, "app.loadFailed"))).toBeVisible();

  replies.get_advisor_overview = answer(advisorOverview);
  fireEvent.click(screen.getByRole("button", { name: retryLabel }));
  expect(await screen.findByText("Fixture ballot")).toBeVisible();
  expect(client.rpc.mock.calls.map(([name]) => name)).toEqual([
    ...advisorFullReads, "get_advisor_overview", "get_advisor_overview",
  ]);
});

it("uses only the Advisor overview when leaving a full read that has not finished", async () => {
  const workload = deferred();
  const replies = { get_advisor_overview: answer(advisorOverview), get_workload_stats: workload.promise };
  const client = clientFor(replies);
  const api = { loadDesk: (options) => loadAdvisorDesk(client, options) };
  const tree = (path) => advisorTree(path, api);
  const view = render(tree("/m/advisor/workload"));
  expect(screen.getByText(t("en", "advisor.loading"))).toBeVisible();

  replies.get_advisor_overview = answer({ atRisk: { overdueCases: 0, countsStepDeadlines: true } });
  view.rerender(tree("/m/advisor/risks"));
  const text = t("en", "advisor.riskNone");
  expect(await screen.findByText(text)).toBeVisible();
  await act(async () => { workload.resolve(answer({ enoughData: false })); });
  expect(screen.getByText(text)).toBeVisible();
  expect(client.rpc.mock.calls.map(([name]) => name)).toEqual([...advisorFullReads, "get_advisor_overview"]);
});

it("never carries Advisor counts across chapter changes or accepts a late response after returning", async () => {
  const full = "/m/advisor/workload";
  const narrow = "/m/advisor/turnout";
  const priorChapter = deferred();
  const currentChapter = deferred();
  const replies = { get_advisor_overview: answer(advisorOverview), get_workload_stats: answer({ enoughData: false }) };
  const client = clientFor(replies);
  const api = { loadDesk: (options) => loadAdvisorDesk(client, options) };
  const tree = (path, chapterId) => advisorTree(path, api, { chapterId });
  const view = render(tree(full, "chapter-1"));
  await screen.findByText(t("en", "advisor.workloadNotEnough", { min: 25 }));
  view.rerender(tree(narrow, "chapter-1"));
  expect(await screen.findByText("Fixture ballot")).toBeVisible();

  replies.get_advisor_overview = priorChapter.promise;
  view.rerender(tree(full, "chapter-2"));
  replies.get_advisor_overview = currentChapter.promise;
  view.rerender(tree(narrow, "chapter-1"));
  await act(async () => { priorChapter.resolve(answer({ turnout: { title: "Ballot 91" } })); });
  expect(screen.queryByText("Fixture ballot")).toBeNull();
  expect(screen.queryByText("Ballot 91")).toBeNull();
  expect(screen.getByText(t("en", "advisor.loading"))).toBeVisible();
  await act(async () => { currentChapter.resolve(answer({ turnout: { title: "Ballot 17" } })); });
  expect(screen.getByText("Ballot 17")).toBeVisible();
  expect(client.rpc.mock.calls.map(([name]) => name)).toEqual([
    ...advisorFullReads, ...advisorFullReads, "get_advisor_overview",
  ]);
});

it.each(["api", "language"])("starts a new narrow Advisor read when the %s changes", async (change) => {
  const replies = { get_advisor_overview: answer(advisorOverview), get_workload_stats: answer({ enoughData: false }) };
  const client = clientFor(replies);
  const api = { loadDesk: (options) => loadAdvisorDesk(client, options) };
  const view = render(advisorTree("/m/advisor/workload", api));
  await screen.findByText(t("en", "advisor.workloadNotEnough", { min: 25 }));

  replies.get_advisor_overview = answer({ turnout: { title: "Ballot 17" } });
  view.rerender(advisorTree("/m/advisor/turnout", change === "api" ? { ...api } : api, { lang: change === "language" ? "es" : "en" }));
  expect(screen.queryByText("Fixture ballot")).toBeNull();
  expect(await screen.findByText("Ballot 17")).toBeVisible();
  expect(client.rpc.mock.calls.map(([name]) => name)).toEqual([...advisorFullReads, "get_advisor_overview"]);
});


it("starts Coordinator case enrichment before the independent KPIs resolve", async () => {
  const aggregates = deferred();
  const client = clientFor({ get_coordinator_kpis: aggregates.promise, list_coordinator_cases: answer([caseRow]) });
  const pending = loadCoordinatorDesk(client);
  try {
    await act(async () => {});
    expect(client.rpc).toHaveBeenCalledWith("list_case_latest_updates", expect.objectContaining({ p_case_ids: ["case-1"] }));
  } finally {
    aggregates.resolve(answer(kpis));
    await pending;
  }
  expect(await pending).toMatchObject({ kpis, cases: [{ id: "case-1" }] });
});

it.each(["/m/coordinator", "/m/coordinator/cases"])("opens the Coordinator list before reading a case's contact log (%s)", async path => {
  const initialContacts = deferred();
  const tables = { member_case_contacts: initialContacts.promise };
  const client = clientFor({
    get_coordinator_kpis: answer({ openCases: 2 }),
    list_coordinator_cases: answer([caseRow, { ...caseRow, id: "case-2", reference: "GR-F2", title: "Second issue" }]),
    get_case_queue_next_actions: answer({ enabled: true, items: [
      { id: "next-1", kind: "deadline_risk", severity: "high", caseId: "case-1", reference: "GR-F1", memberName: "Fixture worker", step: "Step 1", days: 2 },
    ] }),
  }, tables);
  const api = {
    loadDesk: (options) => loadCoordinatorDesk(client, "en", options),
    loadKpis: () => loadCoordinatorDesk(client, "en", { kpisOnly: true }),
  };
  const tree = (location) => page("coordinator", location, <CoordinatorView data={data} api={api} caseSignals={{ client }} />);
  const view = render(tree(path));
  try {
    if (path === "/m/coordinator") {
      const open = await screen.findByRole("button", { name: "Open issue GR-F1" });
      expect(open).toBeEnabled();
      expect(client.from).not.toHaveBeenCalledWith("member_case_contacts");
      fireEvent.click(open);
      view.rerender(tree("/m/coordinator/cases"));
    } else {
      const row = await screen.findByRole("button", { name: /Fixture case/ });
      expect(client.from).not.toHaveBeenCalledWith("member_case_contacts");
      fireEvent.click(row);
    }
    const pendingLog = await screen.findByRole("region", { name: "Contact log" });
    expect(within(pendingLog).getByRole("status")).toBeVisible();
    expect(client.inFilter).toHaveBeenCalledWith("member_case_contacts", "case_id", ["case-1"]);

    await act(async () => { initialContacts.resolve({ data: null, error: { message: "Contact read refused" } }); });
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(within(screen.getByRole("region", { name: "Contact log" })).getByRole("alert")).toBeVisible();
    tables.member_case_contacts = answer([{ id: "contact-1", case_id: "case-1", summary: "Replied by phone", contact_type: "phone", direction: "outbound", contacted_at: "2026-11-20T14:00:00Z" }]);
    fireEvent.click(retry);
    expect(await screen.findByText("Replied by phone")).toBeVisible();
    expect(client.inFilter.mock.calls.filter(([table]) => table === "member_case_contacts")).toEqual([
      ["member_case_contacts", "case_id", ["case-1"]],
      ["member_case_contacts", "case_id", ["case-1"]],
    ]);
  } finally {
    await act(async () => { initialContacts.resolve(answer([])); });
  }
});

it("loads case documents and outcome only after the Coordinator opens the audited case", async () => {
  const fileRead = deferred();
  const outcomeRead = deferred();
  const audit = deferred();
  const tables = { member_case_files: fileRead.promise, member_case_outcomes: outcomeRead.promise };
  const client = clientFor({
    get_coordinator_kpis: answer({ openCases: 2 }),
    list_coordinator_cases: answer([caseRow, { ...caseRow, id: "case-2", reference: "GR-F2", title: "Second issue" }]),
  }, tables);
  const api = {
    loadDesk: (options) => loadCoordinatorDesk(client, "en", options),
    loadKpis: () => loadCoordinatorDesk(client, "en", { kpisOnly: true }),
    openCaseFile: vi.fn(),
    recordAccess: vi.fn(() => audit.promise),
  };
  const actor = { userId: "reader" };
  render(page("coordinator", "/m/coordinator/cases", <CoordinatorView data={data} api={api} accessActor={actor} />));
  try {
    const row = await screen.findByRole("button", { name: /Fixture case/ });
    expect(screen.getByRole("button", { name: /Second issue/ })).toBeVisible();
    fireEvent.click(row);
    expect(api.recordAccess).toHaveBeenCalledExactlyOnceWith(actor, expect.objectContaining({ entityId: "case-1", action: "viewed_case" }));
    expect(client.from).not.toHaveBeenCalledWith("member_case_files");
    expect(client.from).not.toHaveBeenCalledWith("member_case_outcomes");

    await act(async () => { audit.resolve({ ok: true }); });
    const pending = await screen.findByRole("region", { name: t("en", "cases.documents") });
    expect(within(pending).getByRole("status")).toBeVisible();
    expect(screen.getByText("Issue facts")).toBeVisible();
    expect(within(screen.getByRole("region", { name: "Outcome" })).getByRole("status")).toBeVisible();

    await act(async () => { fileRead.resolve({ data: null, error: { message: "Document read refused" } }); });
    const retry = await within(screen.getByRole("region", { name: t("en", "cases.documents") })).findByRole("button", { name: "Try again" });
    expect(within(screen.getByRole("region", { name: t("en", "cases.documents") })).getByRole("alert")).toBeVisible();
    tables.member_case_files = answer([
      { id: "new-file", case_id: "case-1", filename: "Recent evidence.pdf", size_bytes: 1024, created_at: "2026-11-21T14:00:00Z" },
      { id: "old-file", case_id: "case-1", filename: "Earlier evidence.pdf", size_bytes: 1024, created_at: "2026-11-20T14:00:00Z" },
    ]);
    fireEvent.click(retry);
    expect(await screen.findAllByRole("button", { name: /^Open:/ })).toEqual([
      screen.getByRole("button", { name: "Open: Recent evidence.pdf" }),
      screen.getByRole("button", { name: "Open: Earlier evidence.pdf" }),
    ]);
    expect(client.inFilter.mock.calls.filter(([table]) => table === "member_case_files")).toEqual([
      ["member_case_files", "case_id", ["case-1"]], ["member_case_files", "case_id", ["case-1"]],
    ]);
    expect(within(screen.getByRole("region", { name: "Outcome" })).getByRole("status")).toBeVisible();
    expect(client.inFilter).toHaveBeenCalledWith("member_case_outcomes", "case_id", ["case-1"]);
    await act(async () => { outcomeRead.resolve(answer([{ case_id: "case-1", outcome: "settled", summary: "Agreed to restore the shift", recorded_at: "2026-11-20T14:00:00Z" }])); });
    expect(await screen.findByText("Agreed to restore the shift")).toBeVisible();
  } finally {
    await act(async () => { audit.resolve({ ok: true }); fileRead.resolve(answer([])); outcomeRead.resolve(answer([])); });
  }
});

// #13932: a released 26 can be followed by a protected 27. The desk knows
// only that the next count is hidden, not why the guard withheld it.
it.each([
  ["en", "Dashboards", "Hidden", "Hidden to protect a small group. The lists on this desk still show the issues you may open.", "Queue counts: Hidden to protect a small group."],
  ["es", "Paneles", "Oculto", "Oculto para proteger a un grupo pequeño. Las listas de este escritorio siguen mostrando los asuntos que puedes abrir.", "Cifras de la cola: Oculto para proteger a un grupo pequeño."],
])("distinguishes released, protected and unread Coordinator counts on the routed tab (%s)", async (lang, label, hidden, reason, allHidden) => {
  const replies = { list_coordinator_cases: answer([]) };
  const client = clientFor(replies);
  const api = {
    loadDesk: (options) => loadCoordinatorDesk(client, lang, options),
    loadKpis: () => loadCoordinatorDesk(client, lang, { kpisOnly: true }),
    loadCaseDashboards: vi.fn(),
  };
  const tree = (chapterId, counts) => {
    replies.get_coordinator_kpis = answer(counts);
    const scoped = { ...data, member: { ...data.member, chapterId } };
    return <LanguageProvider lang={lang}>{page("coordinator", "/m/coordinator/cases",
      <CoordinatorView data={scoped} api={api} />)}</LanguageProvider>;
  };
  const view = render(tree("released", { openCases: 26, dueThisWeek: 32, inArbitration: 30 }));
  const tab = () => screen.getByRole("link", { name: new RegExp(label) });
  await act(async () => {});
  expect(tab()).toHaveTextContent("26");
  expect(tab()).not.toHaveAttribute("aria-describedby");
  for (const [scope, counts] of [
    ["protected", { openCases: null, dueThisWeek: 32, inArbitration: 30 }],
    ["all", { openCases: null, dueThisWeek: null, inArbitration: null, floor: 40 }],
    ["zero", { openCases: 0, dueThisWeek: 32, inArbitration: 30 }],
    ["partial", { openCases: null }],
  ]) {
    await act(async () => view.rerender(tree(scope, counts)));
    const link = tab();
    link.focus();
    expect(link).toHaveFocus();
    expect(link).toHaveAccessibleName(new RegExp(hidden));
    expect(link).toHaveAccessibleDescription(reason);
    expect(document.getElementById(link.getAttribute("aria-describedby"))).toBeVisible();
    expect(link.querySelector("strong")).toHaveTextContent(hidden);
    if (scope === "all") expect(screen.getByText(allHidden)).toBeVisible();
    if (scope === "protected") expect(view.container.querySelector(".phead__sub")).toHaveTextContent(reason);
    expect(view.container.querySelector(".phead")).not.toHaveTextContent(/\b(25|26|27|40)\b/);
  }
  await act(async () => view.rerender(tree("missing", { dueThisWeek: 32, inArbitration: 30 })));
  expect(tab().querySelector("strong")).toBeNull();
  expect(tab()).not.toHaveAttribute("aria-describedby");
  expect(screen.queryByText(reason)).toBeNull();
});

it("lets a Coordinator act on the Active cases list while the KPI summary is pending", async () => {
  const aggregates = deferred();
  const summary = { openCases: 43, dueThisWeek: 32, inArbitration: 27 };
  const replies = { get_coordinator_kpis: aggregates.promise, list_coordinator_cases: answer([caseRow]) };
  const client = clientFor(replies);
  const api = {
    loadDesk: (options) => loadCoordinatorDesk(client, "en", options),
    loadKpis: () => loadCoordinatorDesk(client, "en", { kpisOnly: true }),
    loadCaseDashboards: vi.fn(),
    recordAccess: vi.fn().mockResolvedValue({ ok: true }),
  };
  const actor = { userId: "reader" };
  render(page("coordinator", "/m/coordinator/cases", <CoordinatorView data={data} api={api} accessActor={actor} />));
  try {
    const open = await screen.findByRole("button", { name: /Fixture case/ });
    const dashboard = screen.getByRole("link", { name: "Dashboards" });
    expect(within(dashboard).queryByText("0")).not.toBeInTheDocument();
    expect(screen.queryByText(/open in your queue/)).not.toBeInTheDocument();
    fireEvent.click(open);
    expect(await screen.findByText("Issue facts")).toBeVisible();
    expect(api.recordAccess).toHaveBeenCalledExactlyOnceWith(actor, expect.objectContaining({ entityId: "case-1", action: "viewed_case" }));

    await act(async () => { aggregates.resolve({ data: null, error: { message: "KPI read refused" } }); });
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(open).toBeVisible();
    replies.get_coordinator_kpis = answer(summary);
    fireEvent.click(retry);
    expect(await screen.findByText(/43 open in your queue/)).toBeVisible();
    expect(dashboard).toHaveTextContent("43");
    expect(open).toHaveAttribute("aria-expanded", "true");
    expect(client.rpc.mock.calls.filter(([name]) => name === "list_coordinator_cases")).toHaveLength(1);
  } finally {
    await act(async () => { aggregates.resolve(answer(summary)); });
  }
});

it("ignores a Coordinator KPI response from the previous chapter", async () => {
  const prior = deferred();
  const current = deferred();
  const replies = { get_coordinator_kpis: prior.promise, list_coordinator_cases: answer([]) };
  const client = clientFor(replies);
  const api = {
    loadDesk: (options) => loadCoordinatorDesk(client, "en", options),
    loadKpis: () => loadCoordinatorDesk(client, "en", { kpisOnly: true }),
  };
  const tree = (chapterId) => page("coordinator", "/m/coordinator",
    <CoordinatorView data={{ ...data, member: { ...data.member, chapterId } }} api={api} />);

  const view = render(tree("chapter-1"));
  replies.get_coordinator_kpis = current.promise;
  view.rerender(tree("chapter-2"));
  // Record #13252: the tiles draw the period read; the KPI read still fills the
  // header's queue line, which must never show the previous chapter's count.
  await act(async () => { prior.resolve(answer({ openCases: 91, dueThisWeek: 0, inArbitration: 0 })); });
  expect(screen.queryByText(/91 open in your queue/)).toBeNull();
  await act(async () => { current.resolve(answer({ openCases: 47, dueThisWeek: 0, inArbitration: 0 })); });
  expect(screen.getByText(/47 open in your queue/)).toBeVisible();
});

it("shows an early KPI drilldown without recording access before the case queue is ready", async () => {
  const pendingDesk = deferred();
  const item = {
    id: "case-1", subjectUserId: "member-1", memberName: "Fixture worker",
    title: "Fixture issue", reference: "GR-F1", status: "active", step: "Step 1",
  };
  const api = {
    loadDesk: () => pendingDesk.promise,
    loadKpis: async () => ({ kpis: { openCases: 31 } }),
    loadCases: vi.fn().mockResolvedValue({ cases: [item] }),
    recordAccess: vi.fn().mockResolvedValue({ ok: true }),
  };
  const actor = { userId: "reader" };
  render(page("coordinator", "/m/coordinator", <CoordinatorView data={data} api={api} accessActor={actor} />));
  const tile = await screen.findByRole("button", { name: /^Open issues in your queue/i });
  await act(async () => { fireEvent.click(tile); });
  const breakdown = within(screen.getByRole("region", { name: "Open-issue breakdown" }));
  const prematureRow = breakdown.queryByRole("button", { name: /Fixture issue/ });
  if (prematureRow) await act(async () => { fireEvent.click(prematureRow); });
  expect(api.recordAccess).not.toHaveBeenCalled();
  expect(prematureRow).toBeNull();
  expect(breakdown.getByRole("status")).toHaveTextContent("Building the live issue work picture…");
  expect(api.loadCases).not.toHaveBeenCalled();

  await act(async () => { pendingDesk.resolve({ cases: [item] }); });
  const readyRow = await breakdown.findByRole("button", { name: /Fixture issue/ });
  await act(async () => { fireEvent.click(readyRow); });
  expect(api.recordAccess).toHaveBeenCalledExactlyOnceWith(actor,
    expect.objectContaining({ action: "viewed_case", entityId: "case-1" }));
});

it.each([
  ["en", "Action queue"],
  ["es", "Cola de acciones"],
])("shapes the Coordinator's channel posts once per case queue projection (%s)", async (lang, queueLabel) => {
  const member = { id: "reader", email: "reader@example.invalid" };
  const threads = Array.from({ length: 12 }, (_, index) => ({
    id: `thread-${index}`, space_id: "space-1", title: `Thread ${index}`,
  }));
  let threadKeyReads = 0;
  const posts = Array.from({ length: 48 }, (_, index) => {
    const number = 48 - index;
    return {
      id: `post-${number}`,
      get thread_id() {
        threadKeyReads += 1;
        return threads[(number - 1) % threads.length].id;
      },
      author_id: number === 37 ? member.id : "another-member",
      body: `Chapter post ${number}`,
      created_at: new Date(Date.UTC(2026, 10, 20, 14, number)).toISOString(),
    };
  });
  const client = clientFor({}, {
    member_profiles: answer({ id: member.id, first_name: "Reader", full_name: "Fixture Reader", initials: "FR", language: lang, chapter_id: "chapter-1" }),
    chapter_spaces: answer([{ id: "space-1", name: "Campaign channel" }]),
    chapter_threads: answer(threads),
    chapter_thread_posts: answer(posts),
    chapter_space_reads: answer([{ space_id: "space-1", last_read_at: "2026-11-20T14:13:00Z" }]),
  });
  const loader = createMemberSessionLoader(client, member);
  // Let the real loader settle its transport and bootstrap projections first.
  await loader.loadRoute("coordinator");
  threadKeyReads = 0;
  const projection = await loader.loadRoute("coordinator");
  const deskClient = clientFor({ get_coordinator_kpis: answer(kpis), list_coordinator_cases: answer([caseRow]) });
  const api = { loadDesk: (options) => loadCoordinatorDesk(deskClient, lang, options) };
  render(<LanguageProvider lang={lang}>{page("coordinator", "/m/coordinator/cases", <CoordinatorView data={projection} api={api} />)}</LanguageProvider>);
  const queue = await screen.findByRole("region", { name: queueLabel });
  expect(within(queue).getByRole("button", { name: /Fixture case/ })).toBeVisible();
  const [first, second] = projection.product.spaces[0].threads;
  expect(first.posts.map((post) => post.id)).toEqual(["post-1", "post-13", "post-25", "post-37"]);
  expect(first.unreadCount).toBe(1);
  expect(second.posts.map((post) => post.id)).toEqual(["post-2", "post-14", "post-26", "post-38"]);
  expect(second.unreadCount).toBe(3);
  // Each post's key is read for grouping and again when copying its fields.
  expect(threadKeyReads).toBe(posts.length * 2);
});


it("shows Steward requests while the unrelated workload and form reads are unresolved", async () => {
  const workload = deferred();
  const forms = deferred();
  const client = clientFor({ list_steward_requests: answer([request]), get_steward_workload_intelligence: workload.promise, list_steward_forms: forms.promise },
    { member_cases: answer([caseRow]) });
  client.auth = { getSession: async () => answer({ session: { user: { id: "reader" } } }) };
  const api = { loadDesk: (options) => loadStewardDesk(client, options) };
  render(page("steward", "/m/steward/requests", <StewardView data={data} api={api} />));
  try {
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Fixture requester" })).toBeVisible();
    expect(client.rpc.mock.calls.map(([name]) => name)).not.toContain("get_steward_workload_intelligence");
    expect(client.rpc.mock.calls.map(([name]) => name)).not.toContain("list_steward_forms");
    fireEvent.click(screen.getByRole("button", { name: "Fixture requester" }));
    expect(screen.getByRole("button", { name: t("en", "steward.requestOpenCase", { reference: "GR-F1" }) })).toBeVisible();
  } finally {
    await act(async () => { workload.resolve(answer(null)); forms.resolve(answer([])); });
  }
});

it("waits for Forms review after Worker requests and reuses the full desk on return", async () => {
  const forms = deferred();
  const client = clientFor({ list_steward_requests: answer([request]), list_steward_forms: forms.promise });
  const api = { loadDesk: vi.fn((options) => loadStewardDesk(client, options)) };
  const tree = (path) => page("steward", path, <StewardView data={data} api={api} />);
  const view = render(tree("/m/steward/requests"));
  try {
    await screen.findByRole("button", { name: "Fixture requester" });
    view.rerender(tree("/m/steward/forms"));
    expect(screen.getByText("Loading Forms review…")).toBeVisible();
    expect(screen.queryByText(t("en", "steward.formsEmpty"))).toBeNull();
  } finally {
    await act(async () => { forms.resolve(answer([])); });
  }
  expect(await screen.findByText(t("en", "steward.formsEmpty"))).toBeVisible();
  view.rerender(tree("/m/steward/requests"));
  expect(await screen.findByRole("button", { name: "Fixture requester" })).toBeVisible();
  expect(api.loadDesk.mock.calls).toEqual([[{ requestsOnly: true }], [{ overviewOnly: false }]]);
});

it("shows Steward caseload and dashboard without waiting on hidden desk queues, then loads Forms on demand", async () => {
  const forms = deferred();
  const workload = deferred();
  const client = clientFor({
    list_steward_forms: forms.promise,
    get_steward_workload_intelligence: workload.promise,
  }, { member_cases: answer([caseRow]) });
  client.auth = { getSession: async () => answer({ session: { user: { id: "reader" } } }) };
  const api = {
    loadDesk: (options) => loadStewardDesk(client, options),
    loadCaseDashboards: vi.fn().mockResolvedValue({ byStep: [], dueSoon: [], overdue: [], byAssignee: [], medianDays: [] }),
  };
  const tree = (path) => page("steward", path, <StewardView data={data} api={api} />);
  const view = render(tree("/m/steward/caseload"));
  try {
    await act(async () => {});
    expect(screen.getByRole("button", { name: /Fixture case/ })).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Issue dashboards" })).toBeVisible();
    expect(client.rpc.mock.calls.map(([name]) => name).sort()).toEqual(
      ["list_case_latest_updates", "list_vp_case_reviews"],
    );
    expect(client.from.mock.calls.map(([name]) => name)).not.toContain("member_rights_lessons");

    view.rerender(tree("/m/steward/forms"));
    expect(screen.getByText("Loading Forms review…")).toBeVisible();
    expect(screen.queryByText(t("en", "steward.formsEmpty"))).toBeNull();
  } finally {
    await act(async () => { forms.resolve(answer([])); workload.resolve(answer(null)); });
  }
  expect(await screen.findByText(t("en", "steward.formsEmpty"))).toBeVisible();
  view.rerender(tree("/m/steward/caseload"));
  expect(await screen.findByRole("button", { name: /Fixture case/ })).toBeVisible();
  expect(client.rpc.mock.calls.filter(([name]) => name === "list_steward_forms")).toHaveLength(1);
});

// #16003: one member, two open requests. The conversation belongs to the request
// the server names, never to the member, and a refresh that drops the request
// drops the conversation with it.
it.each(["triage", "omit"])("opens only the mapped chat and follows refreshed request identity: %s", async (path) => {
  const member = { id: "member-1", user_id: "member-1", member_name: "Renata Cole", status: "acknowledged", total_count: 2 };
  const r1 = { ...member, id: "R1", lesson_id: "overtime", created_at: "2026-11-20T14:00:00Z" };
  const r2 = { ...member, id: "R2", lesson_id: "schedule", created_at: "2026-11-19T14:00:00Z" };
  const held = [
    { request_id: "R1", conversation_id: null },
    { request_id: "R2", conversation_id: "C9" },
  ];
  const replies = {
    list_steward_requests: answer([r1, r2]),
    list_steward_requests_i_hold: answer(held),
  };
  const client = clientFor(replies, { member_rights_lessons: answer([{ id: "overtime", label: "Overtime" }, { id: "schedule", label: "Scheduling" }, { id: "discipline", label: "Discipline" }]) });
  client.auth = { getSession: async () => answer({ session: { user: { id: "reader" } } }) };
  const landing = vi.fn(async ({ conversationId }) => ({ thread: { id: conversationId, memberName: "Renata Cole", memberInitials: "RC", messages: [] } }));
  const api = { loadDesk: (options) => loadStewardDesk(client, options), loadSourceLanding: landing, triage: vi.fn().mockResolvedValue(true) };
  const view = render(page("steward", "/m/steward/requests", <StewardView data={data} api={api} onNotice={vi.fn()} />));

  const openRow = async (index) => {
    const rows = await screen.findAllByRole("button", { name: "Renata Cole" });
    fireEvent.click(rows[index]);
    return screen.findByRole("dialog", { name: "Renata Cole" });
  };
  const first = await openRow(0);
  expect(within(first).queryByRole("button", { name: t("en", "steward.requestOpenChat") })).toBeNull();
  fireEvent.click(within(first).getByRole("button", { name: "Close" }));

  const second = await openRow(1);
  fireEvent.click(within(second).getByRole("button", { name: t("en", "steward.requestOpenChat") }));
  const chat = await screen.findByRole("dialog", { name: "Renata Cole" });
  expect(landing).toHaveBeenCalledWith({ conversationId: "C9", messageId: null });
  expect(within(chat).getByPlaceholderText(t("en", "steward.threadPlaceholder"))).toBeInTheDocument();

  // A complete refresh reorders the requests and updates R2; the chat stays C9's.
  replies.list_steward_requests = answer([{ ...r2, lesson_id: "discipline" }, r1]);
  view.rerender(page("steward", "/m/steward/requests", <StewardView data={{ ...data }} api={{ ...api }} onNotice={vi.fn()} />));
  await screen.findByText("Discipline");
  expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBe(chat);

  fireEvent.click(within(chat).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByPlaceholderText(t("en", "steward.threadPlaceholder"))).toBeNull());
  const updated = await screen.findByRole("dialog", { name: "Renata Cole" });
  expect(within(updated).getByText("Discipline")).toBeInTheDocument();
  if (path === "triage") {
    fireEvent.click(within(updated).getByRole("button", { name: t("en", "steward.closeRequest") }));
    const confirm = await screen.findByTestId("confirm-action");
    fireEvent.click(within(confirm).getByRole("button", { name: t("en", "steward.closeRequest") }));
    await waitFor(() => expect(api.triage).toHaveBeenCalledWith("R2", "close"));
    return;
  }
  fireEvent.click(within(updated).getByRole("button", { name: t("en", "steward.requestOpenChat") }));
  expect(await screen.findByPlaceholderText(t("en", "steward.threadPlaceholder"))).toBeInTheDocument();

  // R2 gone from a complete refresh: no request reopens, and C9 is not offered.
  replies.list_steward_requests = answer([{ ...r1, total_count: 1 }]);
  replies.list_steward_requests_i_hold = answer([{ request_id: "R1", conversation_id: null }]);
  view.rerender(page("steward", "/m/steward/requests", <StewardView data={{ ...data, member: { ...data.member } }} api={{ ...api }} onNotice={vi.fn()} />));
  await waitFor(() => expect(screen.queryByText("Discipline")).toBeNull());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: t("en", "steward.requestOpenChat") })).toBeNull();
});

// Function missing, not allowed, a server fault, or no connection at all: the
// page cannot tell why, so all of them mean no box, and nobody is told.
it.each(["PGRST202", "42883", "42501", "57014", "offline"])("offers no chat and no first message, silently and after one try, while the held list cannot be read (%s)", async (code) => {
  const noise = ["error", "warn"].map((level) => vi.spyOn(console, level));
  const onNotice = vi.fn();
  const row = { id: "R2", user_id: "member-1", member_name: "Renata Cole", status: "acknowledged", lesson_id: "schedule", created_at: "2026-11-19T14:00:00Z", total_count: 1 };
  const client = clientFor({
    list_steward_requests: answer([row]),
    list_steward_requests_i_hold: { data: null, error: { code, message: "not answered" } },
  }, { member_rights_lessons: answer([{ id: "schedule", label: "Scheduling" }]) });
  client.auth = { getSession: async () => answer({ session: { user: { id: "reader" } } }) };
  const answered = client.rpc;
  const rpc = vi.fn((name, ...rest) => (name === "list_steward_requests_i_hold" && code === "offline" ? Promise.reject(new TypeError("Failed to fetch")) : answered.call(client, name, ...rest)));
  client.rpc = rpc;
  render(page("steward", "/m/steward/requests", <StewardView data={data} api={{ loadDesk: (options) => loadStewardDesk(client, options), messageRequest: vi.fn(), loadSourceLanding: vi.fn() }} onNotice={onNotice} />));
  fireEvent.click(await screen.findByRole("button", { name: "Renata Cole" }));
  const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
  expect(within(dialog).queryByRole("button", { name: t("en", "steward.requestOpenChat") })).toBeNull();
  expect(within(dialog).queryByRole("button", { name: t("en", "steward.requestMessageSend") })).toBeNull();
  expect(within(dialog).getByRole("button", { name: t("en", "steward.closeRequest") })).toBeInTheDocument();
  expect(rpc.mock.calls.filter(([name]) => name === "list_steward_requests_i_hold")).toHaveLength(1);
  expect(onNotice).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
  for (const spy of noise) { expect(spy).not.toHaveBeenCalled(); spy.mockRestore(); }
});

it.each(["wrong id", "omitted", "chapter", "union", "reader"])("discards a stale request chat read: %s", async (change) => {
  const row = { id: "R2", user_id: "M1", member_name: "Renata Cole", status: "acknowledged", total_count: 1 };
  const pending = deferred();
  const firstData = { member: { ...data.member, organizationId: "union-1" } };
  const replies = {
    list_steward_requests: answer([row]),
    list_steward_requests_i_hold: answer([{ request_id: "R2", conversation_id: "C9" }]),
  };
  const client = clientFor(replies);
  client.auth = { getSession: async () => answer({ session: { user: { id: "reader" } } }) };
  const api = { loadDesk: (options) => loadStewardDesk(client, options), loadSourceLanding: vi.fn(() => pending.promise) };
  const tree = (details, service) => page("steward", "/m/steward/requests", <StewardView data={details} api={service} onNotice={vi.fn()} />);
  const view = render(tree(firstData, api));
  fireEvent.click(await screen.findByRole("button", { name: row.member_name }));
  fireEvent.click(await screen.findByRole("button", { name: t("en", "steward.requestOpenChat") }));
  expect(api.loadSourceLanding).toHaveBeenCalledWith({ conversationId: "C9", messageId: null });
  if (change === "omitted") {
    replies.list_steward_requests = answer([]);
    await act(async () => view.rerender(tree(firstData, { ...api })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  } else if (change !== "wrong id") {
    const key = { chapter: "chapterId", union: "organizationId", reader: "id" }[change];
    await act(async () => view.rerender(tree({ member: { ...firstData.member, [key]: "another" } }, api)));
    await act(async () => view.rerender(tree(firstData, api)));
  }
  await act(async () => pending.resolve({ thread: { id: change === "wrong id" ? "C8" : "C9", memberName: "Late reader", messages: [] } }));
  expect(screen.queryByRole("dialog", { name: "Late reader" })).toBeNull();
  expect(screen.queryByPlaceholderText(t("en", "steward.threadPlaceholder"))).toBeNull();
});
