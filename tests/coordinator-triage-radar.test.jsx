import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadPendingCaseExtensions } from "../src/lib/caseworkApi.js";
import { createDemoCaseworkApi } from "../src/lib/demoCaseworkApi.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";

const actor = { mfaSatisfied: true };
const data = { member: { id: "coordinator", organizationId: "org", chapterId: "chapter" } };
const deskCase = (number, fields = {}) => ({
  id: `114a8d88-b95e-44e8-b6f9-0000000000${String(number).padStart(2, "0")}`,
  memberName: `Person ${number}`, reference: `GR-${number}`, title: `Grievance ${number}`,
  status: "active", step: "Step 1", deadlineTimeZone: "Pacific/Honolulu", openStepDeadlines: [],
  ...fields,
});
const deskApi = (cases, loadPendingExtensions) => ({
  loadDesk: vi.fn().mockResolvedValue({ cases, kpis: {} }),
  loadPendingExtensions,
});
const view = (api, props = {}, lang = "en") => (
  <LanguageProvider lang={lang}><CoordinatorView api={api} data={data} accessActor={actor} {...props} /></LanguageProvider>
);
const radar = (title = "Quick filters") => within(screen.getByRole("group", { name: title }));
const queue = () => within(screen.getByRole("table"));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-02-28T13:00:00Z")); // March 1 in Auckland, Feb 28 in Honolulu.
});
afterEach(() => {
  vi.useRealTimers();
  clearDeviceParityState();
  window.history.replaceState({}, "", "/");
});

describe("coordinator triage radar", () => {
  it("counts loaded active issues, uses stored deadline days, and intersects the queue search", async () => {
    const cases = Array.from({ length: 12 }, (_, index) => deskCase(index + 1));
    cases[0] = deskCase(1, {
      deadline: "2026-04-01",
      nextDeadline: { kind: "step", timeZone: "Pacific/Auckland", dueOn: "2026-02-28" },
      openStepDeadlines: [{ id: "step", time_zone: "Pacific/Auckland", due_at: "2026-02-28T06:00:00Z" }],
    });
    cases[1].deadline = "2026-02-28";
    cases[2].deadline = "2026-03-07";
    cases[3].deadline = "2026-03-08";
    cases[4].deadline = "2026-02-31";
    cases[5] = deskCase(6, { deadline: "2026-02-27", deadlineTimeZone: null });
    cases.push(deskCase(13, { status: "resolved", deadline: "2026-02-27" }));
    const read = vi.fn().mockResolvedValue(new Set([cases[1].id, cases[3].id]));
    render(view(deskApi(cases, read)));

    const counts = await screen.findByRole("group", { name: "Quick filters" });
    const pending = await within(counts).findByRole("button", { name: "Pending extensions: 2" });
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][0]).toHaveLength(12);
    expect(radar().getByRole("button", { name: "Overdue: 1" })).toBeVisible();
    fireEvent.click(radar().getByRole("button", { name: "Due in 7 days: 2" }));
    expect(queue().getByRole("button", { name: /GR-2\b/ })).toBeVisible();
    expect(queue().getByRole("button", { name: /GR-3\b/ })).toBeVisible();
    expect(queue().queryByRole("button", { name: /GR-[1456]\b/ })).not.toBeInTheDocument();

    fireEvent.click(pending);
    expect(pending).toHaveAttribute("aria-pressed", "true");
    expect(queue().getByRole("button", { name: /GR-4\b/ })).toBeVisible();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "GR-3" } });
    expect(radar().getByRole("button", { name: "Pending extensions: 0" })).toHaveAttribute("aria-pressed", "true");
    expect(queue().queryByRole("button", { name: /GR-3\b/ })).not.toBeInTheDocument();
    fireEvent.click(radar().getByRole("button", { name: "All issues" }));
    expect(queue().getByRole("button", { name: /GR-3\b/ })).toBeVisible();
    expect(counts).not.toHaveTextContent(cases[0].id);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("counts the rows that match the table facets before applying a radar chip", async () => {
    window.history.replaceState({}, "", "/?chapter=North&assignee=steward-a");
    const cases = [
      deskCase(1, { chapterName: "North", stewardUserId: "steward-a", stewardName: "Steward A", deadline: "2026-02-27" }),
      deskCase(2, { chapterName: "North", stewardUserId: "steward-b", stewardName: "Steward B", deadline: "2026-02-27" }),
      deskCase(3, { chapterName: "South", stewardUserId: "steward-a", stewardName: "Steward A", deadline: "2026-02-27" }),
      deskCase(4, { chapterName: "North", stewardUserId: "steward-a", stewardName: "Steward A", deadline: "2026-03-01" }),
    ];
    render(view(deskApi(cases, vi.fn().mockResolvedValue(new Set(cases.slice(0, 3).map((item) => item.id))))));

    const overdue = await radarAfterLoad("Overdue: 1");
    const pending = await radarAfterLoad("Pending extensions: 1");
    fireEvent.click(overdue);
    expect(queue().getAllByRole("button", { name: /GR-\d+/ })).toEqual([queue().getByRole("button", { name: /GR-1\b/ })]);
    fireEvent.click(pending);
    expect(queue().getAllByRole("button", { name: /GR-\d+/ })).toEqual([queue().getByRole("button", { name: /GR-1\b/ })]);
    fireEvent.change(screen.getByLabelText("Assignee"), { target: { value: "steward:steward-b" } });
    expect(queue().getAllByRole("button", { name: /GR-\d+/ })).toEqual([queue().getByRole("button", { name: /GR-2\b/ })]);
    expect(radar().getByRole("button", { name: "Due in 7 days: 0" })).toBeVisible();
  });

  it("offers only assignees with rows under the selected radar chip", async () => {
    const cases = [
      deskCase(1, { stewardUserId: "a", stewardName: "Steward A", deadline: "2026-02-27" }),
      deskCase(2, { stewardUserId: "a", stewardName: "Steward A", deadline: "2026-03-01" }),
      deskCase(3, { stewardUserId: "b", stewardName: "Steward B", deadline: "2026-03-01" }),
    ];
    render(view(deskApi(cases, vi.fn().mockResolvedValue(new Set()))));
    fireEvent.click(await radarAfterLoad("Overdue: 1"));
    const assignees = within(screen.getByLabelText("Assignee"));
    expect(assignees.getByRole("option", { name: /Steward A.*1/ })).toBeInTheDocument();
    expect(assignees.queryByRole("option", { name: /Steward B/ })).not.toBeInTheDocument();
    expect(radar().getByRole("button", { name: "Due in 7 days: 2" })).toBeVisible();
    fireEvent.click(radar().getByRole("button", { name: "Due in 7 days: 2" }));
    expect(assignees.getByRole("option", { name: /Steward B.*1/ })).toBeInTheDocument();
    expect(radar().getByRole("button", { name: "Overdue: 1" })).toBeVisible();
  });

  it.each([
    ["en", "Quick filters", /issue deadlines could not be loaded/, "Retry issue deadlines", "Overdue: 1", "Due in 7 days: 0", /^(Overdue:|Due in 7 days:)/],
    ["es", "Filtros rápidos", /No se pudieron cargar los plazos/, "Volver a cargar los plazos", "Vencidos: 1", "Vencen en los próximos 7 días: 0", /^(Vencidos:|Vencen en los próximos 7 días:)/],
  ])("withholds deadline counts after failed enrichment and restores them on retry in %s", async (lang, title, unavailable, retry, overdue, due, deadlineChip) => {
    const degraded = deskCase(1, { deadline: "2026-03-03", openStepDeadlines: null,
      nextDeadline: { kind: "case", timeZone: "Pacific/Honolulu", dueOn: "2026-03-03" } });
    const recovered = { ...degraded,
      nextDeadline: { kind: "step", timeZone: "Pacific/Honolulu", dueOn: "2026-02-27" },
      openStepDeadlines: [{ id: "missed", status: "missed", time_zone: "Pacific/Honolulu", due_at: "2026-02-27T18:00:00Z" }],
    };
    const api = deskApi([degraded], vi.fn().mockResolvedValue(new Set()));
    let recover;
    api.loadDesk.mockResolvedValueOnce({ cases: [degraded], kpis: {} })
      .mockImplementationOnce(() => new Promise((resolve) => { recover = resolve; }));
    render(view(api, {}, lang));

    await screen.findByRole("group", { name: title });
    expect(radar(title).getByText(unavailable)).toBeVisible();
    expect(radar(title).queryByRole("button", { name: deadlineChip })).not.toBeInTheDocument();
    fireEvent.click(radar(title).getByRole("button", { name: retry }));
    expect(radar(title).queryByRole("button", { name: deadlineChip })).not.toBeInTheDocument();
    await act(async () => recover({ cases: [recovered], kpis: {} }));
    expect(await radar(title).findByRole("button", { name: overdue })).toBeVisible();
    expect(radar(title).getByRole("button", { name: due })).toBeVisible();
  });

  it.each([
    ["en", "Quick filters", "Pending extensions unavailable.", "Retry pending extensions", "Pending extensions: 0"],
    ["es", "Filtros rápidos", "Prórrogas pendientes no disponibles.", "Volver a buscar prórrogas", "Prórrogas pendientes: 0"],
  ])("reports an unavailable extension read and retries in %s", async (lang, title, unavailable, retry, zero) => {
    const read = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("mfa required"), { code: "42501" }))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(new Set());
    render(view(deskApi([deskCase(1)], read), {}, lang));

    expect(await screen.findByText(unavailable)).toBeVisible();
    expect(radar(title).queryByRole("button", { name: zero })).not.toBeInTheDocument();
    fireEvent.click(radar(title).getByRole("button", { name: retry }));
    expect(await screen.findByText(unavailable)).toBeVisible();
    fireEvent.click(radar(title).getByRole("button", { name: retry }));
    expect(await radar(title).findByRole("button", { name: zero })).toBeVisible();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("ignores an older read when access scope changes and hides the result during sign-out", async () => {
    const item = deskCase(1);
    let resolveOld;
    const read = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce(new Set());
    const api = deskApi([item], read);
    const rendered = render(view(api, { peopleScopeKey: "member:org:chapter:coordinator:session1" }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    const next = { peopleScopeKey: "member:org:otherchapter:coordinator:session2" };
    rendered.rerender(view(api, next));
    expect(await screen.findByRole("button", { name: "Pending extensions: 0" })).toBeVisible();
    await act(async () => resolveOld(new Set([item.id])));
    expect(radar().getByRole("button", { name: "Pending extensions: 0" })).toBeVisible();
    expect(radar().queryByRole("button", { name: "Pending extensions: 1" })).not.toBeInTheDocument();
    rendered.rerender(view(api, { ...next, radarSigningOut: true }));
    expect(radar().queryByRole("button", { name: "Pending extensions: 0" })).not.toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
  });

});

async function radarAfterLoad(name) {
  await screen.findByRole("group", { name: "Quick filters" });
  return radar().findByRole("button", { name });
}

function clockClient(read, visible = ({ id }) => ({ data: id.map((id) => ({ id })) })) {
  return {
    from: vi.fn((table) => {
      const request = {};
      const query = {
        select: (columns, options) => { Object.assign(request, { columns, options }); return query; },
        in: (column, ids) => { request[column] = ids; return query; },
        eq: (column, value) => { request[column] = value; return query; },
        limit: (limit, options) => (table === "member_cases" ? visible : read)({ ...request, limit, limitOptions: options }),
      };
      return query;
    }),
    rpc: vi.fn(),
  };
}

describe("live extension batch read", () => {
  it("finds clocks created after the snapshot, in bounded batches, and deduplicates by issue", async () => {
    const cases = Array.from({ length: 101 }, (_, index) => deskCase(index + 1));
    const clocks = cases.map((item, index) => ({ id: `clock-${index}`, case_id: item.id }));
    clocks.push({ id: "another-clock", case_id: cases[100].id });
    const read = vi.fn((request) => {
      if (request.case_id) {
        const data = clocks.filter((row) => request.case_id.includes(row.case_id));
        return { data, count: data.length };
      }
      return { data: clocks.filter((row) => request.id.includes(row.id)).map((row) => ({
        ...row, casework_deadline_extensions: row.case_id === cases[100].id ? [{ id: "request" }] : [],
      })) };
    });
    expect(await loadPendingCaseExtensions(clockClient(read), cases)).toEqual(new Set([cases[100].id]));
    expect(read.mock.calls.map(([request]) => request.case_id?.length ?? request.id.length)).toEqual([100, 1, 100, 2]);
    expect(read.mock.calls[0][0]).toMatchObject({ options: { count: "exact" }, status: ["active", "extended", "missed"] });
    expect(read.mock.calls[2][0]).toMatchObject({
      "casework_deadline_extensions.status": "requested", limit: 1,
      limitOptions: { referencedTable: "casework_deadline_extensions" },
    });
  });

  it("offers retry after a failed or truncated membership read and finds the new request on success", async () => {
    const item = deskCase(1);
    const clock = { id: "new-clock", case_id: item.id };
    const read = vi.fn()
      .mockReturnValueOnce({ error: { message: "clock read failed" } })
      .mockReturnValueOnce({ data: [], count: 1 })
      .mockReturnValueOnce({ data: [clock], count: 1 })
      .mockReturnValueOnce({ data: [{ ...clock, casework_deadline_extensions: [{ id: "request" }] }] });
    const client = clockClient(read);
    render(view(deskApi([item], (cases) => loadPendingCaseExtensions(client, cases))));

    for (const attempts of [1, 2]) {
      expect(await screen.findByText("Pending extensions unavailable.")).toBeVisible();
      expect(radar().queryByRole("button", { name: "Pending extensions: 0" })).not.toBeInTheDocument();
      expect(read).toHaveBeenCalledTimes(attempts);
      fireEvent.click(radar().getByRole("button", { name: "Retry pending extensions" }));
    }
    expect(await radarAfterLoad("Pending extensions: 1")).toBeVisible();
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("refreshes the queue before retrying extensions for a disappeared issue", async () => {
    const cases = [deskCase(1), deskCase(2)];
    const clock = { id: "clock", case_id: cases[0].id };
    const read = vi.fn(({ case_id }) => case_id ? { data: [clock], count: 1 }
      : { data: [{ ...clock, casework_deadline_extensions: [] }] });
    const visible = vi.fn().mockReturnValue({ data: [] });
    const client = clockClient(read, visible);
    const pending = vi.fn((items) => loadPendingCaseExtensions(client, items));
    const refreshed = Promise.withResolvers();
    const api = deskApi(cases, pending);
    api.loadDesk.mockReturnValueOnce(Promise.resolve({ cases, kpis: {} })).mockReturnValueOnce(refreshed.promise);
    render(view(api));

    expect(await screen.findByText("Pending extensions unavailable.")).toBeVisible();
    expect(radar().queryByRole("button", { name: "Pending extensions: 0" })).not.toBeInTheDocument();
    expect(visible).toHaveBeenCalledWith(expect.objectContaining({ id: cases.map(({ id }) => id), status: "active" }));
    fireEvent.click(radar().getByRole("button", { name: "Retry pending extensions" }));
    expect(api.loadDesk).toHaveBeenCalledTimes(2);
    expect(pending).toHaveBeenCalledTimes(1);
    visible.mockReturnValue({ data: [{ id: cases[0].id }] });
    await act(async () => refreshed.resolve({ cases: cases.slice(0, 1), kpis: {} }));
    expect(await radarAfterLoad("Pending extensions: 0")).toBeVisible();
    expect(pending.mock.calls.map(([items]) => items.map(({ id }) => id))).toEqual([
      cases.map(({ id }) => id), [cases[0].id],
    ]);
  });

  it("rejects a silently filtered deadline or an unsatisfied assurance instead of counting zero", async () => {
    const item = deskCase(1);
    const client = clockClient(vi.fn()
      .mockReturnValueOnce({ data: [{ id: "clock", case_id: item.id }], count: 1 })
      .mockReturnValueOnce({ data: [] })
      .mockReturnValueOnce({ data: [], count: 0 }));
    client.rpc.mockResolvedValue({ data: { assured: false, blocked: false } });
    await expect(loadPendingCaseExtensions(client, [item])).rejects.toThrow("unavailable");
    expect(client.rpc).not.toHaveBeenCalled();
    await expect(loadPendingCaseExtensions(client, [item])).rejects.toThrow("unavailable");
    expect(client.rpc).toHaveBeenCalledWith("get_staff_mfa_standing");
  });
});
