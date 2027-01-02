// REQ-UNIONGROUND-COORDINATOR-CORRECTS-DEADLINE-AND-LAST-MOVE-20261224 (#15840):
// the coordinator's form asks once before it moves a deadline earlier, and
// Steps offers to take back the last move only when the server says so.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { getLastCaseMove, takeBackCaseMove, takeBackRefusalKey, deadlineRefusalKey } from "../src/features/caseCorrections/api.js";
import { caseMoveOutcomeText } from "../src/lib/caseSystemOutcome.js";
import { coordinatorUpdateCase } from "../src/lib/memberApi.js";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { SharedEditStop } from "../src/lib/sharedFormEdit.js";
import { sharedEditStopText } from "../src/lib/useSharedFormEdit.js";
import { t as text } from "../src/lib/i18n.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const refusal = (code, message) => new MemberApiError("Write", { code, message });

const withLang = (lang, node) => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

describe("the requests", () => {
  const client = (answer) => ({ rpc: vi.fn(async () => answer) });

  it("sends an earlier deadline with the date the person saw, and every other edit as before", async () => {
    const api = client({ data: { id: "c" }, error: null });
    await coordinatorUpdateCase(api, "c", { deadline: "2027-01-12", reason: "Typed 2027", articles: "Art. 9", deadlineFrom: "2027-10-05" });
    expect(api.rpc).toHaveBeenLastCalledWith("coordinator_move_case_deadline_earlier", {
      p_case_id: "c", p_expected_deadline: "2027-10-05", p_deadline: "2027-01-12", p_reason: "Typed 2027", p_articles: "Art. 9" });
    await coordinatorUpdateCase(api, "c", { deadline: "2027-11-12", reason: "More time" });
    expect(api.rpc).toHaveBeenLastCalledWith("coordinator_update_case", { p_case_id: "c", p_step: null, p_deadline: "2027-11-12", p_reason: "More time" });
  });

  it("offers nothing while the database is behind, and names each refusal", async () => {
    expect(await getLastCaseMove(client({ data: null, error: { code: "PGRST202", message: "missing" } }), "c")).toBeNull();
    await expect(getLastCaseMove(client({ data: null, error: { code: "57014", message: "slow" } }), "c")).rejects.toMatchObject({ code: "57014" });
    const api = client({ data: { id: "t2" }, error: null });
    await takeBackCaseMove(api, "c", "t1", "Wrong issue");
    expect(api.rpc).toHaveBeenCalledWith("casework_take_back_step", { p_case_id: "c", p_transition_id: "t1", p_reason: "Wrong issue" });
    expect(takeBackRefusalKey(refusal("PT409", "case step changed"))).toBe("caseCorrection.refusedChanged");
    expect(takeBackRefusalKey(refusal("22023", "work has been done on this step"))).toBe("caseCorrection.refusedWorked");
    expect(takeBackRefusalKey(refusal("22023", "case is closed"))).toBe("caseCorrection.refusedClosed");
    expect(takeBackRefusalKey(refusal("22023", "earlier step is no longer in the procedure"))).toBe("caseCorrection.refusedStepGone");
    expect(takeBackRefusalKey(refusal("42501", "only a coordinator or the steward who made the move can take it back"))).toBe("caseCorrection.refusedRole");
    expect(takeBackRefusalKey(refusal("22023", "something new"))).toBe("caseCorrection.refusedOther");
    // No clear answer: it may have been taken back, so nothing says it was not.
    for (const lost of [refusal("XX000", "boom"), refusal(undefined, "Failed to fetch"), refusal("57014", "canceling statement due to statement timeout")]) {
      expect(takeBackRefusalKey(lost)).toBe("caseCorrection.unconfirmed");
    }
    expect(deadlineRefusalKey(refusal("PT409", "case deadline changed"))).toBe("caseCorrection.deadlineChanged");
    expect(deadlineRefusalKey(refusal("PT409", "something else"))).toBeNull();
  });

  it("reads a move taken back in the reader's language, on both platforms' shared wording", () => {
    expect(caseMoveOutcomeText("Taken back: Wrong issue", "en")).toBe("Taken back: Wrong issue");
    expect(caseMoveOutcomeText("Taken back: $& issue", "es")).toBe("Deshecho: $& issue");
    expect(caseMoveOutcomeText("Denied: Taken back", "es")).toBe("Denied: Taken back");
  });
});

const CASE = "case-1";
const MOVE = { state: "ready", transitionId: "move-1", fromStep: "Filing", toStep: "Step 1", movedAt: "2026-12-24T15:00:00Z",
  deadline: { label: "Answer due", dueAt: "2027-01-05T22:00:00Z" }, checklist: "Step 1 papers" };
const workspace = (step, transitions = []) => ({
  scope: { id: CASE, step, title: "Overtime", chapter_id: "wor", organization_id: "org", case_type: "Grievance", status: "active", time_zone: "America/New_York" },
  strength: [], deadlines: [], checklists: [], transitions, alerts: [], management: [], retaliation: [], links: [], reminders: [], accessGrants: [],
});

// The second after a stop is over: what it brought on screen can have been read.
let clock;
const readTheStop = () => { clock?.mockRestore(); const now = performance.now.bind(performance); clock = vi.spyOn(performance, "now").mockImplementation(() => now() + 5000); };
// Until then that second does not run out, however slow the machine is.
const holdTheStop = () => { clock = vi.spyOn(performance, "now").mockReturnValue(performance.now()); };
afterEach(() => { clock?.mockRestore(); clock = undefined; });

async function openCoordinatorForm(lang, updateCase, second = {}, more = {}) {
  const seed = structuredClone(fallbackData.coordinatorDesk);
  seed.cases = [{ ...seed.cases[0], articles: "Article A", status: "active", deadline: "2027-10-05" }];
  let reads = 0;
  const desk = () => { reads += 1; const copy = structuredClone(seed); if (reads > 1) Object.assign(copy.cases[0], second); return copy; };
  const api = { loadDesk: vi.fn(async () => desk()), loadCases: vi.fn(async () => ({ cases: structuredClone(seed.cases), nextCursor: null })), updateCase, ...more };
  const { container } = withLang(lang, <CoordinatorView data={{ member: { initials: "TC" } }} api={api} />);
  fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(seed.cases[0]) }));
  const form = container.querySelector("form.gq-write__form");
  const save = (deadline) => {
    fireEvent.change(form.elements.namedItem("deadline"), { target: { value: deadline } });
    fireEvent.change(form.elements.namedItem("reason"), { target: { value: "Typed 2027" } });
    fireEvent.submit(form);
  };
  return { api, form, save, id: seed.cases[0].id };
}

describe.each(["en", "es"])("an earlier deadline in the coordinator's form (%s)", (lang) => {
  const say = (key, vars) => text(lang, key, vars);
  const day = (value) => new Intl.DateTimeFormat(lang === "es" ? "es-US" : "en-US", { dateStyle: "medium" }).format(new Date(`${value}T12:00:00`));
  afterEach(() => clearDeviceParityState());
  const open = (...given) => openCoordinatorForm(lang, ...given);

  it("asks once with both dates, then sends the date the person saw", async () => {
    const updateCase = vi.fn().mockResolvedValue({ deadline: "2027-01-12" });
    const { form, save, id } = await open(updateCase);
    expect(form.elements.namedItem("deadline")).not.toHaveAttribute("min");
    save("2027-01-12");
    const question = await screen.findByRole("dialog", { name: say("caseCorrection.earlierTitle") });
    // Over the whole page: a card of the list would hold it to its own box.
    expect(question.closest(".gq-detail, .case-list")).toBeNull();
    const dialog = within(question);
    expect(updateCase).not.toHaveBeenCalled();
    expect(dialog.getByText(say("caseCorrection.earlierEffect", { from: day("2027-10-05"), to: day("2027-01-12") }))).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: say("caseCorrection.earlierConfirm", { to: day("2027-01-12") }) }));
    await waitFor(() => expect(updateCase).toHaveBeenCalledExactlyOnceWith(id, { deadline: "2027-01-12", reason: "Typed 2027", deadlineFrom: "2027-10-05" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: say("caseCorrection.earlierTitle") })).toBeNull());
  });

  it("changes nothing when the question is answered no, and asks nothing for a later date", async () => {
    const updateCase = vi.fn().mockResolvedValue({});
    const { form, save, id } = await open(updateCase);
    save("2027-01-12");
    const dialog = within(await screen.findByRole("dialog", { name: say("caseCorrection.earlierTitle") }));
    fireEvent.click(dialog.getByRole("button", { name: say("confirmAction.cancel") }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: say("caseCorrection.earlierTitle") })).toBeNull());
    expect(updateCase).not.toHaveBeenCalled();
    expect(form.elements.namedItem("deadline")).toHaveValue("2027-01-12");
    expect(form.elements.namedItem("reason")).toHaveValue("Typed 2027");
    save("2027-11-12");
    await waitFor(() => expect(updateCase).toHaveBeenCalledExactlyOnceWith(id, { deadline: "2027-11-12", reason: "Typed 2027", deadlineSeen: "2027-10-05" }));
  });

  it("says a deadline cannot be removed, without a request", async () => {
    const updateCase = vi.fn();
    const { save } = await open(updateCase);
    save("");
    expect(await screen.findByText(say("caseCorrection.deadlineNotCleared"))).toHaveAttribute("role", "alert");
    expect(updateCase).not.toHaveBeenCalled();
  });

  it("keeps what was typed when the date has changed, blames nobody, and asks again from the new one", async () => {
    const updateCase = vi.fn().mockRejectedValueOnce(refusal("PT409", "case deadline changed")).mockResolvedValue({});
    const { form, save, id } = await open(updateCase, { deadline: "2027-12-01" });
    save("2027-01-12");
    const confirm = say("caseCorrection.earlierConfirm", { to: day("2027-01-12") });
    fireEvent.click(await screen.findByRole("button", { name: confirm }));
    expect(await screen.findByText(say("caseCorrection.deadlineChanged"))).toHaveAttribute("role", "alert");
    expect(form.elements.namedItem("deadline")).toHaveValue("2027-01-12");
    expect(form.elements.namedItem("reason")).toHaveValue("Typed 2027");
    await waitFor(() => expect(form.querySelector('button[type="submit"]')).not.toHaveAttribute("aria-busy", "true"));
    readTheStop();
    fireEvent.submit(form);
    const again = within(await screen.findByRole("dialog", { name: say("caseCorrection.earlierTitle") }));
    expect(again.getByText(say("caseCorrection.earlierEffect", { from: day("2027-12-01"), to: day("2027-01-12") }))).toBeInTheDocument();
    fireEvent.click(again.getByRole("button", { name: confirm }));
    await waitFor(() => expect(updateCase).toHaveBeenLastCalledWith(id, { deadline: "2027-01-12", reason: "Typed 2027", deadlineFrom: "2027-12-01" }));
  });

  it("sends nothing when the look before the save finds another date, and asks again from that one", async () => {
    const updateCase = vi.fn().mockResolvedValue({ deadline: "2027-01-12" });
    const readCaseChange = vi.fn(async () => ({ status: "active", deadline: "2027-12-01", articles: "Article A" }));
    const { form, save, id } = await open(updateCase, {}, { readCaseChange });
    const confirm = say("caseCorrection.earlierConfirm", { to: day("2027-01-12") });
    save("2027-01-12");
    fireEvent.click(await screen.findByRole("button", { name: confirm }));
    expect(await screen.findByText(sharedEditStopText(lang, new SharedEditStop("changed")))).toBeInTheDocument();
    expect(updateCase).not.toHaveBeenCalled();
    expect(form.elements.namedItem("deadline")).toHaveValue("2027-01-12");
    await waitFor(() => expect(form.querySelector('button[type="submit"]')).not.toHaveAttribute("aria-busy", "true"));
    readTheStop();
    fireEvent.submit(form);
    const again = within(await screen.findByRole("dialog", { name: say("caseCorrection.earlierTitle") }));
    expect(again.getByText(say("caseCorrection.earlierEffect", { from: day("2027-12-01"), to: day("2027-01-12") }))).toBeInTheDocument();
    fireEvent.click(again.getByRole("button", { name: confirm }));
    await waitFor(() => expect(updateCase).toHaveBeenCalledExactlyOnceWith(id, { deadline: "2027-01-12", reason: "Typed 2027", deadlineFrom: "2027-12-01" }));
  });

  it("blames nobody when the other date is the person's own save whose answer was lost", async () => {
    // A later day was saved without an answer; the day typed next lies before it.
    const updateCase = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue({});
    let stored = "2027-10-05";
    const readCaseChange = vi.fn(async () => ({ status: "active", deadline: stored, articles: "Article A" }));
    const { form, save } = await open(updateCase, {}, { readCaseChange });
    const ready = () => waitFor(() => expect(form.querySelector('button[type="submit"]')).not.toHaveAttribute("aria-busy", "true"));
    save("2027-12-01");
    await waitFor(() => expect(updateCase).toHaveBeenCalledOnce());
    await ready();
    stored = "2027-12-01";
    save("2027-11-12");
    expect(await screen.findByText(sharedEditStopText(lang, new SharedEditStop("unclear")))).toBeInTheDocument();
    expect(updateCase).toHaveBeenCalledOnce();
    await ready();
    readTheStop();
    fireEvent.submit(form);
    const again = within(await screen.findByRole("dialog", { name: say("caseCorrection.earlierTitle") }));
    expect(again.getByText(say("caseCorrection.earlierEffect", { from: day("2027-12-01"), to: day("2027-11-12") }))).toBeInTheDocument();
  });
});

// #15869: what somebody else saved comes on screen with the refusal. A press nobody can have
// meant for it, or that began before it was there, never saves over it.
describe.each(["en", "es"])("a press before the newer deadline can be read (%s)", (lang) => {
  const newer = { status: "active", deadline: "2027-11-20", articles: "Article A", updatedAt: "2026-12-24T10:06:00Z" };
  const older = { ...newer, deadline: "2027-10-05", updatedAt: "2026-12-24T10:05:00Z" };
  const saveButton = (form) => form.querySelector('button[type="submit"]');
  const idle = (form) => waitFor(() => expect(saveButton(form)).not.toHaveAttribute("aria-busy", "true"));
  const press = async (form) => { await act(async () => { fireEvent.submit(form); }); await idle(form); };
  beforeEach(holdTheStop);

  it("saves nothing over it with Enter held down, a second click or a press right away, and saves once it was read", async () => {
    let row = older;
    const updateCase = vi.fn().mockImplementationOnce(async () => { row = newer; throw refusal("PT409", "case changed"); }).mockResolvedValue({});
    const { form, save, id } = await openCoordinatorForm(lang, updateCase, {}, { readCaseChange: vi.fn(async () => ({ ...row })) });
    save("2027-12-01");
    expect(await screen.findByText(sharedEditStopText(lang, new SharedEditStop("changed")))).toBeInTheDocument();
    await idle(form);
    expect(fireEvent.keyDown(saveButton(form), { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(form.elements.namedItem("deadline"), { key: "Enter", repeat: true })).toBe(false);
    // In a longer text a held Enter is typing.
    expect(fireEvent.keyDown(form.elements.namedItem("reason"), { key: "Enter", repeat: true })).toBe(true);
    expect(fireEvent.click(saveButton(form), { detail: 2 })).toBe(false);
    await press(form);
    expect(updateCase).toHaveBeenCalledOnce();
    expect(form.elements.namedItem("deadline")).toHaveValue("2027-12-01");
    expect(form.elements.namedItem("reason")).toHaveValue("Typed 2027");
    readTheStop();
    await press(form);
    expect(updateCase).toHaveBeenCalledTimes(2);
    expect(updateCase).toHaveBeenLastCalledWith(id, { deadline: "2027-12-01", reason: "Typed 2027", expectedUpdatedAt: newer.updatedAt, deadlineSeen: "2027-11-20" });
  });

  it("waits the same after the look before the save found it", async () => {
    const updateCase = vi.fn().mockResolvedValue({});
    const { form, save } = await openCoordinatorForm(lang, updateCase, {}, { readCaseChange: vi.fn(async () => ({ ...newer })) });
    save("2027-12-01");
    expect(await screen.findByText(sharedEditStopText(lang, new SharedEditStop("changed")))).toBeInTheDocument();
    await idle(form);
    await press(form);
    expect(updateCase).not.toHaveBeenCalled();
    readTheStop();
    await press(form);
    expect(updateCase).toHaveBeenCalledOnce();
  });

  it("does not ask about an earlier day again before the newer one can be read", async () => {
    const updateCase = vi.fn().mockRejectedValueOnce(refusal("PT409", "case deadline changed")).mockResolvedValue({});
    const { form, save } = await openCoordinatorForm(lang, updateCase, { deadline: "2027-12-01" });
    save("2027-01-12");
    const title = { name: text(lang, "caseCorrection.earlierTitle") };
    fireEvent.click((await screen.findByRole("dialog", title)).querySelector(".dialog-primary"));
    expect(await screen.findByText(text(lang, "caseCorrection.deadlineChanged"))).toBeInTheDocument();
    await idle(form);
    await press(form);
    expect(screen.queryByRole("dialog", title)).toBeNull();
    readTheStop();
    await press(form);
    expect(await screen.findByRole("dialog", title)).toBeInTheDocument();
    expect(updateCase).toHaveBeenCalledOnce();
  });
});
