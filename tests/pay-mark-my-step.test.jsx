// REQ-UG-PAY-SCALE-MARK-MY-STEP-20261224 (#16170): a person marks the
// published grade and step they are in, finds it first next time, and nobody
// else can read it.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryPayCatalog } from "../src/features/pay/index.js";
import { findMarkedRate, normalizePayMark, offerMarkedRate } from "../src/features/pay/mark.js";
import { t } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildPayActor } from "../src/lib/mi1PayWiring.js";
import { clearPayMarksForUser, payMarkStorageKey } from "../src/lib/payMark.js";
import { PayToolsView } from "../src/views/PayToolsView.jsx";

const ORG = "11111111-1111-4111-8111-111111111111";
const KEY = payMarkStorageKey("user-a", ORG);
const rate = (grade, stepNumber, effectiveOn, hourlyRateCents) => ({ kind: "step", organizationId: ORG, grade, stepNumber, effectiveOn, hourlyRateCents });
const SCALE = [
  rate("A", 1, "2025-07-01", 2400), rate("A", 1, "2026-07-01", 2500), rate("A", 1, "2027-07-01", 2600),
  rate("A", 2, "2026-07-01", 2700), rate("B", 1, "2026-07-01", 3000),
];

async function open(tab, { lang = "en", demo = false, rows = SCALE, actor = {} } = {}) {
  const catalog = createMemoryPayCatalog(rows);
  const view = render(<LanguageProvider lang={lang}><PayToolsView authKey="test-auth-key" demo={demo} canSavePayMark={(userId) => userId === "user-a"}
    actor={buildPayActor({ userId: "user-a", organizationId: ORG, membershipStatus: "active", ...actor })}
    api={{ loadCatalog: async () => ({ ok: true, catalog }) }} /></LanguageProvider>);
  await act(async () => {});
  if (tab) fireEvent.click(screen.getByRole("button", { name: t(lang, `pay.${tab}`) }));
  return view;
}
const mine = (lang = "en") => screen.getByRole("region", { name: t(lang, "pay.mine") });
const press = (button) => act(async () => { fireEvent.click(button); });
const mark = (name) => press(screen.getByRole("button", { name }));

const originalLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
beforeEach(() => {
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request: async (_name, _options, work) => work() } });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-24T12:00:00-05:00"));
});
afterEach(() => {
  if (originalLocks) Object.defineProperty(navigator, "locks", originalLocks);
  else delete navigator.locks;
  cleanup();
  clearPayMarksForUser("user-a");
  localStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the mark follows the published scale", () => {
  const rows = SCALE.map(({ grade, stepNumber, effectiveOn }) => ({ grade, stepNumber, effectiveOn }));
  it("stands for the newest rate that has begun, and says when it is upcoming or no longer published", () => {
    const step = { grade: "A", stepNumber: 1 };
    expect(findMarkedRate(rows, step, "2026-12-24")).toMatchObject({ state: "current", row: { effectiveOn: "2026-07-01" } });
    expect(findMarkedRate(rows, step, "2027-07-01")).toMatchObject({ state: "current", row: { effectiveOn: "2027-07-01" } });
    expect(findMarkedRate(rows, step, "2025-01-01")).toMatchObject({ state: "upcoming", row: { effectiveOn: "2025-07-01" } });
    expect(findMarkedRate(rows, { grade: "C", stepNumber: 1 }, "2026-12-24")).toEqual({ state: "unpublished", row: null });
    expect(findMarkedRate(rows, null, "2026-12-24")).toBeNull();
  });
  it("stands in only for fields that are all empty and unchanged", () => {
    const row = { grade: "A", stepNumber: 1, effectiveOn: "2026-07-01" };
    expect(offerMarkedRate({ grade: "", step: "", date: "" }, false, row)).toEqual({ grade: "A", step: "1", date: "2026-07-01", offered: true });
    expect(offerMarkedRate({ grade: "", step: "" }, false, row)).toEqual({ grade: "A", step: "1", date: "", offered: true });
    expect(offerMarkedRate({ grade: "", step: "4", date: "" }, false, row)).toEqual({ grade: "", step: "4", date: "", offered: false });
    expect(offerMarkedRate({ grade: "", step: "", date: "" }, true, row)).toEqual({ grade: "", step: "", date: "", offered: false });
  });
  it("ignores anything stored that is not a grade and a step", () => {
    for (const value of [null, "A", {}, { grade: "A" }, { grade: "", stepNumber: 1 }, { grade: "A", stepNumber: 0 }]) expect(normalizePayMark(value)).toBeNull();
    expect(normalizePayMark({ grade: " A ", stepNumber: 1, rate: 9 })).toEqual({ grade: "A", stepNumber: 1 });
  });
});

describe.each(["en", "es"])("marking a rate on the website (%s)", (lang) => {
  const copy = (key, vars) => t(lang, `pay.${key}`, vars);
  const control = (grade, step, date) => new RegExp(`^${copy("thisIsMineFor", { grade, step, date: "" }).trim()}.*${date}`);
  it("marks it in the list and first in the card, keeps it for the next visit, and removes it", async () => {
    await open("tablesTab", { lang });
    expect(within(mine(lang)).getByText(copy("mineNone"))).toBeVisible();
    // An older date of the step marks the step: today's rate carries the mark.
    await mark(control("A", 1, "2025"));
    const marked = screen.getByText(copy("mine"), { selector: "td strong" });
    expect(marked).toHaveFocus();
    expect(within(marked.closest("tr")).getByText(/2026/)).toBeVisible();
    expect(within(mine(lang)).getByText(/A · .*25[.,]00/)).toBeVisible();
    expect(within(mine(lang)).getByText(new RegExp(copy("mineBrowser")))).toBeVisible();
    expect(screen.queryByRole("button", { name: control("A", 1, "2027") })).toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ grade: "A", stepNumber: 1 });

    cleanup();
    await open("tablesTab", { lang });
    expect(within(mine(lang)).getByText(/A · .*25[.,]00/)).toBeVisible();
    await press(within(mine(lang)).getByRole("button", { name: copy("mineRemove") }));
    expect(within(mine(lang)).getByText(copy("mineNone"))).toBeVisible();
    expect(screen.getByRole("heading", { name: copy("mine") })).toHaveFocus();
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

it("moves focus to My pay when the filters leave out the rate that carries the mark", async () => {
  const more = Array.from({ length: 12 }, (_, index) => rate("Z", index + 1, "2025-07-01", 5000 + index));
  await open("tablesTab", { rows: [...SCALE, ...more] });
  fireEvent.change(screen.getByLabelText("Year"), { target: { value: "2025" } });
  await mark(/^This is my pay: A, step 1/);
  expect(screen.queryByText("My pay", { selector: "td strong" })).toBeNull();
  expect(screen.getByRole("heading", { name: "My pay" })).toHaveFocus();
});

describe("My pay on the website", () => {
  const stored = (value) => localStorage.setItem(KEY, JSON.stringify(value));

  it.each(["absent", "denied"])("keeps a real mark for this visit only with locks %s and separates practice", async (access) => {
    const value = access === "absent" ? undefined : { request: async () => { throw new Error("denied"); } };
    Object.defineProperty(navigator, "locks", { value, configurable: true });
    await open("tablesTab");
    await mark(/^This is my pay: B, step 1/);
    expect(within(mine()).getByText(new RegExp(t("en", "pay.mineVisit")))).toBeVisible();
    expect(localStorage.getItem(KEY)).toBeNull();
    cleanup();
    await open("tablesTab", { demo: true });
    expect(within(mine()).getByText(t("en", "pay.mineNone"))).toBeVisible();
    await mark(/^This is my pay: A, step 2/);
    cleanup();
    await open("tablesTab");
    expect(within(mine()).getByText(/^B · Step 1/)).toBeVisible();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("changes to another published grade and step", async () => {
    stored({ grade: "A", stepNumber: 2 });
    await open("tablesTab");
    fireEvent.click(within(mine()).getByRole("button", { name: "Change" }));
    const grade = within(mine()).getByLabelText("Grade");
    expect(grade).toHaveFocus();
    fireEvent.change(grade, { target: { value: "B" } });
    // Grade B has no step 2, so no step is chosen for the person.
    expect(within(mine()).getByLabelText("Step")).toHaveValue("");
    await press(within(mine()).getByRole("button", { name: "Save" }));
    expect(within(mine()).getByRole("alert")).toHaveTextContent("Choose a step");
    fireEvent.change(within(mine()).getByLabelText("Step"), { target: { value: "1" } });
    await press(within(mine()).getByRole("button", { name: "Save" }));
    expect(within(mine()).getByText(/^B · Step 1 · \$30\.00/)).toBeVisible();
    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ grade: "B", stepNumber: 1 });
  });

  it("says when the marked step is no longer published and chooses nothing", async () => {
    stored({ grade: "C", stepNumber: 4 });
    await open("tablesTab");
    expect(within(mine()).getByText("C, step 4 is no longer in the published pay scale. Nothing else was chosen for you.")).toBeVisible();
    fireEvent.click(within(mine()).getByRole("button", { name: "Change" }));
    expect(within(mine()).getByLabelText("Grade")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Compare rates" }));
    expect(screen.getByLabelText("From grade")).toHaveValue("");
  });

  it("says a refused write was not saved and keeps the earlier mark", async () => {
    stored({ grade: "A", stepNumber: 2 });
    await open("tablesTab");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    const pressed = screen.getByRole("button", { name: /^This is my pay: B, step 1/ });
    await press(pressed);
    expect(within(pressed.closest("td")).getByRole("alert")).toHaveTextContent(t("en", "pay.mineNotSaved"));
    expect(within(mine()).getByText(/^A · Step 2/)).toBeVisible();
    vi.restoreAllMocks();
    await mark(/^This is my pay: A, step 1, effective Jul 1, 2026/);
    expect(screen.queryByText(t("en", "pay.mineNotSaved"))).toBeNull();
    await mark(/^This is my pay: A, step 2/);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("refused"); });
    await press(within(mine()).getByRole("button", { name: "Remove" }));
    expect(within(mine()).getByRole("alert")).toHaveTextContent(t("en", "pay.mineNotSaved"));
    expect(within(mine()).getByText(/^A · Step 2/)).toBeVisible();
  });

  it("starts the comparison and the estimate from the mark, and never puts back what was cleared", async () => {
    stored({ grade: "A", stepNumber: 1 });
    await open();
    await waitFor(() => expect(screen.getByLabelText("Grade")).toHaveValue("A"));
    expect(screen.getByLabelText("Step")).toHaveValue("1");
    expect(screen.getByLabelText("Grade")).toHaveAccessibleDescription("Filled in from My pay. You can change it.");
    fireEvent.change(screen.getByLabelText("Grade"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Step"), { target: { value: "" } });
    expect(screen.getByLabelText("Grade")).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Compare rates" }));
    expect(screen.getByLabelText("From grade")).toHaveValue("A");
    expect(screen.getByLabelText("From step")).toHaveValue("1");
    expect(screen.getByLabelText("From date")).toHaveValue("2026-07-01");
    expect(screen.getByLabelText("To grade")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("From step"), { target: { value: "2" } });
    for (const [label, value] of [["To grade", "B"], ["To step", "1"], ["To date", "2026-12-01"], ["Annual hours", "2000"], ["Paychecks per year", "25"]]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(screen.getByText(/^From: A · Step 2 · \$27\.00/)).toBeVisible();
  });

  it("keeps a demo visitor's mark for the visit only", async () => {
    const write = vi.spyOn(Storage.prototype, "setItem");
    await open("tablesTab", { demo: true });
    await mark(/^This is my pay: B, step 1/);
    expect(within(mine()).getByText(/^B · Step 1/)).toBeVisible();
    expect(within(mine()).getByText(new RegExp(t("en", "pay.mineVisit")))).toBeVisible();
    expect(write.mock.calls.filter(([key]) => key.startsWith("ug-pay-mark"))).toEqual([]);
    cleanup();
    clearPayMarksForUser("user-a");
    await open("tablesTab", { demo: true });
    expect(within(mine()).getByText(t("en", "pay.mineNone"))).toBeVisible();
  });

  it("refuses stale writes before another tab's storage event arrives", async () => {
    await open("tablesTab");
    stored({ grade: "A", stepNumber: 2 });
    await mark(/^This is my pay: B, step 1/);
    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ grade: "A", stepNumber: 2 });
    cleanup();
    await open("tablesTab");
    stored({ grade: "B", stepNumber: 1 });
    await press(within(mine()).getByRole("button", { name: "Remove" }));
    expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ grade: "B", stepNumber: 1 });
    cleanup();
    await open("tablesTab");
    localStorage.removeItem(KEY);
    await mark(/^This is my pay: A, step 2/);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it.each([null, { grade: "B", stepNumber: 1 }])("retires a draft when another tab clears or replaces the mark: %j", async (next) => {
    stored({ grade: "A", stepNumber: 2 });
    await open("tablesTab");
    fireEvent.click(within(mine()).getByRole("button", { name: "Change" }));
    fireEvent.change(within(mine()).getByLabelText("Step"), { target: { value: "1" } });
    if (next) stored(next);
    else localStorage.removeItem(KEY);
    fireEvent(window, new StorageEvent("storage", { key: KEY, newValue: localStorage.getItem(KEY) }));
    expect(within(mine()).queryByRole("button", { name: "Save" })).toBeNull();
    expect(within(mine()).getByText(next ? /^B · Step 1/ : t("en", "pay.mineNone"))).toBeVisible();
  });

  it("belongs to one person in one organization, and sign-out removes it", async () => {
    stored({ grade: "B", stepNumber: 1 });
    const otherOrgKey = payMarkStorageKey("user-a", "22222222-2222-4222-8222-222222222222");
    localStorage.setItem(otherOrgKey, JSON.stringify({ grade: "A", stepNumber: 2 }));
    await open("tablesTab");
    expect(within(mine()).getByText(/^B · Step 1/)).toBeVisible();
    cleanup();
    localStorage.setItem(payMarkStorageKey("user-b", ORG), JSON.stringify({ grade: "A", stepNumber: 2 }));
    await open("tablesTab", { actor: { userId: "user-c" } });
    expect(within(mine()).getByText(t("en", "pay.mineNone"))).toBeVisible();
    clearPayMarksForUser("user-a");
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(localStorage.getItem(otherOrgKey)).toBeNull();
    expect(localStorage.getItem(payMarkStorageKey("user-b", ORG))).not.toBeNull();
  });
});

it("keeps a deliberate mark without asking the network", async () => {
  const offline = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
  await open("tablesTab");
  expect(localStorage.getItem(KEY)).toBeNull();
  await mark(/^This is my pay: B, step 1/);
  expect(offline).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ grade: "B", stepNumber: 1 });
  expect(within(mine()).getByText(new RegExp(t("en", "pay.mineBrowser")))).toBeVisible();
});

it("never shows or carries a practice mark into a real visit for the same identity", async () => {
  localStorage.setItem(KEY, JSON.stringify({ grade: "A", stepNumber: 2 }));
  await open("tablesTab", { demo: true });
  expect(within(mine()).getByText(t("en", "pay.mineNone"))).toBeVisible();
  await mark(/^This is my pay: B, step 1/);
  cleanup();
  await open("tablesTab");
  expect(within(mine()).getByText(/^A · Step 2/)).toBeVisible();
  expect(JSON.parse(localStorage.getItem(KEY))).toEqual({ grade: "A", stepNumber: 2 });
});

// #15831: the numbers wait over a menu press. A rate the page only offers is
// not typed, so nobody is asked about it, and it never covers a kept number.
describe.each([["calculatorTab", "grade", "step"], ["compareTab", "leftGrade", "leftStep"]])("the marked rate and kept numbers (%s)", (tab, grade, step) => {
  const reloadAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  function Site({ shown }) {
    const keeper = useKeeper("user-a");
    return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{shown ? <PayToolsView authKey="test-auth-key"
      actor={buildPayActor({ userId: "user-a", organizationId: ORG, membershipStatus: "active" })}
      api={API} /> : <h1>Home</h1>}</KeptDraftsProvider></LanguageProvider>;
  }
  const API = { loadCatalog: async () => ({ ok: true, catalog: createMemoryPayCatalog(SCALE) }) };
  const field = (name) => screen.getByLabelText(new RegExp(`^${t("en", `pay.${name}`)}`));
  it("asks nothing about an offered rate, and brings a typed one back in its place", async () => {
    localStorage.setItem(KEY, JSON.stringify({ grade: "A", stepNumber: 1 }));
    const view = render(<Site shown />);
    const show = async (shown) => { view.rerender(<Site shown={shown} />); await act(async () => {}); };
    const choose = async () => { await act(async () => {}); fireEvent.click(screen.getByRole("button", { name: t("en", `pay.${tab}`) })); };
    await choose();
    expect([field(grade).value, field(step).value, reloadAsks()]).toEqual(["A", "1", false]);
    await show(false);
    expect(reloadAsks()).toBe(false);
    await show(true);
    await choose();
    fireEvent.change(field(grade), { target: { value: "B" } });
    expect(reloadAsks()).toBe(true);
    await show(false);
    await show(true);
    await choose();
    expect([field(grade).value, field(step).value]).toEqual(["B", "1"]);
    expect(screen.queryByText(t("en", "pay.mineOffered"))).toBeNull();
  });
});
