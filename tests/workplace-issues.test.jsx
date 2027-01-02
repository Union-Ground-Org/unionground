import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  listWorkplaceIssues, saveWorkplaceIssue, workplaceIssueOpenRefusalKey, workplaceIssueWriteRefusalKey,
  workplaceIssuesApi, workplaceIssuesPracticeApi,
} from "../src/features/workplaceIssues/api.js";
import { WorkplaceIssuesPage, readWorkplaceIssueAddress, workplaceIssueAddress } from "../src/features/workplaceIssues/WorkplaceIssuesPage.jsx";
import { WorkplaceIssueForm, workplaceIssueFieldErrors } from "../src/features/workplaceIssues/WorkplaceIssueForm.jsx";
import { WorkplaceIssueDetail } from "../src/features/workplaceIssues/WorkplaceIssueDetail.jsx";
import { TrackAsWorkplaceIssue } from "../src/features/workplaceIssues/TrackAsWorkplaceIssue.jsx";
import { workplaceIssueRefusalsCatalogue } from "../src/lib/i18n/workplaceIssueRefusals.js";
import { workplaceIssuesCatalogue } from "../src/lib/i18n/workplaceIssues.js";
import { withoutUnconfirmedWorkplaceIssues, visibleOrganizationWorkspaceLinks } from "../src/lib/organizationWorkspaceAccess.js";
import { STAFF_ROLE_NAVIGATION, staffRailGroups } from "../src/lib/staffNavigation.js";
import { WORKSPACE_PAGES } from "../src/lib/workspacePages.js";
import { StewardOpenIssues } from "../src/components/StewardOpenIssues.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

// REQ-UG-STEWARD-ISSUE-TRACKER-20261218 (#14666, slice 2; 6A and 9A).
const tr = (key, vars, lang = "en") => t(lang, key, vars);
const issue = (overrides = {}) => ({
  id: "i1", chapterId: "ch-1", title: "Broken ladder in bay 3", worksiteUnitId: "u1", worksiteName: "North plant",
  worksiteOther: null, raisedOn: "2026-12-18", status: "open", closingNote: null, closedAt: null,
  loggedByName: "Sam Steward", loggedByFormer: false, loggedByYou: true, membersCount: 1,
  members: [{ userId: "m1", name: "Rae Member" }], caseLinked: false, caseId: null, caseReference: null,
  taskId: null, taskTitle: null, sourceIntakeReportId: null, revision: 3, description: "The ladder rung is cracked.",
  history: [{ kind: "logged", toStatus: "open", at: "2026-12-18T15:00:00Z", byYou: true, actorName: "Sam Steward" }],
  ...overrides,
});
const page = (overrides = {}) => ({
  canWrite: true, counts: { open: 2, in_progress: 1, closed: 4 },
  worksites: [{ id: "u1", name: "North plant", kind: "worksite" }], issues: [issue()], nextBefore: null, ...overrides,
});
function fakeApi(overrides = {}) {
  return {
    list: vi.fn(async () => page()),
    get: vi.fn(async () => issue()),
    save: vi.fn(async (input) => issue({ id: "i2", title: input.fields.title })),
    setStatus: vi.fn(async ({ status, note }) => issue({ status, closingNote: note, revision: 4 })),
    addUpdate: vi.fn(async () => issue({ revision: 4 })),
    convertToCase: vi.fn(async () => issue({ status: "in_progress", caseLinked: true, caseId: "case-9", caseReference: "RC-12" })),
    convertToTask: vi.fn(async () => issue({ status: "in_progress", taskId: "t1", taskTitle: "Broken ladder in bay 3" })),
    trackIntakeReport: vi.fn(async () => issue({ id: "i5", sourceIntakeReportId: "r1" })),
    ...overrides,
  };
}
const wrap = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
// What the scoped member search answers: at most 20 people, and whether more match.
const found = (candidates, has_more = false) => ({ candidates, has_more });
const lost = () => Object.assign(new TypeError("Failed to fetch"), { status: 0 });
const refusal = (hint, code = "42501", message = "x") => Object.assign(new Error(`Workplace issues: ${message}`), { code, hint });

afterEach(() => { cleanup(); });

describe("the tracker's calls", () => {
  it("preserves a switch refusal through every bound read and write, including report tracking", async () => {
    const api = workplaceIssuesApi({ rpc: async () => ({ error: refusal("switch_off") }) });
    for (const [action, input] of [
      ["list", { chapterId: "ch-1" }], ["get", "i1"], ["save", { fields: {} }],
      ["setStatus", { issueId: "i1", status: "open" }], ["addUpdate", { issueId: "i1", note: "Update" }],
      ["convertToCase", { issueId: "i1", memberId: "m1" }], ["convertToTask", { issueId: "i1" }],
      ["trackIntakeReport", { reportId: "r1" }],
    ]) {
      const key = action === "list" || action === "get" ? workplaceIssueOpenRefusalKey : workplaceIssueWriteRefusalKey;
      await expect(api[action](input).catch(key)).resolves.toBe("workplaceIssues.refused.switchOff");
    }
  });

  it("sends the list filters and keyset page to list_chapter_workplace_issues", async () => {
    const client = { rpc: vi.fn(async () => ({ data: { canWrite: true, counts: { open: 1, in_progress: 0, closed: 0 }, worksites: [], issues: [], nextBefore: null }, error: null })) };
    await listWorkplaceIssues(client, { chapterId: "ch-1", statuses: ["open"], worksiteUnitId: "u1", before: { raisedOn: "2026-12-01", id: "i9" } });
    expect(client.rpc).toHaveBeenCalledWith("list_chapter_workplace_issues", {
      p_chapter_id: "ch-1", p_status: ["open"], p_worksite_unit_id: "u1", p_worksite_other: false,
      p_before: { raisedOn: "2026-12-01", id: "i9" }, p_limit: 25,
    });
  });

  it("keeps the server's code and hint on a refusal", async () => {
    const client = { rpc: vi.fn(async () => ({ data: null, error: { message: "workplace issues off", code: "42501", hint: "switch_off" } })) };
    await expect(saveWorkplaceIssue(client, { fields: {}, requestKey: "k" })).rejects.toMatchObject({ code: "42501", hint: "switch_off" });
    expect(workplaceIssuesApi(null)).toBeNull();
  });

  it("names why an open was refused, and treats a lost answer as no refusal", () => {
    expect(workplaceIssueOpenRefusalKey(refusal("switch_off"))).toBe("workplaceIssues.refused.switchOff");
    expect(workplaceIssueOpenRefusalKey(refusal("other_chapter"))).toBe("workplaceIssues.refused.otherChapter");
    expect(workplaceIssueOpenRefusalKey(refusal("not_found", "P0002"))).toBe("workplaceIssues.refused.notFound");
    expect(workplaceIssueOpenRefusalKey(refusal("mfa"))).toBe("workplaceIssues.refused.mfa");
    expect(workplaceIssueOpenRefusalKey(refusal(null, "42501", "step-up required"))).toBe("workplaceIssues.refused.fullSession");
    expect(workplaceIssueOpenRefusalKey({ code: "42501", hint: "shared-demo-practice-only" })).toBe("rpcError.sharedDemoPracticeOnly");
    expect(workplaceIssueOpenRefusalKey(lost())).toBeNull();
  });

  it("names a write's refusal by its field or rule", () => {
    expect(workplaceIssueWriteRefusalKey(refusal("title", "22023"))).toBe("workplaceIssues.form.titleInvalid");
    expect(workplaceIssueWriteRefusalKey(refusal("members_limit", "22023"))).toBe("workplaceIssues.form.membersLimit");
    expect(workplaceIssueWriteRefusalKey(refusal("closing_note", "22023"))).toBe("workplaceIssues.detail.closingNoteRequired");
    expect(workplaceIssueWriteRefusalKey(refusal(null, "PT409"))).toBe("workplaceIssues.changed");
    expect(workplaceIssueWriteRefusalKey(refusal("other_chapter", "22023", "switch to the issue's chapter first"))).toBe("workplaceIssues.detail.switchChapter");
    expect(workplaceIssueWriteRefusalKey(lost())).toBeNull();
  });

  it("lets a shared demo persona read and never write", async () => {
    const api = fakeApi();
    const practice = workplaceIssuesPracticeApi(api);
    await practice.list({ chapterId: "ch-1" });
    expect(api.list).toHaveBeenCalled();
    await expect(practice.save({})).rejects.toMatchObject({ hint: "shared-demo-practice-only" });
    expect(api.save).not.toHaveBeenCalled();
  });
});

describe("where the tracker lives", () => {
  it("is a Steward page under Chapter at /m/steward/workplace-issues", () => {
    const row = STAFF_ROLE_NAVIGATION.steward.find((item) => item.key === "steward-workplace-issues");
    expect(row).toMatchObject({ path: "/m/steward/workplace-issues", viewKey: "steward", sectionId: "steward-workplace-issues" });
    expect(WORKSPACE_PAGES.some((item) => item.path === "/m/steward/workplace-issues")).toBe(true);
    const chapter = staffRailGroups("steward", STAFF_ROLE_NAVIGATION.steward).find((group) => group.key === "chapter");
    expect(chapter.items.map((item) => item.key)).toContain("steward-workplace-issues");
  });

  it("stays out of navigation until the tracker's own read has answered", () => {
    const items = STAFF_ROLE_NAVIGATION.steward;
    expect(withoutUnconfirmedWorkplaceIssues(items, { hat: "steward" }).some((item) => item.key === "steward-workplace-issues")).toBe(false);
    expect(visibleOrganizationWorkspaceLinks(items, { hat: "steward", roles: ["steward"], workplaceIssues: false }).some((item) => item.key === "steward-workplace-issues")).toBe(false);
    expect(visibleOrganizationWorkspaceLinks(items, { hat: "steward", roles: ["steward"], workplaceIssues: true }).some((item) => item.key === "steward-workplace-issues")).toBe(true);
  });

  it("adds a Your open work row with the open count only once the tracker answered", () => {
    const onOpenPage = vi.fn();
    const { unmount } = wrap(<StewardOpenIssues onOpenPage={onOpenPage} />);
    expect(screen.queryByText(tr("staffnav.workplaceIssues"))).toBeNull();
    unmount();
    wrap(<StewardOpenIssues onOpenPage={onOpenPage} workplaceIssues={{ open: 3 }} />);
    expect(screen.getByText(tr("staffnav.workplaceIssues"))).toBeTruthy();
    expect(screen.getByText("3 open")).toBeTruthy();
  });

  it("keeps its filters and open issue in the address", () => {
    expect(readWorkplaceIssueAddress("?status=closed&worksite=u1&issue=i1")).toEqual({ status: "closed", worksite: "u1", issueId: "i1" });
    expect(readWorkplaceIssueAddress("?status=nope&workplaceIssue=i7")).toEqual({ status: "", worksite: "", issueId: "i7" });
    expect(workplaceIssueAddress({ status: "open", worksite: "elsewhere", issueId: "" })).toBe("?status=open&worksite=elsewhere");
  });
});

describe("the list", () => {
  it("shows each status with its true count and filters by status and worksite", async () => {
    const api = fakeApi();
    wrap(<WorkplaceIssuesPage api={api} chapterId="ch-1" initialView={{ status: "", worksite: "", issueId: "" }} />);
    expect(await screen.findByText("Broken ladder in bay 3")).toBeTruthy();
    expect(screen.getByRole("button", { name: "All (7)" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Closed (4)" }));
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ statuses: ["closed"] })));
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.filter.worksite")), { target: { value: "elsewhere" } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ statuses: ["closed"], worksiteUnitId: null, worksiteOther: true })));
    expect(screen.getByText(/1 worker involved/)).toBeTruthy();
  });

  // UX-UG-WORKPLACE-ISSUE-WITHOUT-A-WORKSITE-HAS-NO-FILTER-20261229 (#15912)
  it.each([["en", "No worksite"], ["es", "Sin lugar de trabajo"]])("finds the issues whose worksite was removed, on every page of them (%s)", async (lang, name) => {
    const orphan = (more) => issue({ worksiteUnitId: null, worksiteName: null, ...more });
    const before = { raisedOn: "2026-12-18", id: "i1" };
    const client = { rpc: vi.fn(async (_name, sent) => ({ error: null, data: !sent.p_worksite_none ? page()
      : sent.p_before ? page({ issues: [orphan({ id: "i0", title: "Heat in the kitchen" })] })
        : page({ counts: { open: 1, in_progress: 1, closed: 0 }, issues: [orphan()], nextBefore: before }) })) };
    const onCounts = vi.fn();
    wrap(<WorkplaceIssuesPage api={workplaceIssuesApi(client)} chapterId="ch-1" onCounts={onCounts} initialView={{ status: "", worksite: "", issueId: "" }} />, lang);
    await screen.findByText("Broken ladder in bay 3");
    // Every other list is asked as before, without the seventh name.
    expect(client.rpc.mock.calls[0][1]).not.toHaveProperty("p_worksite_none");
    onCounts.mockClear();
    const select = screen.getByLabelText(tr("workplaceIssues.filter.worksite", {}, lang));
    fireEvent.change(select, { target: { value: within(select).getByRole("option", { name }).value } });
    expect(await screen.findByRole("button", { name: `${tr("workplaceIssues.filter.all", {}, lang)} (2)` })).toBeTruthy();
    expect(client.rpc).toHaveBeenLastCalledWith("list_chapter_workplace_issues", expect.objectContaining({ p_worksite_none: true, p_worksite_unit_id: null, p_worksite_other: false, p_before: null }));
    expect(onCounts).not.toHaveBeenCalled();
    expect(readWorkplaceIssueAddress()).toMatchObject({ worksite: select.value });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.loadMore", {}, lang) }));
    expect(await screen.findByText("Heat in the kitchen")).toBeTruthy();
    expect(client.rpc).toHaveBeenLastCalledWith("list_chapter_workplace_issues", expect.objectContaining({ p_worksite_none: true, p_before: before }));
    // The choice stands in the address: a link opens the same list.
    cleanup();
    client.rpc.mockClear();
    wrap(<WorkplaceIssuesPage api={workplaceIssuesApi(client)} chapterId="ch-1" />, lang);
    await screen.findByText("Broken ladder in bay 3");
    expect(client.rpc.mock.calls[0][1]).toMatchObject({ p_worksite_none: true });
    globalThis.history.replaceState(null, "", "/");
  });

  it.each(["en", "es"])("never calls a worksite it does not know No worksite (%s)", async (lang) => {
    wrap(<WorkplaceIssuesPage api={fakeApi()} chapterId="ch-1" initialView={{ status: "", worksite: "u9", issueId: "" }} />, lang);
    await screen.findByText("Broken ladder in bay 3");
    const select = screen.getByLabelText(tr("workplaceIssues.filter.worksite", {}, lang));
    expect(select.value).toBe("u9");
    const names = within(select).getAllByRole("option").map((option) => option.textContent);
    expect(new Set(names).size).toBe(names.length);
    expect(select.selectedOptions[0].textContent).not.toBe(tr("workplaceIssues.worksiteNone", {}, lang));
  });

  it("reports the open count for the rail pill", async () => {
    const onCounts = vi.fn();
    wrap(<WorkplaceIssuesPage api={fakeApi()} chapterId="ch-1" onCounts={onCounts} initialView={{ status: "", worksite: "", issueId: "" }} />);
    await waitFor(() => expect(onCounts).toHaveBeenCalledWith({ open: 2, in_progress: 1, closed: 4 }));
    cleanup();
    const narrowed = vi.fn();
    const api = fakeApi();
    wrap(<WorkplaceIssuesPage api={api} chapterId="ch-1" onCounts={narrowed} initialView={{ status: "", worksite: "u1", issueId: "" }} />);
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    await screen.findByText("Broken ladder in bay 3");
    expect(narrowed).not.toHaveBeenCalled();
  });

  it("never shows a failed read as an empty list", async () => {
    const api = fakeApi({ list: vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue(page()) });
    wrap(<WorkplaceIssuesPage api={api} chapterId="ch-1" initialView={{ status: "", worksite: "", issueId: "" }} />);
    expect(await screen.findByText(tr("workplaceIssues.loadFailed"))).toBeTruthy();
    expect(screen.queryByText(tr("workplaceIssues.empty"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.retryLoad") }));
    expect(await screen.findByText("Broken ladder in bay 3")).toBeTruthy();
  });

  it("says why a refused read shows nothing", async () => {
    wrap(<WorkplaceIssuesPage api={fakeApi({ list: vi.fn(async () => { throw refusal("switch_off"); }) })} chapterId="ch-1" initialView={{ status: "", worksite: "", issueId: "" }} />);
    expect(await screen.findByText(tr("workplaceIssues.refused.switchOff"))).toBeTruthy();
    expect(screen.queryByText(tr("workplaceIssues.form.newTitle"))).toBeNull();
  });

  it("pages with Show more", async () => {
    const api = fakeApi({ list: vi.fn()
      .mockResolvedValueOnce(page({ nextBefore: { raisedOn: "2026-12-18", id: "i1" } }))
      .mockResolvedValueOnce(page({ issues: [issue({ id: "i0", title: "Heat in the kitchen" })] })) });
    wrap(<WorkplaceIssuesPage api={api} chapterId="ch-1" initialView={{ status: "", worksite: "", issueId: "" }} />);
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.loadMore") }));
    expect(await screen.findByText("Heat in the kitchen")).toBeTruthy();
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ before: { raisedOn: "2026-12-18", id: "i1" } }));
  });
});

describe("the form", () => {
  const renderForm = (api, props = {}) => wrap(<WorkplaceIssueForm api={api} chapterId="ch-1" today="2026-12-20" zoneName="EST"
    worksites={[{ id: "u1", name: "North plant" }]} {...props} />);
  const fill = () => {
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.form.title")), { target: { value: "Broken ladder" } });
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.form.description")), { target: { value: "Cracked rung" } });
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.form.worksite")), { target: { value: "u1" } });
  };
  const save = () => fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.save") }));

  it("explains each required field beside it and sends nothing", async () => {
    const api = fakeApi();
    renderForm(api);
    save();
    expect(await screen.findByText(tr("workplaceIssues.form.titleRequired"))).toBeTruthy();
    expect(screen.getByText(tr("workplaceIssues.form.descriptionRequired"))).toBeTruthy();
    expect(screen.getByText(tr("workplaceIssues.form.worksiteRequired"))).toBeTruthy();
    expect(api.save).not.toHaveBeenCalled();
    expect(workplaceIssueFieldErrors({ title: "a", description: "b", worksite: "__other__", worksiteOther: " ", raisedOn: "2026-12-21" }, "2026-12-20"))
      .toEqual({ worksiteOther: "workplaceIssues.form.worksiteOtherRequired", raisedOn: "workplaceIssues.form.raisedOnFuture" });
  });

  it("states the limits before they are reached", () => {
    renderForm(fakeApi());
    expect(screen.getByText(tr("workplaceIssues.form.titleHint", { max: 160 }))).toBeTruthy();
    expect(screen.getByText(tr("workplaceIssues.form.raisedOnHint", { zone: "EST" }))).toBeTruthy();
    expect(screen.getByLabelText(tr("workplaceIssues.form.raisedOn")).getAttribute("max")).toBe("2026-12-20");
  });

  it("logs the issue in the chapter with a request key", async () => {
    const api = fakeApi();
    const onSaved = vi.fn();
    renderForm(api, { onSaved });
    fill();
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.save).toHaveBeenCalledWith(expect.objectContaining({
      issueId: null, members: [], expectedRevision: null, requestKey: expect.any(String),
      fields: { chapterId: "ch-1", title: "Broken ladder", description: "Cracked rung", raisedOn: "2026-12-20", worksiteUnitId: "u1", worksiteOther: null },
    }));
    expect(screen.getByText(tr("workplaceIssues.form.saved"))).toBeTruthy();
  });

  it("keeps the text with Try again after a refused save", async () => {
    const api = fakeApi({ save: vi.fn().mockRejectedValueOnce(refusal("switch_off")).mockResolvedValue(issue({ id: "i2" })) });
    renderForm(api);
    fill();
    save();
    expect(await screen.findByText(tr("workplaceIssues.refused.switchOff"))).toBeTruthy();
    expect(screen.getByLabelText(tr("workplaceIssues.form.title")).value).toBe("Broken ladder");
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.retry") }));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
    expect(api.save.mock.calls[1][0].requestKey).toBe(api.save.mock.calls[0][0].requestKey);
  });

  it("locks a save whose answer was lost and checks again with the same key", async () => {
    const api = fakeApi({ save: vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue(issue({ id: "i2" })) });
    renderForm(api);
    fill();
    save();
    expect(await screen.findByText(tr("workplaceIssues.form.unconfirmed"))).toBeTruthy();
    expect(screen.getByLabelText(tr("workplaceIssues.form.title")).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: tr("workplaceIssues.form.retry") })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.checkAgain") }));
    expect(await screen.findByText(tr("workplaceIssues.form.saved"))).toBeTruthy();
    expect(api.save.mock.calls[1][0]).toEqual(api.save.mock.calls[0][0]);
  });

  it("marks a field the server refused beside the field", async () => {
    renderForm(fakeApi({ save: vi.fn(async () => { throw refusal("raised_on", "22023"); }) }));
    fill();
    save();
    expect(await screen.findByText(tr("workplaceIssues.form.raisedOnInvalid"))).toBeTruthy();
  });

  it("will not add a member whose name the server says is shared beyond this page", async () => {
    const api = fakeApi();
    renderForm(api, { searchMembers: async () => found([{ userId: "m1", fullName: "Rae Member", chapterName: "North", is_ambiguous: true }], true) });
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.form.memberSearch")), { target: { value: "Rae" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberSearchButton") }));
    fireEvent.click(await screen.findByText(tr("workplaceIssues.form.memberAdd", { name: "Rae Member · North" })));
    fill();
    save();
    await waitFor(() => expect(api.save).toHaveBeenCalledOnce());
    expect(api.save.mock.calls[0][0].members ?? []).toEqual([]);
  });

  it.each([true, false])("says when more people match than it shows (%s)", async (more) => {
    renderForm(fakeApi(), { searchMembers: async () => found([{ userId: "m1", fullName: "Rae Member", chapterName: "North" }], more) });
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.form.memberSearch")), { target: { value: "Rae" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberSearchButton") }));
    await screen.findByRole("button", { name: tr("workplaceIssues.form.memberAdd", { name: "Rae Member · North" }) });
    expect(Boolean(screen.queryByText(tr("caseIntake.memberSearchCapped")))).toBe(more);
  });

  it("adds members found by search, up to twenty", async () => {
    const searchMembers = vi.fn(async () => found([{ userId: "m1", fullName: "Rae Member", chapterName: "North" }]));
    const api = fakeApi();
    renderForm(api, { searchMembers });
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.form.memberSearch")), { target: { value: "Rae" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberSearchButton") }));
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.form.memberAdd", { name: "Rae Member · North" }) }));
    fill();
    save();
    await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ members: ["m1"] })));
    expect(screen.getByText(tr("workplaceIssues.form.membersHint", { max: 20 }))).toBeTruthy();
  });

  it("allows a swap at 22 including hidden members, then applies the lower ceiling after a conflict (#15253)", async () => {
    const api = fakeApi({
      save: vi.fn().mockRejectedValueOnce(refusal(null, "PT409")).mockResolvedValueOnce(issue({ revision: 5 })),
      get: vi.fn(async () => issue({ revision: 4, membersCount: 21 })),
    });
    renderForm(api, { issue: issue({ membersCount: 22 }), searchMembers: async () => found([{ userId: "m2", fullName: "Lee Member", chapterName: "North" }]) });
    const search = screen.getByLabelText(tr("workplaceIssues.form.memberSearch"));
    expect(search.disabled).toBe(true);
    expect(screen.getByText(tr("workplaceIssues.form.membersReturning", { max: 22 }))).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberRemove", { name: "Rae Member" }) }));
    expect(search.disabled).toBe(false);
    fireEvent.change(search, { target: { value: "Lee" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberSearchButton") }));
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.form.memberAdd", { name: "Lee Member · North" }) }));
    expect(search.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.saveEdit") }));
    expect(await screen.findByText(tr("workplaceIssues.form.membersReturning", { max: 21 }))).toBeVisible();
    expect(search.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.saveEdit") }));
    await waitFor(() => expect(api.save).toHaveBeenLastCalledWith(expect.objectContaining({
      expectedRevision: 4, members: ["m2"], fields: expect.objectContaining({ membersShown: ["m1"] }),
    })));
  });

  it("never calls an edit saved after a lost answer when the issue did not move", async () => {
    const api = fakeApi({ save: vi.fn(async () => { throw lost(); }), get: vi.fn(async () => issue()) });
    renderForm(api, { issue: issue(), searchMembers: vi.fn(async () => found([{ userId: "m2", fullName: "Lee Member" }])) });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberRemove", { name: "Rae Member" }) }));
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.saveEdit") }));
    expect(await screen.findByText(tr("workplaceIssues.form.failed"))).toBeTruthy();
    expect(screen.queryByText(tr("workplaceIssues.form.savedEdit"))).toBeNull();
    expect(screen.getByRole("button", { name: tr("workplaceIssues.form.retry") })).toBeTruthy();
  });

  it("confirms a lost edit when a previously hidden member becomes visible (#15253)", async () => {
    const current = issue({ revision: 4, members: [{ userId: "m2", name: "Pat Member" }] });
    const api = fakeApi({ save: vi.fn().mockRejectedValue(lost()), get: vi.fn(async () => current) });
    const onSaved = vi.fn();
    renderForm(api, { issue: issue({ membersCount: 2 }), onSaved });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberRemove", { name: "Rae Member" }) }));
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.saveEdit") }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(current, { created: false }));
    expect(screen.getByText(tr("workplaceIssues.form.savedEdit"))).toBeTruthy();
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it("does not confirm a lost edit if a member marked for removal is still present", async () => {
    const current = issue({ revision: 4 });
    const api = fakeApi({ save: vi.fn().mockRejectedValue(lost()), get: vi.fn(async () => current) });
    renderForm(api, { issue: issue() });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberRemove", { name: "Rae Member" }) }));
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.saveEdit") }));
    expect(await screen.findByText(tr("workplaceIssues.form.changed"))).toBeTruthy();
    expect(screen.queryByText(tr("workplaceIssues.form.savedEdit"))).toBeNull();
  });

  it.each(["conflict", "lost answer"])("retries on the fresh revision without removing a newly visible member after a %s", async (kind) => {
    const onSaved = vi.fn();
    const current = issue({ title: "Their title", revision: 4, membersCount: 2,
      members: [...issue().members, { userId: "m2", name: "Pat Member" }] });
    const api = fakeApi({
      save: vi.fn().mockRejectedValueOnce(kind === "conflict" ? refusal(null, "PT409") : lost()).mockResolvedValueOnce(issue({ revision: 5 })),
      get: vi.fn(async () => current),
    });
    renderForm(api, { issue: issue({ membersCount: 2 }), onSaved });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberRemove", { name: "Rae Member" }) }));
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.form.title")), { target: { value: "My title" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.saveEdit") }));
    expect(await screen.findByText(tr("workplaceIssues.form.changed"))).toBeTruthy();
    expect(screen.getByLabelText(tr("workplaceIssues.form.title")).value).toBe("My title");
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ revision: 4 }), { stale: true });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.saveEdit") }));
    await waitFor(() => expect(api.save).toHaveBeenLastCalledWith(expect.objectContaining({
      expectedRevision: 4, members: ["m2"], fields: expect.objectContaining({ title: "My title", membersShown: ["m1", "m2"] }),
    })));
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ revision: 5 }), { created: false });
  });

  it("keeps who is involved when the editor cannot see every member", async () => {
    const api = fakeApi({ save: vi.fn(async () => issue()) });
    renderForm(api, { issue: issue({ membersCount: 3 }) });
    expect(screen.getByText(tr("workplaceIssues.form.membersKept", { count: 2 }))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.saveEdit") }));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ issueId: "i1", members: null, expectedRevision: 3, requestKey: null })));
  });

  // #15117 line 1: the members the editor is shown can change; the server keeps the rest.
  it("lets an editor who cannot see every member remove one they can see, and counts the others toward the limit", async () => {
    const api = fakeApi({ save: vi.fn(async () => issue()) });
    const view = renderForm(api, { issue: issue({ membersCount: 20 }), searchMembers: vi.fn() });
    const search = screen.getByLabelText(tr("workplaceIssues.form.memberSearch"));
    expect(search.disabled).toBe(true);
    // A background refresh exposes another name without changing the issue.
    view.rerender(<LanguageProvider lang="en"><WorkplaceIssueForm api={api} chapterId="ch-1" searchMembers={vi.fn()}
      issue={issue({ membersCount: 20, members: [...issue().members, { userId: "m2", name: "Pat Member" }] })} /></LanguageProvider>);
    expect(search.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberRemove", { name: "Rae Member" }) }));
    expect(search.disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.saveEdit") }));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ issueId: "i1", members: [], fields: expect.objectContaining({ membersShown: ["m1"] }) })));
  });

  // #15117 line 8: details tracked from a member's report this reader cannot read stay as they are.
  it("leaves out details it cannot read and saves the other fields", async () => {
    const api = fakeApi({ save: vi.fn(async () => issue()) });
    renderForm(api, { issue: issue({ description: null, descriptionWithReport: true }) });
    expect(screen.getByText(tr("workplaceIssues.form.descriptionWithReport"))).toBeTruthy();
    expect(screen.queryByLabelText(tr("workplaceIssues.form.description"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.saveEdit") }));
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    expect(api.save.mock.calls[0][0].fields).not.toHaveProperty("description");
  });
});

describe("the detail", () => {
  const renderDetail = (api, props = {}) => wrap(<WorkplaceIssueDetail api={api} issueId="i1" zone="America/New_York" today="2026-12-20" onBack={() => {}} {...props} />);

  it("says why a refused open shows nothing", async () => {
    for (const [hint, key] of [["switch_off", "switchOff"], ["other_chapter", "otherChapter"], ["mfa", "mfa"]]) {
      renderDetail(fakeApi({ get: vi.fn(async () => { throw refusal(hint); }) }));
      expect(await screen.findByText(tr(`workplaceIssues.refused.${key}`))).toBeTruthy();
      cleanup();
    }
    renderDetail(fakeApi({ get: vi.fn(async () => { throw refusal("not_found", "P0002"); }) }));
    expect(await screen.findByText(tr("workplaceIssues.refused.notFound"))).toBeTruthy();
  });

  it("retries a failed read and follows only the links returned by the fresh read", async () => {
    const onOpenTask = vi.fn();
    const onOpenCase = vi.fn();
    const get = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue(issue({
      taskId: "t1", taskTitle: "Repair", caseLinked: true, caseReference: "RC-12", caseId: "c1",
    }));
    renderDetail(fakeApi({ get }), { onOpenCase, onOpenTask });
    expect(await screen.findByText(tr("workplaceIssues.detail.loadFailed"))).toHaveAttribute("role", "alert");
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.retryLoad") }));
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.link.openTask") }));
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.link.openCase", { reference: "RC-12" }) }));
    expect(onOpenTask).toHaveBeenCalledWith("t1");
    expect(onOpenCase).toHaveBeenCalledWith("c1");
  });

  it("checks again without resending when both a status change and its confirmation read lose their answers", async () => {
    const api = fakeApi({
      get: vi.fn().mockResolvedValueOnce(issue()).mockRejectedValueOnce(lost()).mockResolvedValue(issue({ status: "in_progress", revision: 4 })),
      setStatus: vi.fn().mockRejectedValue(lost()),
    });
    renderDetail(api);
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.detail.markInProgress") }));
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.form.checkAgain") }));
    expect(await screen.findByText(tr("workplaceIssues.detail.statusSaved"))).toBeTruthy();
    expect(api.setStatus).toHaveBeenCalledTimes(1);
  });

  it("shows the history on the chapter's clock with its zone", async () => {
    renderDetail(fakeApi());
    expect(await screen.findByText(/You logged the issue/)).toBeTruthy();
    expect(screen.getByText(/EST/)).toBeTruthy();
  });

  it("asks for a closing note before closing", async () => {
    const api = fakeApi();
    renderDetail(api);
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.detail.close") }));
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.detail.confirmClose") }));
    expect(await screen.findByText(tr("workplaceIssues.detail.closingNoteRequired"))).toBeTruthy();
    expect(api.setStatus).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.detail.closingNote")), { target: { value: "Ladder replaced" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.detail.confirmClose") }));
    await waitFor(() => expect(api.setStatus).toHaveBeenCalledWith({ issueId: "i1", status: "closed", note: "Ladder replaced", expectedRevision: 3 }));
    expect(await screen.findByRole("button", { name: tr("workplaceIssues.detail.reopen") })).toBeTruthy();
  });

  it("checks a status change whose answer was lost by reading the issue again", async () => {
    const api = fakeApi({
      setStatus: vi.fn(async () => { throw lost(); }),
      get: vi.fn().mockResolvedValueOnce(issue()).mockResolvedValue(issue({ status: "in_progress", revision: 4 })),
    });
    renderDetail(api);
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.detail.markInProgress") }));
    expect(await screen.findByText(tr("workplaceIssues.detail.statusSaved"))).toBeTruthy();
  });

  it("keeps an update with Check again when its answer was lost", async () => {
    const api = fakeApi({ addUpdate: vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue(issue({ revision: 4 })) });
    renderDetail(api);
    const box = await screen.findByLabelText(tr("workplaceIssues.detail.updateTitle"), { selector: "textarea" });
    fireEvent.change(box, { target: { value: "Spoke to the supervisor" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.detail.addUpdate") }));
    expect(await screen.findByText(tr("workplaceIssues.detail.unconfirmed"))).toBeTruthy();
    expect(box.value).toBe("Spoke to the supervisor");
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.checkAgain") }));
    expect(await screen.findByText(tr("workplaceIssues.detail.updateAdded"))).toBeTruthy();
    expect(api.addUpdate.mock.calls[1][0].requestKey).toBe(api.addUpdate.mock.calls[0][0].requestKey);
  });

  it("turns the issue into a grievance from a filled form, saved only on Open grievance (6A)", async () => {
    const api = fakeApi();
    renderDetail(api);
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.convert.toCase") }));
    expect(api.convertToCase).not.toHaveBeenCalled();
    expect(screen.getByLabelText(tr("workplaceIssues.convert.member")).value).toBe("m1");
    expect(screen.getByLabelText(tr("cases.caseType"))).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.openCase") }));
    expect(await screen.findByText(tr("caseIntake.wizard.chooseType"))).toHaveAttribute("role", "alert");
    expect(api.convertToCase).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(tr("cases.caseType")), { target: { value: "Safety" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.openCase") }));
    await waitFor(() => expect(api.convertToCase).toHaveBeenCalledWith(expect.objectContaining({
      issueId: "i1", memberId: "m1", requestKey: expect.any(String),
      caseFields: expect.objectContaining({ title: "Broken ladder in bay 3", description: "The ladder rung is cracked.", incidentDate: "2026-12-18", assignSelf: true, caseType: "Safety" }),
    })));
    expect(await screen.findByText(tr("workplaceIssues.link.caseWithReference", { reference: "RC-12" }))).toBeTruthy();
  });

  it.each([true, false])("says when more people match than the conversion shows (%s)", async (more) => {
    renderDetail(fakeApi(), { searchMembers: async () => found([{ userId: "m2", fullName: "Sam Lee" }], more) });
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.convert.toCase") }));
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.form.memberSearch")), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberSearchButton") }));
    await screen.findByRole("option", { name: "Sam Lee" });
    expect(Boolean(screen.queryByText(tr("caseIntake.memberSearchCapped")))).toBe(more);
  });

  it("keeps a conversion draft across a failed search and refuses an ambiguous member", async () => {
    const searchMembers = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue(found([
      { userId: "m2", fullName: "Sam Lee" }, { userId: "m3", fullName: "Sam Lee" },
    ]));
    const api = fakeApi();
    renderDetail(api, { searchMembers });
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.convert.toCase") }));
    const box = screen.getByLabelText(tr("workplaceIssues.form.memberSearch"));
    fireEvent.change(box, { target: { value: "Sam" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText(tr("workplaceIssues.form.memberSearchFailed"))).toHaveAttribute("role", "alert");
    expect(box).toHaveValue("Sam");
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.form.memberSearchButton") }));
    expect(await screen.findAllByRole("option", { name: "Sam Lee" })).toHaveLength(2);
    fireEvent.change(screen.getByLabelText(tr("workplaceIssues.convert.member")), { target: { value: "m2" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.openCase") }));
    expect(await screen.findByText(tr("workplaceIssues.convert.memberAmbiguous"))).toBeTruthy();
    expect(api.convertToCase).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.cancel") }));
    expect(box).not.toBeInTheDocument();
  });

  it("keeps a corrected task title after a conflict and lets the reader cancel", async () => {
    const api = fakeApi({ convertToTask: vi.fn().mockRejectedValue(refusal(null, "PT409")) });
    renderDetail(api);
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.convert.toTask") }));
    const title = screen.getByLabelText(tr("workplaceIssues.convert.taskName"));
    fireEvent.change(title, { target: { value: "Repair ladder" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.makeTask") }));
    expect(await screen.findByText(tr("workplaceIssues.changed"))).toHaveAttribute("role", "alert");
    expect(title).toHaveValue("Repair ladder");
    expect(api.get).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.cancel") }));
    expect(title).not.toBeInTheDocument();
  });

  it("turns the issue into a task with the title only (6A)", async () => {
    const api = fakeApi();
    renderDetail(api);
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.convert.toTask") }));
    expect(screen.getByText(tr("workplaceIssues.convert.taskHint", { max: 160 }))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.makeTask") }));
    await waitFor(() => expect(api.convertToTask).toHaveBeenCalledWith({ issueId: "i1", title: "Broken ladder in bay 3", requestKey: expect.any(String) }));
    expect(await screen.findByText(tr("workplaceIssues.link.task", { title: "Broken ladder in bay 3" }))).toBeTruthy();
  });

  it("hides a grievance reference the reader cannot open", async () => {
    renderDetail(fakeApi({ get: vi.fn(async () => issue({ caseLinked: true, caseId: null, caseReference: null })) }));
    expect(await screen.findByText(tr("workplaceIssues.link.case"))).toBeTruthy();
    expect(screen.queryByText(/RC-/)).toBeNull();
    expect(screen.queryByRole("button", { name: tr("workplaceIssues.convert.toCase") })).toBeNull();
  });

  it("counts members the reader does not cover without naming them (7A)", async () => {
    renderDetail(fakeApi({ get: vi.fn(async () => issue({ membersCount: 3 })) }));
    expect(await screen.findByText(/2 more you do not cover/)).toBeTruthy();
  });

  // #15117 line 1: the history names who was added and removed, under the same rule as the names (7A).
  it("names members added and removed in the history only where the reader may", async () => {
    renderDetail(fakeApi({ get: vi.fn(async () => issue({ history: [
      { kind: "member_added", at: "2026-12-18T15:00:00Z", byYou: true, memberName: "Rae Member", memberFormer: false },
      { kind: "member_removed", at: "2026-12-18T15:01:00Z", byYou: false, actorName: "Lee Steward", memberName: null, memberFormer: false },
      { kind: "member_removed", at: "2026-12-18T15:02:00Z", byYou: false, actorName: "Lee Steward", memberName: null, memberFormer: true },
    ] })) }));
    expect(await screen.findByText(/You added Rae Member/)).toBeTruthy();
    expect(screen.getByText(new RegExp(`Lee Steward removed ${tr("workplaceIssues.history.memberHidden")}`))).toBeTruthy();
    expect(screen.getByText(new RegExp(`Lee Steward removed ${tr("workplaceIssues.history.memberFormer")}`))).toBeTruthy();
  });

  // #15117 line 8: details tracked from a member's report read only where the report reads.
  it("says the details stay with the member's report and opens a grievance without them", async () => {
    const api = fakeApi({ get: vi.fn(async () => issue({ description: null, descriptionWithReport: true, sourceIntakeReportId: "r1" })) });
    renderDetail(api);
    expect(await screen.findByText(tr("workplaceIssues.detail.descriptionWithReport"))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.toCase") }));
    fireEvent.change(screen.getByLabelText(tr("cases.caseType")), { target: { value: "Safety" } });
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.openCase") }));
    await waitFor(() => expect(api.convertToCase).toHaveBeenCalled());
    expect(api.convertToCase.mock.calls[0][0].caseFields).not.toHaveProperty("description");
  });

  // #15117 line 6: a retry after the task it made was removed names why and starts anew.
  it("says the earlier task was removed and makes a new one with a new key", async () => {
    const api = fakeApi({ convertToTask: vi.fn().mockRejectedValueOnce(refusal("converted_task_removed", "22023", "the task made from this issue was removed"))
      .mockResolvedValue(issue({ status: "in_progress", taskId: "t2", taskTitle: "Broken ladder in bay 3" })) });
    renderDetail(api);
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.convert.toTask") }));
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.makeTask") }));
    expect(await screen.findByText(tr("workplaceIssues.detail.convertedTaskRemoved"))).toBeTruthy();
    expect(screen.getByLabelText(tr("workplaceIssues.convert.taskName")).value).toBe("Broken ladder in bay 3");
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.makeTask") }));
    await waitFor(() => expect(api.convertToTask).toHaveBeenCalledTimes(2));
    expect(api.convertToTask.mock.calls[1][0].requestKey).not.toBe(api.convertToTask.mock.calls[0][0].requestKey);
  });

  it("says an archived task is to be restored in Tasks", async () => {
    renderDetail(fakeApi({ convertToTask: vi.fn(async () => { throw refusal("converted_task_archived", "22023", "the task made from this issue is archived"); }) }));
    fireEvent.click(await screen.findByRole("button", { name: tr("workplaceIssues.convert.toTask") }));
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.convert.makeTask") }));
    expect(await screen.findByText(tr("workplaceIssues.detail.convertedTaskArchived"))).toBeTruthy();
  });

  it("offers no conversion on a closed issue", async () => {
    renderDetail(fakeApi({ get: vi.fn(async () => issue({ status: "closed", closingNote: "Fixed", closedAt: "2026-12-19T10:00:00Z" })) }));
    expect(await screen.findByText(tr("workplaceIssues.convert.closedHelp"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: tr("workplaceIssues.convert.toTask") })).toBeNull();
  });
});

// #15752: a limit in the box makes the browser cut the end of a paste without a
// word. Each box keeps the whole text and says by how much it is too long; a
// press sends nothing and takes the person to that box.
describe.each(["en", "es"])("a long paste is never cut (%s)", (lang) => {
  const over = (count, max) => tr(count === 1 ? "workplaceIssues.tooLong.one" : "workplaceIssues.tooLong", { over: count, max }, lang);
  const name = (key) => tr(key, undefined, lang);
  const box = (key) => screen.getByRole("textbox", { name: name(key) });
  const press = (key) => fireEvent.click(screen.getByRole("button", { name: name(key) }));
  const put = (key, value) => fireEvent.change(box(key), { target: { value } });
  const held = (key, count, max) => {
    expect(box(key)).not.toHaveAttribute("maxlength");
    expect(box(key).value.endsWith("LAST WORDS")).toBe(true);
    expect(box(key)).toHaveAttribute("aria-invalid", "true");
    expect(box(key)).toHaveAccessibleDescription(expect.stringContaining(over(count, max)));
  };
  // An emoji counts once, as in the database.
  const fits = (max) => `🚨${"A".repeat(max - 1)}`;
  const long = (max) => `${"A".repeat(max - 7)}LAST WORDS`;

  it("in the closing note", async () => {
    const api = fakeApi();
    wrap(<WorkplaceIssueDetail api={api} issueId="i1" zone="America/New_York" today="2026-12-20" />, lang);
    fireEvent.click(await screen.findByRole("button", { name: name("workplaceIssues.detail.close") }));
    put("workplaceIssues.detail.closingNote", long(2000));
    held("workplaceIssues.detail.closingNote", 3, 2000);
    box("workplaceIssues.detail.closingNote").blur();
    press("workplaceIssues.detail.confirmClose");
    expect(api.setStatus).not.toHaveBeenCalled();
    expect(box("workplaceIssues.detail.closingNote")).toHaveFocus();
    put("workplaceIssues.detail.closingNote", fits(2000));
    expect(box("workplaceIssues.detail.closingNote")).not.toHaveAttribute("aria-invalid");
    press("workplaceIssues.detail.confirmClose");
    await waitFor(() => expect(api.setStatus).toHaveBeenCalledWith(expect.objectContaining({ status: "closed", note: fits(2000) })));
  });

  it("in the title of a task", async () => {
    const api = fakeApi();
    wrap(<WorkplaceIssueDetail api={api} issueId="i1" zone="America/New_York" today="2026-12-20" />, lang);
    fireEvent.click(await screen.findByRole("button", { name: name("workplaceIssues.convert.toTask") }));
    put("workplaceIssues.convert.taskName", long(160));
    held("workplaceIssues.convert.taskName", 3, 160);
    press("workplaceIssues.convert.makeTask");
    expect(api.convertToTask).not.toHaveBeenCalled();
    expect(box("workplaceIssues.convert.taskName")).toHaveFocus();
    put("workplaceIssues.convert.taskName", fits(160));
    press("workplaceIssues.convert.makeTask");
    await waitFor(() => expect(api.convertToTask).toHaveBeenCalledWith(expect.objectContaining({ title: fits(160) })));
  });

  it("in an update", async () => {
    const api = fakeApi();
    wrap(<WorkplaceIssueDetail api={api} issueId="i1" zone="America/New_York" today="2026-12-20" />, lang);
    await screen.findByRole("button", { name: name("workplaceIssues.detail.addUpdate") });
    put("workplaceIssues.detail.updateTitle", long(2000));
    expect(box("workplaceIssues.detail.updateTitle")).not.toHaveAttribute("maxlength");
    expect(box("workplaceIssues.detail.updateTitle").value.endsWith("LAST WORDS")).toBe(true);
    press("workplaceIssues.detail.addUpdate");
    expect(api.addUpdate).not.toHaveBeenCalled();
    expect(box("workplaceIssues.detail.updateTitle")).toHaveFocus();
    expect(box("workplaceIssues.detail.updateTitle")).toHaveAccessibleDescription(expect.stringContaining(tr("workplaceIssues.detail.updateTooLong", { over: 3, max: 2000 }, lang)));
  });

  it("in the title, the description and the place of the form", async () => {
    const api = fakeApi();
    wrap(<WorkplaceIssueForm api={api} chapterId="ch-1" worksites={[{ id: "u1", name: "North plant" }]} today="2026-12-19" />, lang);
    fireEvent.change(screen.getByRole("combobox", { name: name("workplaceIssues.form.worksite") }), { target: { value: "__other__" } });
    for (const [key, max] of [["title", 160], ["description", 10000], ["worksiteOther", 120]]) {
      put(`workplaceIssues.form.${key}`, long(max));
      held(`workplaceIssues.form.${key}`, 3, max);
    }
    press("workplaceIssues.form.save");
    expect(api.save).not.toHaveBeenCalled();
    expect(await screen.findByText(name("workplaceIssues.form.fixFields"))).toBeInTheDocument();
    expect(box("workplaceIssues.form.title")).toHaveFocus();
    put("workplaceIssues.form.title", fits(160));
    put("workplaceIssues.form.description", fits(10000));
    // A place that is not chosen is not sent, so it holds nothing back.
    fireEvent.change(screen.getByRole("combobox", { name: name("workplaceIssues.form.worksite") }), { target: { value: "u1" } });
    press("workplaceIssues.form.save");
    await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ fields: expect.objectContaining({ title: fits(160), description: fits(10000), worksiteOther: null }) })));
  });

  it("is said again when Enter is pressed in the box that is too long", async () => {
    const api = fakeApi();
    wrap(<WorkplaceIssueDetail api={api} issueId="i1" zone="America/New_York" today="2026-12-20" />, lang);
    fireEvent.click(await screen.findByRole("button", { name: name("workplaceIssues.convert.toTask") }));
    put("workplaceIssues.convert.taskName", "T".repeat(163));
    put("workplaceIssues.convert.taskName", "T".repeat(162));
    box("workplaceIssues.convert.taskName").focus();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.submit(box("workplaceIssues.convert.taskName").closest("form"));
    expect(screen.getByRole("alert")).toHaveTextContent(over(2, 160));
    expect(box("workplaceIssues.convert.taskName")).toHaveFocus();
    expect(api.convertToTask).not.toHaveBeenCalled();
  });

  it("does not count the spaces at the end, which are not sent", async () => {
    wrap(<WorkplaceIssueDetail api={fakeApi()} issueId="i1" zone="America/New_York" today="2026-12-20" />, lang);
    await screen.findByRole("button", { name: name("workplaceIssues.detail.addUpdate") });
    put("workplaceIssues.detail.updateTitle", `${"A".repeat(1999)}   `);
    expect(box("workplaceIssues.detail.updateTitle")).toHaveAccessibleDescription(tr("workplaceIssues.detail.updateHint", { max: 2000, count: 1999 }, lang));
  });

  it("is said once, not again at every letter", async () => {
    wrap(<WorkplaceIssueDetail api={fakeApi()} issueId="i1" zone="America/New_York" today="2026-12-20" />, lang);
    fireEvent.click(await screen.findByRole("button", { name: name("workplaceIssues.detail.close") }));
    put("workplaceIssues.detail.closingNote", "A".repeat(2003));
    expect(screen.getByRole("alert")).toHaveTextContent(over(3, 2000));
    put("workplaceIssues.detail.closingNote", "A".repeat(2002));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(over(2, 2000))).toBeInTheDocument();
    put("workplaceIssues.detail.closingNote", "A".repeat(2001));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(over(1, 2000))).toBeInTheDocument();
    // Back at the first number: still not said again.
    put("workplaceIssues.detail.closingNote", "A".repeat(2003));
    expect(screen.getByText(over(3, 2000))).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    // Once it fitted, a text that is too long again is said again.
    put("workplaceIssues.detail.closingNote", "A".repeat(2000));
    put("workplaceIssues.detail.closingNote", "A".repeat(2003));
    expect(screen.getByRole("alert")).toHaveTextContent(over(3, 2000));
  });
});

describe("Track as a workplace issue (9A)", () => {
  it("shows only on a Workplace issue or Safety report and links the issue it made", async () => {
    const onTrack = vi.fn(async () => issue({ id: "i5", title: "Unsafe ladder" }));
    const onOpenIssue = vi.fn();
    const { unmount } = wrap(<TrackAsWorkplaceIssue report={{ id: "r1", category: "question", title: "Q" }} onTrack={onTrack} />);
    expect(screen.queryByRole("button", { name: tr("workplaceIssues.track.button") })).toBeNull();
    unmount();
    wrap(<TrackAsWorkplaceIssue report={{ id: "r1", category: "safety", title: "Unsafe ladder" }} onTrack={onTrack} onOpenIssue={onOpenIssue} />);
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.track.button") }));
    expect(await screen.findByText(tr("workplaceIssues.track.tracked", { title: "Unsafe ladder" }))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.track.open") }));
    expect(onOpenIssue).toHaveBeenCalledWith("i5");
    expect(onTrack).toHaveBeenCalledWith("r1", expect.any(String));
  });

  it("says the report cannot be tracked from here when it is outside the reader's members", async () => {
    wrap(<TrackAsWorkplaceIssue report={{ id: "r1", category: "safety", title: "T" }} onTrack={vi.fn(async () => { throw refusal("not_found", "P0002"); })} />);
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.track.button") }));
    expect(await screen.findByText(tr("workplaceIssues.track.unavailable"))).toBeTruthy();
  });

  it("retries a lost answer with the same key", async () => {
    const onTrack = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue(issue({ id: "i5" }));
    wrap(<TrackAsWorkplaceIssue report={{ id: "r1", category: "workplace_issue", title: "T" }} onTrack={onTrack} />);
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.track.button") }));
    expect(await screen.findByText(tr("workplaceIssues.track.unconfirmed"))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: tr("workplaceIssues.track.button") }));
    await waitFor(() => expect(onTrack).toHaveBeenCalledTimes(2));
    expect(onTrack.mock.calls[1][1]).toBe(onTrack.mock.calls[0][1]);
  });
});

describe("the tracker's words", () => {
  it("keeps every refusal available in both languages before the page loads", () => {
    const hints = ["switch_off", "other_chapter", "not_found", "mfa", "auth", "title", "description", "worksite",
      "raised_on", "members_limit", "member_outside_chapter", "closing_note", "note", "already_converted",
      "converted_case_removed", "converted_task_removed", "converted_task_archived", "description_with_report", "closed", "category"];
    const errors = [
      ...hints.map((hint) => refusal(hint, "22023")), refusal(null), refusal(null, "PT409"), refusal(null, "22023"),
      ...["step-up required", "switch to the issue's chapter first", "intake report unavailable"].map((message) => refusal(null, "42501", message)),
    ];
    const keys = errors.map(workplaceIssueWriteRefusalKey).sort();
    for (const lang of ["en", "es"]) {
      const words = workplaceIssueRefusalsCatalogue[lang];
      expect(keys).toEqual(Object.keys(words).sort());
      for (const key of keys) expect(tr(key, { max: 20 }, lang)).toBe(words[key].replaceAll("{max}", "20"));
    }
  });

  it("has every English line in Spanish", () => {
    expect(Object.keys(workplaceIssuesCatalogue.es).sort()).toEqual(Object.keys(workplaceIssuesCatalogue.en).sort());
  });

  it("titles role names, never says Steward desk and never a bare Coordinator", () => {
    const english = Object.values({ ...workplaceIssuesCatalogue.en, ...workplaceIssueRefusalsCatalogue.en }).join("\n");
    const spanish = Object.values({ ...workplaceIssuesCatalogue.es, ...workplaceIssueRefusalsCatalogue.es }).join("\n");
    expect(english).not.toMatch(/\bsteward(s)?\b/u);
    expect(english).not.toMatch(/Steward desk/u);
    expect(english).not.toMatch(/\bCoordinator\b/u);
    expect(spanish).not.toMatch(/\bdelegad/u);
  });

  it("reads in Spanish", async () => {
    wrap(<WorkplaceIssuesPage api={fakeApi()} chapterId="ch-1" initialView={{ status: "", worksite: "", issueId: "" }} />, "es");
    expect(await screen.findByRole("button", { name: "Abierto (2)" })).toBeTruthy();
    expect(within(screen.getByRole("list")).getByText(/Planteado el/)).toBeTruthy();
  });
});
