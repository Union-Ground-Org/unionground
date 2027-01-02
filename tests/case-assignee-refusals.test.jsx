// @vitest-environment jsdom
// #15957: an assignment form offers only who the save accepts, says why the
// others cannot be chosen, and what to do when nobody can.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseBulkActions } from "../src/components/CaseBulkActions.jsx";
import { assigneeRefusal, assigneeRefusalText, nobodyAssignableText, nobodyForCasesText, refusedAssignmentText, refusedInCasesText } from "../src/lib/caseAssigneeRefusals.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { assignmentNoticeText, assignmentUnknownText } from "../src/lib/assignmentNoticeText.js";
import { catalogue } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { assignMemberCase } from "../src/lib/memberApi.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { caseListOpenerName } from "./helpers/case-list-opener.js";

afterEach(() => { vi.restoreAllMocks(); clearDeviceParityState(); });

const REASONS = ["not_covering", "no_second_step", "role_ended", "member_inactive"];
const person = (userId, fullName, role, refusal) => ({ userId, fullName, roles: [role], ...(refusal === undefined ? {} : { refusals: refusal ? { [role]: refusal } : {} }) });
const sam = (refusal) => person("s1", "Sam Okafor", "steward", refusal);
const devin = (refusal) => person("s2", "Devin Park", "steward", refusal);
const cam = person("c1", "Cam Reyes", "coordinator", null);
const translator = (lang) => (key, vars = {}) => catalogue[lang][key].replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ""));

describe("the shared words", () => {
  it.each(["en", "es"])("%s: every reason has its own words, beside a name, after a save and as the next step", (lang) => {
    const short = REASONS.map((reason) => assigneeRefusalText(lang, reason));
    const saved = REASONS.map((details) => refusedAssignmentText(lang, { code: "23514", details }, "Sam Okafor"));
    const next = REASONS.map((reason) => nobodyAssignableText(lang, [sam(reason)], "steward"));
    for (const texts of [short, saved, next]) {
      expect(new Set(texts).size).toBe(REASONS.length);
      for (const text of texts) expect(text).not.toMatch(/\{|undefined|_/);
    }
    for (const role of ["steward", "coordinator"]) expect(nobodyForCasesText(lang, role, 4)).toContain("4");
    expect(assigneeRefusalText(lang, "a_reason_of_a_later_database")).toBe(assigneeRefusalText(lang, "other"));
  });

  it("names a reason only from the refusal itself", () => {
    expect(refusedAssignmentText("en", { code: "23514", details: null }, "Sam")).toBe("");
    expect(refusedAssignmentText("en", { code: "42501", details: "not_covering" }, "Sam")).toBe("");
    expect(refusedAssignmentText("en", { code: "23514", details: "Failing row contains (private)" }, "Sam")).toBe("");
    expect(refusedAssignmentText("en", { code: "23514", details: "not_covering" })).toMatch(/^This person doesn't cover/);
  });

  it("closes nobody when the database gives no reasons", () => {
    expect(assigneeRefusal({ roles: ["steward"] }, "steward")).toBe("");
    expect(nobodyAssignableText("en", [sam()], "steward")).toBe("");
    expect(nobodyAssignableText("en", [cam], "steward")).toBe("No committee member can take this issue right now. Ask an Admin or Advisor to name a committee member for this campaign, then open this issue again.");
  });

  it("does not speak for people past the end of a full list", () => {
    const full = Array.from({ length: 200 }, (_, index) => person(`p${index}`, `Person ${index}`, "steward", "not_covering"));
    expect(nobodyAssignableText("en", full, "steward")).toMatch(/^Nobody among the first 200 names/);
  });

  it("counts the refused cases, and keeps a reason that is about the person", () => {
    expect(refusedInCasesText("en", ["not_covering", "", "not_covering"], 3)).toBe("can't take 2 of the 3 selected issues");
    expect(refusedInCasesText("en", ["no_second_step", "no_second_step"], 2)).toBe("needs two-step verification first");
    expect(refusedInCasesText("en", ["not_covering"], 1)).toBe("doesn't cover this worker");
  });
});

function Desk({ lang, api, away = false }) {
  const keeper = useKeeper("one");
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{away ? <p>Another page</p> : <CoordinatorView data={structuredClone(fallbackData)} api={api} />}</KeptDraftsProvider></LanguageProvider>;
}

describe.each(["en", "es"])("one case, %s", (lang) => {
  const t = translator(lang);
  async function open(candidates, { assignCase = vi.fn().mockResolvedValue(undefined), held = null, readCaseAssignment } = {}) {
    const seed = structuredClone(fallbackData.coordinatorDesk);
    seed.cases[0].stewardUserId = held?.userId ?? "";
    seed.cases[0].stewardName = held?.fullName ?? "";
    const api = {
      loadDesk: vi.fn().mockResolvedValue(seed), loadCases: vi.fn(),
      loadChapterAppointments: vi.fn().mockResolvedValue({ rows: [], nextCursor: null, total: 0 }),
      loadAssignmentCandidates: vi.fn(), assignCase, ...(readCaseAssignment ? { readCaseAssignment } : {}),
    };
    for (const rows of candidates) api.loadAssignmentCandidates.mockResolvedValueOnce(rows);
    const { rerender } = render(<Desk lang={lang} api={api} />);
    const fields = async () => {
      fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(fallbackData.coordinatorDesk.cases[0]) }));
      const steward = await screen.findByLabelText(t("coordinator.assignmentSteward"));
      return { steward, coordinator: screen.getByLabelText(t("coordinator.assignmentCoordinator")) };
    };
    // Another page by the menu, and back: the choices wait in the keeper.
    const leaveAndReturn = async () => {
      rerender(<Desk lang={lang} api={api} away />);
      await screen.findByText("Another page");
      rerender(<Desk lang={lang} api={api} />);
      return fields();
    };
    return { api, leaveAndReturn, ...await fields() };
  }
  const save = () => {
    fireEvent.click(screen.getByLabelText(t("coordinator.assignmentConfirm")));
    fireEvent.click(screen.getByRole("button", { name: t("coordinator.assignmentSave") }));
  };

  it("keeps a refused Steward on the list, closed, with the reason", async () => {
    const { steward } = await open([[sam(null), devin("no_second_step"), cam]]);
    expect(within(steward).getByRole("option", { name: /^Sam Okafor/ })).not.toBeDisabled();
    const closed = within(steward).getByRole("option", { name: `Devin Park: ${assigneeRefusalText(lang, "no_second_step")}` });
    expect(closed).toBeDisabled();
    expect(within(steward).getByRole("group")).toContainElement(closed);
    expect(steward).not.toHaveAccessibleDescription(expect.stringContaining(nobodyAssignableText(lang, [devin("no_second_step")], "steward")));
  });

  it("says that nobody can be chosen and what to do next", async () => {
    const people = [sam("not_covering"), devin("not_covering"), cam];
    const { steward, coordinator } = await open([people]);
    const text = nobodyAssignableText(lang, people, "steward");
    expect(screen.getByText(text)).toBeVisible();
    expect(steward).toHaveAccessibleDescription(expect.stringContaining(text));
    expect(coordinator).not.toHaveAccessibleDescription();
  });

  it("offers everybody, as before, when the database gives no reasons", async () => {
    const { steward } = await open([[sam(), devin(), cam]]);
    for (const option of within(steward).getAllByRole("option")) expect(option).not.toBeDisabled();
    expect(within(steward).queryByRole("group")).toBeNull();
  });

  it("shows the committee member who has the case with the reason, and never takes them away", async () => {
    const { steward } = await open([[sam("not_covering"), devin(null), cam]], { held: sam() });
    expect(steward).toHaveValue("s1");
    expect(within(steward).getByRole("option", { name: "Sam Okafor" })).not.toBeDisabled();
    const reason = `Sam Okafor: ${assigneeRefusalText(lang, "not_covering")}`;
    expect(screen.getByText(reason)).toBeVisible();
    expect(steward).toHaveAccessibleDescription(expect.stringContaining(reason));
    expect(within(steward).queryByRole("group")).toBeNull();
  });

  it("names the true reason of a refused save, keeps the choice and reads the list again", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "23514", message: "steward is outside case scope or lacks role", details: "no_second_step" }, status: 400 });
    const { api, steward, coordinator } = await open([[sam(null), devin(null), cam], [sam("no_second_step"), devin(null), cam]],
      { assignCase: (id, assignment) => assignMemberCase({ rpc }, id, assignment) });
    fireEvent.change(steward, { target: { value: "s1" } });
    fireEvent.change(coordinator, { target: { value: "c1" } });
    save();
    await waitFor(() => expect(screen.getAllByRole("alert").map((node) => node.textContent).join("\n")).toContain(refusedAssignmentText(lang, { code: "23514", details: "no_second_step" }, "Sam Okafor")));
    await waitFor(() => expect(within(steward).getByRole("option", { name: /^Sam Okafor/ })).toBeDisabled());
    expect(steward).toHaveValue("s1");
    expect(coordinator).toHaveValue("c1");
    expect(steward).toBeInTheDocument();
    expect(api.loadAssignmentCandidates).toHaveBeenCalledTimes(2);
    expect(api.loadDesk).toHaveBeenCalledTimes(1);
  });

  it("keeps the choice after a lost connection, and a second save goes through", async () => {
    const assignCase = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(undefined);
    const { steward } = await open([[sam(null), cam]], { assignCase });
    fireEvent.change(steward, { target: { value: "s1" } });
    save();
    await screen.findByRole("alert");
    expect(steward).toHaveValue("s1");
    fireEvent.click(screen.getByRole("button", { name: t("coordinator.assignmentSave") }));
    expect(await screen.findByText(t("coordinator.assignmentSaved"))).toBeVisible();
    expect(assignCase).toHaveBeenCalledTimes(2);
    expect(assignCase.mock.calls[1]).toEqual(assignCase.mock.calls[0]);
  });

  // #16618: the first answer said who was told, or whom to tell oneself, and never came.
  it.each([
    ["had arrived before it was sent again", true, {}, null],
    ["arrives while it is sent again", false, {}, null],
    ["had never arrived, and the second answer says who was told", false, { steward: "told" }, { steward: "told" }],
    ["had never arrived, and the reader is the one assigned", false, { steward: "self" }, { steward: "self" }],
  ])("says that it is saved, and who was told only when that is known: the first save %s", async (_what, arrived, second, known) => {
    let stewardUserId = "";
    const assignCase = vi.fn().mockImplementationOnce(async () => { if (arrived) stewardUserId = "s1"; throw new TypeError("Failed to fetch"); }).mockResolvedValueOnce(second);
    const readCaseAssignment = vi.fn(async () => ({ stewardUserId, stewardName: stewardUserId && "Sam Okafor", coordinatorUserId: "", coordinatorName: "" }));
    const { steward } = await open([[sam(null), cam]], { assignCase, readCaseAssignment });
    fireEvent.change(steward, { target: { value: "s1" } });
    save();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: t("coordinator.assignmentSave") }));
    const line = await screen.findByText(t("coordinator.assignmentSaved"));
    expect(line.parentElement.textContent).toBe(t("coordinator.assignmentSaved") + (known ? assignmentNoticeText(lang, known) : assignmentUnknownText(lang)));
    expect(line.parentElement).toHaveAttribute("role", "status");
  });

  it("says it also beside who the second save told, when the first one lands while that is sent", async () => {
    let stewardUserId = "";
    const told = { coordinator: "told", member: "told" };
    const assignCase = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementationOnce(async () => { stewardUserId = "s1"; throw Object.assign(new Error("steward assignment changed"), { code: "PT409", details: "case_steward_changed" }); })
      .mockResolvedValueOnce(told);
    const readCaseAssignment = vi.fn(async () => ({ stewardUserId, stewardName: stewardUserId && "Sam Okafor", coordinatorUserId: "", coordinatorName: "" }));
    const { steward, coordinator } = await open([[sam(null), cam]], { assignCase, readCaseAssignment });
    fireEvent.change(steward, { target: { value: "s1" } });
    save();
    await screen.findByRole("alert");
    fireEvent.change(coordinator, { target: { value: "c1" } });
    fireEvent.click(screen.getByRole("button", { name: t("coordinator.assignmentSave") }));
    const line = await screen.findByText(t("coordinator.assignmentSaved"));
    expect(line.parentElement).toHaveTextContent(`${assignmentNoticeText(lang, told)} ${assignmentUnknownText(lang)}`);
    expect(assignCase).toHaveBeenCalledTimes(3);
  });

  it("still says it when the desk was left while the first save was running", async () => {
    let fail = () => {};
    const assignCase = vi.fn().mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; })).mockResolvedValue({});
    const readCaseAssignment = vi.fn(async () => ({ stewardUserId: "", stewardName: "", coordinatorUserId: "", coordinatorName: "" }));
    const { api, steward, leaveAndReturn } = await open([[sam(null), cam]], { assignCase, readCaseAssignment });
    api.loadAssignmentCandidates.mockResolvedValue([sam(null), cam]);
    fireEvent.change(steward, { target: { value: "s1" } });
    save();
    await waitFor(() => expect(assignCase).toHaveBeenCalledTimes(1));
    const back = await leaveAndReturn();
    fail(new TypeError("Failed to fetch"));
    await waitFor(() => expect(screen.getByRole("button", { name: t("coordinator.assignmentSave") })).not.toHaveAttribute("aria-disabled"));
    expect(back.steward).toHaveValue("s1");
    save();
    const line = await screen.findByText(t("coordinator.assignmentSaved"));
    expect(line.parentElement).toHaveTextContent(assignmentUnknownText(lang));
  });

  it.each([
    ["says it also when the desk already shows the first save", true],
    ["does not say it when the first save never arrived", false],
  ])("after leaving and a fresh desk, %s", async (_what, arrived) => {
    let stewardUserId = "";
    const told = arrived ? { coordinator: "told" } : { steward: "told", coordinator: "told" };
    const assignCase = vi.fn().mockImplementationOnce(async () => { if (arrived) stewardUserId = "s1"; throw new TypeError("Failed to fetch"); }).mockResolvedValue(told);
    const readCaseAssignment = vi.fn(async () => ({ stewardUserId, stewardName: stewardUserId && "Sam Okafor", coordinatorUserId: "", coordinatorName: "" }));
    const { api, steward, coordinator, leaveAndReturn } = await open([[sam(null), cam]], { assignCase, readCaseAssignment });
    api.loadAssignmentCandidates.mockResolvedValue([sam(null), cam]);
    fireEvent.change(steward, { target: { value: "s1" } });
    save();
    await screen.findByRole("alert");
    // A second choice keeps the form's words waiting while the desk is read again.
    fireEvent.change(coordinator, { target: { value: "c1" } });
    const fresh = structuredClone(fallbackData.coordinatorDesk);
    Object.assign(fresh.cases[0], { stewardUserId, stewardName: stewardUserId && "Sam Okafor" });
    api.loadDesk.mockResolvedValue(fresh);
    const back = await leaveAndReturn();
    await waitFor(() => expect([back.steward.value, back.coordinator.value]).toEqual(["s1", "c1"]));
    save();
    const line = await screen.findByText(t("coordinator.assignmentSaved"));
    const known = assignmentNoticeText(lang, told);
    expect(line.parentElement.textContent).toBe(t("coordinator.assignmentSaved") + (arrived ? `${known} ${assignmentUnknownText(lang)}` : known));
  });

  // The new desk reads the stored Steward while the first save still waits for its answer.
  it.each([
    ["says it when that answer is then lost", "lost"],
    ["does not say it when that answer then comes", "answered"],
  ])("after a fresh desk that shows the committee member before the first save has answered, %s", async (_what, end) => {
    let settle = {};
    const told = { coordinator: "told" };
    const assignCase = vi.fn().mockImplementationOnce(() => new Promise((resolve, reject) => { settle = { resolve, reject }; })).mockResolvedValue(told);
    const stored = { stewardUserId: "", stewardName: "" };
    const readCaseAssignment = vi.fn(async () => ({ ...stored, coordinatorUserId: "", coordinatorName: "" }));
    const { api, steward, leaveAndReturn } = await open([[sam(null), cam]], { assignCase, readCaseAssignment });
    api.loadAssignmentCandidates.mockResolvedValue([sam(null), cam]);
    fireEvent.change(steward, { target: { value: "s1" } });
    save();
    await waitFor(() => expect(assignCase).toHaveBeenCalledTimes(1));
    Object.assign(stored, { stewardUserId: "s1", stewardName: "Sam Okafor" });
    const fresh = structuredClone(fallbackData.coordinatorDesk);
    Object.assign(fresh.cases[0], stored);
    api.loadDesk.mockResolvedValue(fresh);
    const back = await leaveAndReturn();
    await waitFor(() => expect(back.steward).toHaveValue("s1"));
    if (end === "lost") settle.reject(new TypeError("Failed to fetch")); else settle.resolve({ steward: "told" });
    const button = () => screen.getByRole("button", { name: t("coordinator.assignmentSave") });
    await waitFor(() => expect(button()).not.toHaveAttribute("aria-disabled"));
    fireEvent.change(back.coordinator, { target: { value: "c1" } });
    const box = screen.getByLabelText(t("coordinator.assignmentConfirm"));
    if (!box.checked) fireEvent.click(box);
    fireEvent.click(button());
    await waitFor(() => expect(assignCase).toHaveBeenCalledTimes(2));
    const known = assignmentNoticeText(lang, told);
    await waitFor(() => expect(screen.getByText(t("coordinator.assignmentSaved")).parentElement.textContent)
      .toBe(t("coordinator.assignmentSaved") + (end === "lost" ? `${known} ${assignmentUnknownText(lang)}` : known)));
  });

  it("still says it after leaving the desk between the two saves", async () => {
    let stewardUserId = "";
    const assignCase = vi.fn().mockImplementationOnce(async () => { stewardUserId = "s1"; throw new TypeError("Failed to fetch"); }).mockResolvedValue({});
    const readCaseAssignment = vi.fn(async () => ({ stewardUserId, stewardName: stewardUserId && "Sam Okafor", coordinatorUserId: "", coordinatorName: "" }));
    const { api, steward, leaveAndReturn } = await open([[sam(null), cam]], { assignCase, readCaseAssignment });
    api.loadAssignmentCandidates.mockResolvedValue([sam(null), cam]);
    fireEvent.change(steward, { target: { value: "s1" } });
    save();
    await screen.findByRole("alert");
    const back = await leaveAndReturn();
    await waitFor(() => expect(back.steward).toHaveValue("s1"));
    save();
    const line = await screen.findByText(t("coordinator.assignmentSaved"));
    expect(line.parentElement).toHaveTextContent(assignmentUnknownText(lang));
  });
});

describe.each(["en", "es"])("many cases, %s", (lang) => {
  const t = translator(lang);
  const rows = ["c1", "c2", "c3"].map((id, index) => ({ id, reference: `GR-${index + 1}`, title: "Fictional matter", step: "Intake", status: "active" }));
  async function open(rosters, assignCase = vi.fn().mockResolvedValue(undefined)) {
    const selection = Object.keys(rosters);
    const api = { assignCase, loadAssignmentCandidates: vi.fn(async (id) => rosters[id]) };
    const { container } = render(<LanguageProvider lang={lang}>
      <CaseBulkActions rows={rows} visibleIds={selection} selection={selection} onSelectionChange={vi.fn()} api={api} t={t} />
    </LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: t("caseBulk.assign") }));
    const steward = await screen.findByLabelText(t("coordinator.assignmentSteward"));
    await waitFor(() => expect(steward).not.toBeDisabled());
    return { container, steward, api };
  }

  it("closes a person some selected case would refuse, and says for how many", async () => {
    const { steward } = await open({ c1: [sam(null), devin(null)], c2: [sam(null), devin("not_covering")], c3: [sam(null), devin("not_covering")] });
    expect(within(steward).getByRole("option", { name: "Sam Okafor" })).not.toBeDisabled();
    expect(within(steward).getByRole("option", { name: `Devin Park: ${refusedInCasesText(lang, ["", "not_covering", "not_covering"], 3)}` })).toBeDisabled();
  });

  it("says what to do when nobody can take all of them, or the one selected", async () => {
    const { container } = await open({ c1: [sam("not_covering"), cam], c2: [sam(null), cam] });
    expect(container).toHaveTextContent(nobodyForCasesText(lang, "steward", 2));
    expect(container).not.toHaveTextContent(nobodyForCasesText(lang, "coordinator", 2));
  });

  it("gives one selected case its own reason and next step", async () => {
    const { container, steward } = await open({ c1: [sam("no_second_step"), cam] });
    expect(within(steward).getByRole("option", { name: `Sam Okafor: ${assigneeRefusalText(lang, "no_second_step")}` })).toBeDisabled();
    expect(container).toHaveTextContent(nobodyAssignableText(lang, [sam("no_second_step"), cam], "steward"));
  });

  it("names the reason for each case that refused, and keeps the choice", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: null, error: null, status: 200 })
      .mockResolvedValue({ data: null, error: { code: "23514", message: "steward is outside case scope or lacks role", details: "not_covering" }, status: 400 });
    const { container, steward } = await open({ c1: [sam()], c2: [sam()] }, (id, assignment) => assignMemberCase({ rpc }, id, assignment));
    fireEvent.change(steward, { target: { value: "s1" } });
    fireEvent.click(container.querySelector(".case-bulk__confirm input[type='checkbox']"));
    fireEvent.click(screen.getByRole("button", { name: t("caseBulk.applyToCount", { count: 2 }) }));
    const expected = refusedAssignmentText(lang, { code: "23514", details: "not_covering" }, "Sam Okafor");
    await waitFor(() => expect([...container.querySelectorAll(".case-bulk__failures li")].map((row) => row.textContent)).toEqual([`GR-2 — ${expected}`]));
    expect(steward).toHaveValue("s1");
  });
});
