import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPulseApi } from "../src/features/pulse/pulseApi.js";
import { PulseWeeklyCheckIn, PulseWeeklyCheckInWeeks, useWeeklyCheckIn } from "../src/features/pulse/ui/PulseWeeklyCheckIn.jsx";
import { WEEKLY_CHECK_IN_OFF, weeklyCheckInCopy, weeklyCheckInRead, weeklySaveOutcome } from "../src/features/pulse/weeklyCheckIn.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// #13762 area 7: the weekly check-in on the website's Pulse, over the real
// client wrapper with only the database's answers supplied.
const PERIOD = "11111111-1111-4111-8111-111111111111";
const PAST = "22222222-2222-4222-8222-222222222222";
const REV = (n) => `33333333-3333-4333-8333-33333333333${n}`;
const open = (answer = { kind: "empty", revision: PERIOD }) => ({
  period: PERIOD, chapter: "north", monday: "2026-12-21", closes: new Date(Date.now() + 86_400_000).toISOString(), minimum: 30, answer,
});
const answer = (checkIn, weeks = []) => ({ released: true, checkIn, weeks });
const shown = { monday: "2026-12-14", figures: [5, 10, 15, 20, 0, 10, 40, 30], own: null };
const hidden = { monday: "2026-12-07", figures: null, own: null };

function Harness({ client, hat = "member", scope = "person-north", onOpenVoice }) {
  const [api] = [Harness.api ??= createPulseApi(client)];
  const check = useWeeklyCheckIn(api.weeklyCheckIn, hat, scope);
  return <><PulseWeeklyCheckIn check={check} onOpenVoice={onOpenVoice} /><PulseWeeklyCheckInWeeks check={check} /></>;
}

function setup({ read, save = [], lang = "en", ...props }) {
  Harness.api = null;
  const reads = Array.isArray(read) ? [...read] : [read];
  const saves = [...save];
  const rpc = vi.fn(async (name) => {
    const next = name === "get_weekly_checkin" ? (reads.length > 1 ? reads.shift() : reads[0]) : saves.shift();
    if (next instanceof Error) throw next;
    return next?.error ? { data: null, error: next.error } : { data: next, error: null };
  });
  const view = (extra = {}) => <LanguageProvider lang={lang}><Harness client={{ rpc }} {...props} {...extra} /></LanguageProvider>;
  const rendered = render(view());
  return { ...rendered, rpc, again: (extra) => rendered.rerender(view(extra)), saved: () => rpc.mock.calls.filter(([name]) => name === "save_weekly_checkin").map(([, args]) => args) };
}
async function press(name) {
  const button = await screen.findByRole("button", { name });
  await act(async () => { fireEvent.click(button); });
}
const pick = async (name, n = 0) => { await act(async () => { fireEvent.click(screen.getAllByRole("radio", { name })[n]); }); };
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe.each(["en", "es"])("this week's check-in in %s", (lang) => {
  const t = weeklyCheckInCopy[lang];

  it("states who sees what and the minimum, starts blank, reviews, then sends once", async () => {
    const { rpc, saved } = setup({ lang, read: [answer(open()), answer(open({ kind: "answered", revision: REV(1), workload: "heavier", safety: "skip" }))], save: [{ status: "confirmed", revision: REV(1) }] });
    expect(await screen.findByRole("region", { name: t.title })).toHaveTextContent(t.invite);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("get_weekly_checkin", { p_hat: "member" });
    await press(t.open);
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(t.privacy)).toBeVisible();
    expect(dialog.getByText(t.shared.replace("{count}", "30"))).toBeVisible();
    expect(dialog.getByText(t.warning)).toBeVisible();
    expect(dialog.getAllByRole("radio")).toHaveLength(6);
    for (const radio of dialog.getAllByRole("radio")) expect(radio).not.toBeChecked();
    // A blocked Review says why.
    expect(dialog.getByRole("button", { name: t.review })).toHaveAttribute("aria-disabled", "true");
    expect(dialog.getByText(t.incomplete)).toBeInTheDocument();
    await pick(t.heavier); await pick(t.skip);
    await press(t.review);
    expect(saved()).toEqual([]);
    expect(dialog.getByText(t.heavier)).toBeVisible();
    await press(t.send);
    expect(saved()).toEqual([{ p_period: PERIOD, p_operation: "send", p_expected: PERIOD, p_workload: "heavier", p_safety: "skip" }]);
    expect(await dialog.findByRole("status")).toHaveTextContent(t.answered);
  });

  it("shows a closed week’s named figures, then Hidden with one reason and no figure", async () => {
    const { container } = setup({ lang, read: answer(null, [shown, hidden]) });
    const card = within(await screen.findByRole("region", { name: t.summaryTitle }));
    expect(card.getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual([
      t.sumLighter, t.sumSame, t.sumHeavier, t.sumYes, t.sumNo, t.sumSkip, t.sumDidNotAnswer, t.sumAnswered]);
    expect(card.getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["5", "10", "15", "20", "0", "10", "40", "30"]);
    expect(card.getByText(t.rounded)).toBeVisible();
    await press(t.older);
    expect(card.getByText(t.hidden)).toBeVisible();
    expect(card.getByText(t.hidden).parentElement).toHaveTextContent(t.hiddenReason);
    expect(container.querySelector("table")).toBeNull();
    expect(container.querySelector("svg[aria-hidden=true] .ug-pareto__hidden")).toBeInTheDocument();
    await press(t.newer);
    expect(card.getAllByRole("rowheader")).toHaveLength(8);
  });
});

it("edits against the revision it saw, withdraws after a confirmation and answers again from blank", async () => {
  const own = { kind: "answered", revision: REV(1), workload: "same", safety: "yes" };
  const { saved } = setup({ read: answer(open(own)), save: [2, 3, 4].map((n) => ({ status: "confirmed", revision: REV(n) })) });
  await press("See your response");
  await press("Edit");
  for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();
  await pick("Lighter"); await pick("No"); await press("Review"); await press("Send");
  await press("Withdraw");
  expect(saved()).toHaveLength(1);
  await press("Confirm withdrawal");
  await press("Answer again");
  await pick("Heavier"); await pick("Skip"); await press("Review"); await press("Send");
  expect(saved().map((args) => [args.p_operation, args.p_expected, args.p_workload, args.p_safety])).toEqual([
    ["edit", REV(1), "lighter", "no"], ["withdraw", REV(2), null, null], ["resend", REV(3), "heavier", "skip"]]);
});

it.each([
  ["a lost answer", new Error("network")], ["a gateway error", { error: { code: "", message: "bad gateway" } }], ["an unreadable reply", { status: "saved" }],
])("never says %s was saved: it asks the server, then offers the same answers again", async (_label, failure) => {
  const { saved } = setup({ read: answer(open()), save: [failure, { status: "confirmed", revision: REV(1) }] });
  await press("Check in");
  await pick("Same"); await pick("No"); await press("Review"); await press("Send");
  expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t confirm the change.");
  expect(screen.queryByText("Your response this week")).toBeNull();
  await press("Check response");
  expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t confirm your answers were saved.");
  await press("Send again");
  expect(await screen.findByText("Your response this week")).toBeVisible();
  expect(saved()).toHaveLength(2);
  expect(saved()[1]).toEqual(saved()[0]);
});

it("says a response changed elsewhere and that a closed check-in is unavailable", async () => {
  const other = { kind: "answered", revision: REV(5), workload: "heavier", safety: "yes" };
  setup({ read: [answer(open()), answer(open(other)), answer(null)], save: [{ status: "stale" }, { error: { code: "42501", message: "unavailable" } }] });
  await press("Check in");
  await pick("Same"); await pick("No"); await press("Review"); await press("Send");
  expect(await screen.findByRole("alert")).toHaveTextContent("Your response changed.");
  await press("Check response");
  expect(within(screen.getByRole("dialog")).getByText("Heavier")).toBeVisible();
  await press("Edit");
  await pick("Lighter"); await pick("Skip"); await press("Review"); await press("Send");
  expect(await screen.findByRole("alert")).toHaveTextContent("This week’s check-in is unavailable.");
});

it("opens Be heard from its help line without sending anything", async () => {
  const onOpenVoice = vi.fn();
  const { saved } = setup({ read: answer(open()), onOpenVoice });
  await press("Check in");
  await press("Get help separately in Be heard");
  expect(onOpenVoice).toHaveBeenCalledOnce();
  expect(saved()).toEqual([]);
});

it.each([
  ["held or off", { released: false, checkIn: null, weeks: [] }],
  ["not in the database yet", { error: { code: "PGRST202", message: "missing" } }],
  ["not in the database yet (42883)", { error: { code: "42883", message: "missing" } }],
  ["unreadable before it was ever on", new Error("network")],
  ["malformed", { released: true, checkIn: { period: "x" }, weeks: [] }],
])("shows nothing at all when the check-in is %s", async (_label, read) => {
  const { container, rpc } = setup({ read });
  await waitFor(() => expect(rpc).toHaveBeenCalled());
  await act(async () => {});
  expect(container).toBeEmptyDOMElement();
});

it.each([["chapter", { scope: "person-south" }], ["role", { hat: "vp" }]])("closes the dialog when the %s changes, and shows the new one's card", async (_what, change) => {
  const { again, saved } = setup({ read: [answer(open()), answer(open())] });
  await press("Check in");
  await pick("Heavier");
  await act(async () => { again(change); });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await screen.findByRole("button", { name: "Check in" })).toBeVisible();
  await press("Check in");
  expect(screen.getByRole("radio", { name: "Heavier" })).not.toBeChecked();
  expect(saved()).toEqual([]);
});

it("asks nothing without a member scope, and drops the answer when the scope changes", async () => {
  const none = setup({ read: answer(open()), scope: null });
  await act(async () => {});
  expect(none.rpc).not.toHaveBeenCalled();
  expect(none.container).toBeEmptyDOMElement();
  none.unmount();
  const { again, container } = setup({ read: [answer(open(), [shown]), new Error("offline")] });
  await press("Check in");
  await act(async () => { again({ scope: "person-south" }); });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(container).toBeEmptyDOMElement();
});

it("says a later read failed only once the check-in is known to be on, and retries", async () => {
  setup({ read: [answer(open(), [shown]), new Error("offline"), answer(open(), [shown])] });
  await press("Check in");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /close/i })); });
  const card = await screen.findByRole("region", { name: "Weekly check-in summary" });
  await waitFor(() => expect(card).toHaveTextContent("We couldn’t load the weekly check-in."));
  expect(within(card).queryByRole("table")).toBeNull();
  await press("Try again");
  expect(await screen.findByRole("table")).toBeVisible();
});

it("deletes a member's own answers for a closed week only after a confirmation, and says so", async () => {
  const own = { period: PAST, revision: REV(7), workload: "heavier", safety: "no" };
  const { saved } = setup({ read: [answer(null, [{ ...shown, own }]), answer(null, [{ ...shown, own }]), answer(null, [shown])], save: [new Error("network"), { status: "confirmed", revision: REV(8) }] });
  const card = within(await screen.findByRole("region", { name: "Weekly check-in summary" }));
  expect(card.getByText("Workload: Heavier · Do you feel safe at work? No")).toBeVisible();
  await press("Delete my answers");
  expect(saved()).toEqual([]);
  await press("Cancel");
  await press("Delete my answers"); await press("Delete");
  expect(await card.findByRole("alert")).toHaveTextContent("We couldn’t confirm your answers were deleted.");
  await press("Delete my answers"); await press("Delete");
  expect(await card.findByText("Your answers for that week were deleted.")).toBeVisible();
  expect(card.queryByText(/Heavier ·/)).toBeNull();
  expect(card.getByRole("table")).toBeVisible();
  expect(saved()[1]).toEqual({ p_period: PAST, p_operation: "delete", p_expected: REV(7), p_workload: null, p_safety: null });
});

describe("what the server's answers may mean", () => {
  it("refuses a mixed, foreign or impossible own response instead of calling it unanswered", () => {
    for (const bad of [
      { kind: "empty", revision: REV(1) }, { kind: "answered", revision: PERIOD, workload: "same", safety: "yes" },
      { kind: "answered", revision: REV(1), workload: "same", safety: null }, { kind: "withdrawn", revision: "" }, { kind: "other", revision: REV(1) }, null,
    ]) expect(() => weeklyCheckInRead(answer(open(bad)))).toThrow("could not be verified");
    for (const bad of [null, [], {}, { released: true, checkIn: null }, { released: "yes", weeks: [] }]) expect(() => weeklyCheckInRead(bad)).toThrow();
    expect(weeklyCheckInRead({ released: false, checkIn: open(), weeks: [shown] })).toBe(WEEKLY_CHECK_IN_OFF);
  });

  it("hides a whole week when one figure is missing, negative or not rounded", () => {
    for (const figures of [[5, 10, 15, 20, 0, 10, 40], [5, 10, 15, 20, 0, 10, 40, 27], [5, 10, 15, 20, -5, 10, 40, 30], [5, 10, 15, 20, "0", 10, 40, 30], {}]) {
      expect(weeklyCheckInRead(answer(null, [{ ...shown, figures }])).weeks[0].figures).toBeNull();
    }
  });

  it("confirms only a new revision", () => {
    const scope = { scopeID: "a", periodID: PERIOD };
    expect(weeklySaveOutcome({ status: "confirmed", revision: REV(2) }, scope, REV(1))).toEqual({ ...scope, kind: "confirmed", expected: REV(1), revision: REV(2) });
    for (const reply of [{ status: "confirmed", revision: REV(1) }, { status: "confirmed" }, {}, null, "confirmed"]) expect(weeklySaveOutcome(reply, scope, REV(1))).toBe("uncertain");
  });
});
