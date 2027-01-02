// REQ-UNIONGROUND-COORDINATOR-CASELOAD-BALANCING-20261218 (#14676):
// the grievance coordinator sees open and overdue cases
// per steward in their chapter, with stewards well above the chapter's
// average marked, and reassigns from there through the desk's own Case
// assignment form. The counts come only from the coordinator's own queue read.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { StewardCaseloadPanel } from "../src/features/coordinatorCaseload/StewardCaseloadPanel.jsx";
import { isWellAboveAverage, summarizeStewardCaseloads, withCaseloadOverdue } from "../src/lib/stewardCaseload.js";
import { labelInNameMismatches } from "./helpers/labelInName.js";

afterEach(cleanup);

const CHAPTER = "chapter-a";
const OTHER = "chapter-b";
const item = (id, stewardUserId, extra = {}) => ({ id, chapterId: CHAPTER, stewardUserId, stewardName: stewardUserId ? `Name ${stewardUserId}` : "", overdue: false, ...extra });

describe("caseload counts (#14676)", () => {
  it("counts open and overdue cases per steward in the selected campaign only", () => {
    const summary = summarizeStewardCaseloads({
      chapterId: CHAPTER,
      cases: [
        item("c1", "s1", { overdue: true }), item("c2", "s1"), item("c3", "s2"),
        item("c4", null, { overdue: true }),
        // Shared with the coordinator from another chapter: not this chapter's load.
        item("c5", "s2", { chapterId: OTHER }),
        // A repeated row counts once.
        item("c1", "s1", { overdue: true }),
      ],
      stewards: [],
    });
    expect(summary.total).toBe(4);
    expect(summary.unassigned).toBe(1);
    expect(summary.unassignedOverdue).toBe(1);
    expect(summary.rows.map(({ userId, open, overdue }) => ({ userId, open, overdue }))).toEqual([
      { userId: "s1", open: 2, overdue: 1 },
      { userId: "s2", open: 1, overdue: 0 },
    ]);
    expect(summary.rows[0].caseIds).toEqual(["c1", "c2"]);
    expect(summary.average).toBe(1.5);
  });

  it("lists the chapter's stewards with no open case at zero and lowers the average with them", () => {
    const summary = summarizeStewardCaseloads({
      chapterId: CHAPTER,
      cases: [item("c1", "s1"), item("c2", "s1"), item("c3", "s1"), item("c4", "s1")],
      stewards: [
        { userId: "s1", fullName: "Ana Steward", chapterId: CHAPTER, roles: ["steward"] },
        { userId: "s2", fullName: "Ben Steward", chapterId: CHAPTER, roles: ["steward"] },
        { userId: "s3", fullName: "Cy Steward", chapterId: CHAPTER, roles: ["steward", "coordinator"] },
        // Another chapter's steward and a coordinator who is not a steward stay out.
        { userId: "s4", fullName: "Dee Steward", chapterId: OTHER, roles: ["steward"] },
        { userId: "k1", fullName: "Kay Coordinator", chapterId: CHAPTER, roles: ["coordinator"] },
      ],
    });
    expect(summary.rows.map((row) => [row.name, row.open, row.aboveAverage])).toEqual([
      ["Ana Steward", 4, true], ["Ben Steward", 0, false], ["Cy Steward", 0, false],
    ]);
    expect(summary.average).toBeCloseTo(4 / 3);
  });

  it("marks only stewards well above the average: half again and at least two more", () => {
    expect(isWellAboveAverage(2, 1)).toBe(false);
    expect(isWellAboveAverage(3, 2)).toBe(false);
    expect(isWellAboveAverage(4, 2)).toBe(true);
    expect(isWellAboveAverage(12, 10)).toBe(false);
    expect(isWellAboveAverage(15, 10)).toBe(true);
    expect(isWellAboveAverage(0, 0)).toBe(false);
  });

  it("counts nothing without a campaign and nothing the queue read did not return", () => {
    expect(summarizeStewardCaseloads({ chapterId: null, cases: [item("c1", "s1")] }).rows).toEqual([]);
    // A restricted case the coordinator cannot see never reaches the input, so
    // it adds to no steward's count and names no title.
    const summary = summarizeStewardCaseloads({ chapterId: CHAPTER, cases: [item("visible", "s1")] });
    expect(summary.total).toBe(1);
    expect(JSON.stringify(summary)).not.toContain("restricted");
  });

  it("counts overdue on the deadline a case runs to first, as the queue does", () => {
    const now = new Date("2026-12-19T15:00:00Z");
    const [caseOwn, stepFirst, future, none] = withCaseloadOverdue([
      { id: "a", deadline: "2026-12-18", timeZone: "America/New_York" },
      { id: "b", deadline: "2027-01-30", timeZone: "America/New_York" },
      { id: "c", deadline: "2026-12-19", timeZone: "America/New_York" },
      { id: "d", deadline: null, timeZone: null },
    ], [{ case_id: "b", id: "d1", label: "Step 2 answer", due_at: "2026-12-17T22:00:00Z", status: "active", time_zone: "America/New_York" }], now);
    expect(caseOwn.overdue).toBe(true);
    expect(stepFirst.overdue).toBe(true);
    expect(future.overdue).toBe(false);
    expect(none.overdue).toBe(false);
  });
});

describe("review follow-ups of #14783", () => {
  it("never counts a case that is not active as overdue, like the queue's isOverdue (P2)", () => {
    const now = new Date("2026-12-19T15:00:00Z");
    const [resolved, active, unstated] = withCaseloadOverdue([
      { id: "r", status: "resolved", deadline: "2026-12-01", timeZone: "America/New_York" },
      { id: "a", status: "active", deadline: "2026-12-01", timeZone: "America/New_York" },
      { id: "u", deadline: "2026-12-01", timeZone: "America/New_York" },
    ], [], now);
    expect([resolved.overdue, active.overdue, unstated.overdue]).toEqual([false, true, true]);
  });

  it("asks the staff roster for the selected campaign only when told to, and keeps the organization call otherwise (P3)", async () => {
    const { loadStaffCandidates } = await import("../src/lib/memberApi.js");
    const calls = [];
    const client = { rpc: async (...args) => { calls.push(args); return { data: [], error: null }; } };
    await loadStaffCandidates(client, { chapterOnly: true });
    await loadStaffCandidates(client);
    expect(calls).toEqual([["get_staff_roster", { p_chapter_only: true }], ["get_staff_roster"]]);
  });
});

describe("loadCoordinatorCaseload (#14676)", () => {
  function builder(result) {
    const b = { select: () => b, order: () => b, limit: () => b, range: () => b, in: () => b, eq: () => b, then: (resolve) => Promise.resolve(result).then(resolve) };
    return b;
  }
  const row = (id, extra = {}) => ({ id, user_id: `member-${id}`, organization_id: "org", chapter_id: CHAPTER, reference: `G-${id}`, title: `Title ${id}`, status: "active",
    deadline: "2026-12-01", time_zone: "America/New_York", steward_user_id: "s1", steward_name: "Ana Steward", coordinator_user_id: "k1", ...extra });

  it("walks every page of the coordinator's own queue read and maps the fields the panel needs", async () => {
    const { loadCoordinatorCaseload } = await import("../src/lib/memberApi.js");
    const calls = [];
    const first = Array.from({ length: 200 }, (_, index) => row(`a${String(index).padStart(3, "0")}`));
    const client = {
      from: () => builder({ data: [], error: null }),
      rpc: async (name, args) => {
        calls.push([name, args]);
        return { data: args.p_after_id ? [row("z1", { steward_user_id: null, steward_name: null, organization_id: undefined, chapter_id: null, reference: null, title: null, coordinator_user_id: null }), row("z1"), { id: null }] : first, error: null };
      },
    };
    const result = await loadCoordinatorCaseload(client, { now: new Date("2026-12-19T15:00:00Z") });
    expect(calls.map(([name]) => name)).toEqual(["list_coordinator_cases", "list_coordinator_cases"]);
    expect(calls[1][1]).toEqual({ p_focus: "all", p_after_deadline: "2026-12-01", p_after_id: "a199", p_limit: 200 });
    expect(result.capped).toBe(false);
    expect(result.overdueUnavailable).toBe(false);
    expect(result.cases).toHaveLength(201);
    expect(result.cases[0]).toEqual({ id: "a000", subjectUserId: "member-a000", organizationId: "org", chapterId: CHAPTER, reference: "G-a000", title: "Title a000",
      stewardUserId: "s1", stewardName: "Ana Steward", coordinatorUserId: "k1", overdue: true });
    expect(result.cases[200]).toMatchObject({ stewardUserId: "", stewardName: "", organizationId: null, chapterId: "", reference: "", title: "", coordinatorUserId: "" });
    // A repeated row and a row without an id are not counted again.
    expect(result.cases).toHaveLength(201);
  });

  it("says when it stopped at its page cap and when overdue could not be read", async () => {
    const { loadCoordinatorCaseload } = await import("../src/lib/memberApi.js");
    let page = 0;
    const client = {
      from: () => builder({ data: null, error: { message: "deadlines down" } }),
      rpc: async () => ({ data: Array.from({ length: 200 }, (_, index) => row(`p${page}-${String(index).padStart(3, "0")}`, { deadline: null })), error: null, page: page++ }),
    };
    const result = await loadCoordinatorCaseload(client, { maxPages: 2 });
    expect(result.capped).toBe(true);
    expect(result.overdueUnavailable).toBe(true);
    expect(result.cases.every((entry) => entry.overdue === false)).toBe(true);
  });

  it("fails the read when the queue read is refused", async () => {
    const { loadCoordinatorCaseload } = await import("../src/lib/memberApi.js");
    const client = { from: () => builder({ data: [], error: null }), rpc: async () => ({ data: null, error: { code: "42501", message: "coordinator role required" } }) };
    await expect(loadCoordinatorCaseload(client)).rejects.toThrow();
  });
});

describe("Caseload by steward panel (#14676)", () => {
  const cases = [
    { id: "c1", chapterId: CHAPTER, reference: "G-1", title: "Overtime", stewardUserId: "s1", stewardName: "Ana Steward", overdue: true },
    { id: "c2", chapterId: CHAPTER, reference: "G-2", title: "Discipline", stewardUserId: "s1", stewardName: "Ana Steward", overdue: false },
    { id: "c3", chapterId: CHAPTER, reference: "G-3", title: "Leave", stewardUserId: "s1", stewardName: "Ana Steward", overdue: false },
    { id: "c4", chapterId: CHAPTER, reference: "G-4", title: "Pay", stewardUserId: "s1", stewardName: "Ana Steward", overdue: false },
    { id: "c5", chapterId: CHAPTER, reference: "G-5", title: "Shared", stewardUserId: null, stewardName: "", overdue: false },
  ];
  const roster = [
    { userId: "s1", fullName: "Ana Steward", chapterId: CHAPTER, roles: ["steward"] },
    { userId: "s2", fullName: "Ben Steward", chapterId: CHAPTER, roles: ["steward"] },
  ];

  function Panel(props) {
    const { t, lang } = useLang();
    return <StewardCaseloadPanel t={t} lang={lang} chapterId={CHAPTER} {...props} />;
  }
  function show({ lang = "en", api, renderAssignment = (entry) => <p>Assignment form for {entry.reference}</p> } = {}) {
    return render(<LanguageProvider lang={lang}><Panel api={api} renderAssignment={renderAssignment} /></LanguageProvider>);
  }
  const api = (overrides = {}) => ({
    loadCaseload: vi.fn(async () => ({ cases, capped: false, overdueUnavailable: false })),
    loadStaffCandidates: vi.fn(async () => roster),
    ...overrides,
  });

  it("shows each steward's open and overdue cases, the average and the well-above mark", async () => {
    show({ api: api() });
    const list = await screen.findByRole("list", { name: "Issues by committee member" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Ana Steward");
    expect(rows[0].textContent).toContain("4 open");
    expect(rows[0].textContent).toContain("1 overdue");
    expect(rows[0].textContent).toContain("Well above average");
    expect(rows[0].className).toContain("gq-caseload__row--high");
    // A steward with nothing open is a plain row, not a disabled button.
    expect(rows[1].textContent).toContain("Ben Steward");
    expect(within(rows[1]).queryByRole("button")).toBeNull();
    expect(screen.getByText(/Campaign average: 2 open issues per committee member\./).textContent).toContain("1 open issue has no committee member.");
  });

  it("opens a steward's cases and the desk's assignment form for the chosen issue", async () => {
    const renderAssignment = vi.fn((entry) => <p>Assignment form for {entry.reference}</p>);
    show({ api: api(), renderAssignment });
    const steward = await screen.findByRole("button", { name: /Ana Steward 4 open 1 overdue Well above average/ });
    expect(steward.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(steward);
    expect(steward.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Reassign G-2 — Discipline" }));
    expect(screen.getByText("Assignment form for G-2")).toBeTruthy();
    const [entry, reload, counts] = renderAssignment.mock.calls.at(-1);
    expect(entry.id).toBe("c2");
    expect(typeof reload).toBe("function");
    expect(counts.counts.get("s1")).toEqual({ open: 4, overdue: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Close reassignment" }));
    expect(screen.queryByText("Assignment form for G-2")).toBeNull();
  });

  it("counts the desk's own rows without another queue read when the desk holds every active issue", async () => {
    const loader = api();
    render(<LanguageProvider lang="en"><Panel api={loader} deskCases={cases} renderAssignment={null} /></LanguageProvider>);
    const list = await screen.findByRole("list", { name: "Issues by committee member" });
    expect(within(list).getAllByRole("listitem")[0].textContent).toContain("4 open");
    expect(loader.loadCaseload).not.toHaveBeenCalled();
    expect(loader.loadStaffCandidates).toHaveBeenCalledTimes(1);
    expect(loader.loadStaffCandidates).toHaveBeenCalledWith({ chapterOnly: true });
  });

  it("offers no Reassign when the desk has no assignment write", async () => {
    show({ api: api(), renderAssignment: null });
    fireEvent.click(await screen.findByRole("button", { name: /Ana Steward/ }));
    expect(screen.queryByRole("button", { name: /Reassign/ })).toBeNull();
  });

  it("re-reads after a reassignment so the counts follow the write", async () => {
    const loader = api();
    let reloadPanel;
    show({ api: loader, renderAssignment: (entry, reload) => { reloadPanel = reload; return <p>Assignment form for {entry.reference}</p>; } });
    fireEvent.click(await screen.findByRole("button", { name: /Ana Steward/ }));
    fireEvent.click(screen.getByRole("button", { name: "Reassign G-1 — Overtime" }));
    loader.loadCaseload.mockResolvedValueOnce({ cases: cases.map((entry) => (entry.id === "c1" ? { ...entry, stewardUserId: "s2", stewardName: "Ben Steward" } : entry)), capped: false, overdueUnavailable: false });
    reloadPanel();
    await screen.findByRole("button", { name: /Ben Steward 1 open 1 overdue/ });
    expect(loader.loadCaseload).toHaveBeenCalledTimes(2);
  });

  it("says when the read failed and reads again on Try again", async () => {
    const loader = api({ loadCaseload: vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ cases, capped: false, overdueUnavailable: false }) });
    show({ api: loader });
    expect((await screen.findByRole("alert")).textContent).toBe("The count of issues by committee member didn't load. Nothing was changed.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("list", { name: "Issues by committee member" });
  });

  it("hides overdue figures it could not read, says the count is capped, and keeps stewards with cases when the roster fails", async () => {
    show({ api: api({ loadCaseload: vi.fn(async () => ({ cases, capped: true, overdueUnavailable: true })), loadStaffCandidates: vi.fn(async () => { throw new Error("roster down"); }) }) });
    const list = await screen.findByRole("list", { name: "Issues by committee member" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(list.textContent).not.toContain("overdue");
    expect(screen.getByText("Only the first 5 active issues are counted.")).toBeTruthy();
    expect(screen.getByText("Overdue counts didn't load, so none are shown. Open counts are current.")).toBeTruthy();
    expect(screen.getByText("The committee member list didn't load, so only committee members with open issues are shown.")).toBeTruthy();
    // #17086: all three in one spoken line, because of several at once Orca says one.
    const spoken = screen.getByText(/^Overdue counts didn't load/).closest('[aria-live="polite"][aria-atomic="true"]');
    expect(spoken).toHaveTextContent(/Only the first 5 active issues.*Overdue counts didn't load.*The committee member list didn't load/);
    expect(spoken.querySelector("[aria-live], [role=status]")).toBeNull();
  });

  it("reads in Spanish", async () => {
    show({ lang: "es", api: api() });
    const list = await screen.findByRole("list", { name: "Carga de asuntos por miembro del comité" });
    const [first] = within(list).getAllByRole("listitem");
    expect(first.textContent).toContain("4 abiertos");
    expect(first.textContent).toContain("1 con plazo vencido");
    expect(first.textContent).toContain("Muy por encima del promedio");
    expect(screen.getByText(/Promedio de la campaña: 2 asuntos abiertos por miembro del comité\./)).toBeTruthy();
  });

  it.each(["en", "es"])("keeps every steward caseload button matching its visible label in %s (WCAG 2.5.3)", async (lang) => {
    const view = show({ lang, api: api() });
    const steward = await screen.findByRole("button", { name: /Ana Steward/ });
    expect(steward.hasAttribute("aria-label")).toBe(false);
    expect(labelInNameMismatches(view.container.querySelectorAll("a, button"))).toEqual([]);
    fireEvent.click(steward);
    expect(labelInNameMismatches(view.container.querySelectorAll("a, button"))).toEqual([]);
  });
});

describe("Caseload by steward on the Coordinator desk (#14676)", () => {
  const deskCase = (id, stewardUserId, extra = {}) => ({
    id, subjectUserId: `member-${id}`, memberName: `Worker ${id}`, reference: `GR-${id}`, title: `Issue ${id}`, caseType: "Discipline", articles: "",
    step: "Step 1", status: "active", deadline: "", stewardUserId, stewardName: stewardUserId === "s1" ? "Ana Steward" : stewardUserId ? "Ben Steward" : "",
    coordinatorUserId: "", coordinatorName: "", chapterId: CHAPTER, overdue: false, updates: [], contacts: [], files: [], ...extra,
  });
  const deskCases = [deskCase("1", "s1"), deskCase("2", "s1"), deskCase("3", "s1"), deskCase("4", "s1"), deskCase("5", "s2")];
  const deskApi = (extra = {}) => ({
    loadDesk: vi.fn(async () => ({ kpis: {}, cases: JSON.parse(JSON.stringify(deskCases)), nextCursor: null })),
    loadCases: vi.fn(async () => ({ cases: [], nextCursor: null })),
    loadCaseload: vi.fn(async () => ({ cases: deskCases, capped: false, overdueUnavailable: false })),
    loadStaffCandidates: vi.fn(async () => [
      { userId: "s1", fullName: "Ana Steward", chapterId: CHAPTER, roles: ["steward"] },
      { userId: "s2", fullName: "Ben Steward", chapterId: CHAPTER, roles: ["steward"] },
    ]),
    loadAssignmentCandidates: vi.fn(async () => [
      { userId: "s1", fullName: "Ana Steward", roles: ["steward"] },
      { userId: "s2", fullName: "Ben Steward", roles: ["steward"] },
    ]),
    assignCase: vi.fn().mockResolvedValue(undefined),
    ...extra,
  });
  const renderDesk = async (api, onNotice = undefined) => {
    const { CoordinatorView } = await import("../src/views/CoordinatorView.jsx");
    return render(<LanguageProvider lang="en"><CoordinatorView data={{ member: { initials: "JP", chapterId: CHAPTER } }} api={api} onNotice={onNotice} /></LanguageProvider>);
  };

  it("counts the desk's own rows and reassigns through the desk's Issue assignment form", async () => {
    const api = deskApi();
    await renderDesk(api);
    const panel = await screen.findByRole("region", { name: "Issues by committee member" }, { timeout: 5000 });
    const steward = await within(panel).findByRole("button", { name: /Ana Steward 4 open/ });
    // Every active case is on the desk: no second walk of the queue.
    expect(api.loadCaseload).not.toHaveBeenCalled();
    fireEvent.click(steward);
    fireEvent.click(within(panel).getByRole("button", { name: "Reassign GR-2 — Issue 2" }));
    await waitFor(() => expect(api.loadAssignmentCandidates).toHaveBeenCalledWith("2"));
    const form = await within(panel).findByRole("heading", { name: "Issue assignment" });
    const assignment = form.closest("form");
    fireEvent.change(within(assignment).getByLabelText("Assigned committee member"), { target: { value: "s2" } });
    fireEvent.click(within(assignment).getByLabelText(/I confirm/));
    fireEvent.click(within(assignment).getByRole("button", { name: "Save assignment" }));
    await waitFor(() => expect(api.assignCase).toHaveBeenCalledWith("2", { stewardId: "s2", coordinatorId: "00000000-0000-0000-0000-000000000000", expectedStewardId: "s1", expectedCoordinatorId: null }));
    // The completed write rereads the desk (its update record), and the panel with it.
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(api.loadStaffCandidates.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it("says on the desk that a reassignment was stopped after the panel's form was closed (#15526)", async () => {
    let release;
    const api = deskApi({ readCaseAssignment: vi.fn(() => new Promise((resolve) => { release = resolve; })) });
    const onNotice = vi.fn();
    await renderDesk(api, onNotice);
    const panel = await screen.findByRole("region", { name: "Issues by committee member" }, { timeout: 5000 });
    fireEvent.click(await within(panel).findByRole("button", { name: /Ana Steward 4 open/ }));
    const reassign = within(panel).getByRole("button", { name: "Reassign GR-2 — Issue 2" });
    fireEvent.click(reassign);
    const assignment = (await within(panel).findByRole("heading", { name: "Issue assignment" })).closest("form");
    fireEvent.change(within(assignment).getByLabelText("Assigned committee member"), { target: { value: "s2" } });
    fireEvent.click(within(assignment).getByLabelText(/I confirm/));
    fireEvent.click(within(assignment).getByRole("button", { name: "Save assignment" }));
    await waitFor(() => expect(release).toBeTypeOf("function"));
    fireEvent.click(reassign);
    release(null);
    await waitFor(() => expect(onNotice).toHaveBeenCalledExactlyOnceWith("GR-2: This issue is no longer available. The assignment wasn't saved.", null, { failure: true }));
    expect(api.assignCase).not.toHaveBeenCalled();
  });

  it("keeps the choice and says why when the assignment is refused", async () => {
    const api = deskApi({ assignCase: vi.fn().mockRejectedValue(Object.assign(new Error("steward outside the case scope"), { code: "23514" })) });
    await renderDesk(api);
    const panel = await screen.findByRole("region", { name: "Issues by committee member" }, { timeout: 5000 });
    fireEvent.click(await within(panel).findByRole("button", { name: /Ana Steward 4 open/ }));
    fireEvent.click(within(panel).getByRole("button", { name: "Reassign GR-3 — Issue 3" }));
    const assignment = (await within(panel).findByRole("heading", { name: "Issue assignment" })).closest("form");
    const select = within(assignment).getByLabelText("Assigned committee member");
    fireEvent.change(select, { target: { value: "s2" } });
    fireEvent.click(within(assignment).getByLabelText(/I confirm/));
    fireEvent.click(within(assignment).getByRole("button", { name: "Save assignment" }));
    const alert = await within(assignment).findByRole("alert");
    expect(alert.textContent.trim()).not.toBe("");
    expect(select.value).toBe("s2");
  });

  it("shows no Reassign on a desk without the assignment write, and no panel without a campaign", async () => {
    const api = deskApi({ assignCase: undefined });
    const first = await renderDesk(api);
    const panel = await screen.findByRole("region", { name: "Issues by committee member" }, { timeout: 5000 });
    fireEvent.click(await within(panel).findByRole("button", { name: /Ana Steward 4 open/ }));
    expect(within(panel).queryByRole("button", { name: /Reassign/ })).toBeNull();
    first.unmount();
    const { CoordinatorView } = await import("../src/views/CoordinatorView.jsx");
    const chapterless = deskApi();
    render(<LanguageProvider lang="en"><CoordinatorView data={{ member: { initials: "JP" } }} api={chapterless} /></LanguageProvider>);
    await waitFor(() => expect(screen.getAllByRole("button", { name: /GR-1/ }).length).toBeGreaterThan(0), { timeout: 5000 });
    expect(screen.queryByRole("region", { name: "Issues by committee member" })).toBeNull();
    expect(chapterless.loadStaffCandidates).not.toHaveBeenCalled();
  });

  it("shows the panel from the desk's rows on a desk with no caseload read, and none when that desk has more pages", async () => {
    const complete = deskApi({ loadCaseload: undefined });
    const first = await renderDesk(complete);
    const panel = await screen.findByRole("region", { name: "Issues by committee member" }, { timeout: 5000 });
    expect(await within(panel).findByRole("button", { name: /Ana Steward 4 open/ })).toBeTruthy();
    first.unmount();
    const partial = deskApi({ loadCaseload: undefined, loadDesk: vi.fn(async () => ({ kpis: {}, cases: JSON.parse(JSON.stringify(deskCases)), nextCursor: { deadline: null, id: "5" } })) });
    await renderDesk(partial);
    await waitFor(() => expect(screen.getAllByRole("button", { name: /GR-1/ }).length).toBeGreaterThan(0), { timeout: 5000 });
    expect(screen.queryByRole("region", { name: "Issues by committee member" })).toBeNull();
  });

  it("walks the queue for the panel when the desk has more pages to read", async () => {
    const api = deskApi({ loadDesk: vi.fn(async () => ({ kpis: {}, cases: JSON.parse(JSON.stringify(deskCases)), nextCursor: { deadline: null, id: "5" } })) });
    await renderDesk(api);
    await waitFor(() => expect(api.loadCaseload).toHaveBeenCalled(), { timeout: 5000 });
    const panel = await screen.findByRole("region", { name: "Issues by committee member" });
    expect(await within(panel).findByRole("button", { name: /Ana Steward 4 open/ })).toBeTruthy();
  });
});
