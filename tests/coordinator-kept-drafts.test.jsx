// #15831: what a Grievance coordinator writes on a case, its note, contact,
// outcome, change and assignment, survives a menu press and another view of the
// desk; closing the case, another chapter or role and Sign out ask first, once
// and by name.
import { withoutItsKey } from "../src/lib/keyedInsert.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { agreeToSignOut, allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { t } from "../src/lib/i18n.js";
import { coordinatorOutcomeT } from "../src/lib/i18n/coordinatorOutcome.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { closingNoticeText } from "../src/lib/closingNoticeText.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

beforeEach(() => window.history.replaceState({}, "", "/m/coordinator/cases"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });

const [first, second] = fallbackData.coordinatorDesk.cases;
const WORDS = "Rosa saw the schedule change";
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const row = (item) => screen.getByRole("button", { name: caseListOpenerName(item) });
const question = () => screen.queryByRole("dialog");
const answer = (name) => fireEvent.click(within(question()).getByRole("button", { name }));
const type = (node, value) => fireEvent.change(node, { target: { value } });
const scopeChange = () => { let allowed; act(() => { allowed = allowWorkspaceNavigation("/m/steward", { scopeChange: true }); }); return allowed; };
const form = (kind) => document.querySelector(`.gq-detail [data-kept$="${kind}"]`);
const box = (kind) => form(kind)?.querySelector(kind === "coordinatorChange" ? "[name=reason]" : "textarea");
const submit = (kind) => fireEvent.submit(form(kind));

const KINDS = [
  { what: "the note", kind: "coordinatorNote", call: "addCaseNote", asks: `your note on issue ${first.reference}`, spanish: `tu nota del asunto ${first.reference}` },
  { what: "the note with mentions", kind: "coordinatorNote", call: "addCaseNoteWithMentions", mentions: true, asks: `your note on issue ${first.reference}`, spanish: `tu nota del asunto ${first.reference}` },
  { what: "the contact", kind: "coordinatorContact", call: "logCaseContact", asks: `your contact on issue ${first.reference}`, spanish: `tu contacto del asunto ${first.reference}`,
    rest: { with: "management", type: "meeting", direction: "inbound", contactedAt: "2026-12-23T10:00" } },
  { what: "the outcome", kind: "coordinatorOutcome", call: "recordCaseOutcome", asks: `the outcome of issue ${first.reference}`, spanish: `el resultado del asunto ${first.reference}`, rest: { outcome: "settled" } },
  { what: "the change of the issue", kind: "coordinatorChange", call: "updateCase", asks: `your change of issue ${first.reference}`, spanish: `tu cambio del asunto ${first.reference}`,
    rest: { status: "resolved", deadline: "2027-02-01" }, field: "reason" },
];

function setup({ mentions = false, member = {}, desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk)), ...work } = {}) {
  const api = {
    loadDesk: vi.fn(async () => desk), updateCase: vi.fn(async () => ({})), addCaseNote: vi.fn(async () => ({})),
    logCaseContact: vi.fn(async () => ({})), recordCaseOutcome: vi.fn(async () => ({})),
    ...(mentions ? { addCaseNoteWithMentions: vi.fn(async () => ({})), loadMentionCandidates: vi.fn(async () => [{ userId: "u1", fullName: "Ana Ruiz" }]) } : {}), ...work,
  };
  const told = vi.fn();
  const onNotice = vi.fn();
  function App({ scope = "one", lang = "en", away = false }) {
    const keeper = useKeeper(scope);
    return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={told}>
      {away ? <p>Messages</p> : <CoordinatorView data={{ member: { initials: "JP", ...member } }} api={api} onNotice={onNotice} />}
    </KeptDraftsProvider></LanguageProvider>;
  }
  const { rerender } = render(<App />);
  const open = async () => {
    const opener = await screen.findByRole("button", { name: caseListOpenerName(first) });
    if (opener.getAttribute("aria-expanded") !== "true") fireEvent.click(opener);
    await waitFor(() => expect(form("coordinatorContact")).not.toBeNull());
    await settle();
  };
  return { api, told, onNotice, open, show: (props) => rerender(<App {...props} />) };
}
async function write({ kind, rest = {} }, words = WORDS) {
  for (const [name, value] of Object.entries(rest)) type(form(kind).elements[name], value);
  type(box(kind), words);
  await settle();
}

// #15900: the database takes no key for a contact, so the page has to look first.
it.each([["before", false], ["after", true]])("looks for a contact whose answer was lost %s the case was left, and logs it once", async (_when, leaveFirst) => {
  const contact = KINDS.find(({ kind }) => kind === "coordinatorContact");
  const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
  const stored = [];
  desk.cases.find(({ id }) => id === first.id).loadContacts = vi.fn(async () => [...stored]);
  const reply = later();
  const logCaseContact = vi.fn(() => reply.promise);
  const { open, show } = setup({ desk, logCaseContact });
  await open();
  await write(contact);
  submit(contact.kind);
  await waitFor(() => expect(logCaseContact).toHaveBeenCalledTimes(1));
  const lose = async () => { reply.fail(new TypeError("Failed to fetch")); await settle(); await settle(); };
  if (!leaveFirst) await lose();
  show({ away: true });
  if (leaveFirst) await lose();
  // It reaches the case only after the page looked for it.
  const [, sent] = logCaseContact.mock.calls[0];
  stored.push({ id: "contact-1", ...sent, contactedAtValue: sent.contactedAt });
  show();
  await open();
  expect(box(contact.kind)).toHaveValue(WORDS);
  submit(contact.kind);
  await waitFor(() => expect(box(contact.kind)).toHaveValue(""));
  expect(logCaseContact).toHaveBeenCalledTimes(1);
});

it.each(["en", "es"])("asks to look first when a contact's answer was lost and it is not there yet (%s)", async (lang) => {
  const contact = KINDS.find(({ kind }) => kind === "coordinatorContact");
  const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
  const loadContacts = vi.fn(async () => []);
  desk.cases.find(({ id }) => id === first.id).loadContacts = loadContacts;
  const { open, show } = setup({ desk, logCaseContact: vi.fn(async () => { throw new TypeError("Failed to fetch"); }) });
  show({ lang });
  await open();
  await write(contact);
  loadContacts.mockClear();
  submit(contact.kind);
  expect(await screen.findByText(t(lang, "offline.unconfirmed"))).toBeInTheDocument();
  expect(loadContacts).toHaveBeenCalled();
  expect(screen.queryByText(t(lang, "coordinator.writeFailed"))).toBeNull();
  expect(screen.queryByText(t(lang, "offline.checkedNotSaved"))).toBeNull();
  expect(box(contact.kind)).toHaveValue(WORDS);
});

describe.each(KINDS)("$what", (one) => {
  const { kind, call, asks, spanish, rest = {}, mentions } = one;

  it("stays over a menu press and in another view, without a question", async () => {
    const { open, show } = setup({ mentions });
    await open();
    await write(one);
    expect(allowWorkspaceNavigation("/m/messages")).toBe(true);
    expect(question()).toBeNull();
    show({ away: true });
    show();
    await open();
    expect(box(kind)).toHaveValue(WORDS);
    for (const [name, value] of Object.entries(rest)) expect(form(kind).elements[name]).toHaveValue(value);
    // Whether the member may see the outcome is confirmed anew.
    if (kind === "coordinatorOutcome") expect(within(form(kind)).getByRole("checkbox")).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: /^Timeline/ }));
    expect(question()).toBeNull();
    await settle();
    expect(box(kind)).toHaveValue(WORDS);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, window.history.state])).not.toContain(WORDS);
  });

  it("asks before the case closes or another opens, and is gone after a yes", async () => {
    const { open, show } = setup({ mentions });
    await open();
    await write(one);
    fireEvent.click(row(second));
    expect(question()).toHaveAccessibleName(`Leave ${first.reference} without saving?`);
    answer("Cancel");
    fireEvent.click(row(first));
    answer("Discard and leave");
    expect(document.querySelector(".gq-detail")).toBeNull();
    show({ away: true });
    expect(scopeChange()).toBe(true);
    show();
    await open();
    expect(box(kind)).toHaveValue("");
  });

  it("asks once, by its name, before another chapter or role and Sign out, and is empty for the next person", async () => {
    const { open, show } = setup({ mentions });
    await open();
    await write(one);
    expect(scopeChange()).toBe(false);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(question()).toHaveAccessibleName(`Discard unsaved changes to ${asks}?`);
    answer("Cancel");
    let signOut; act(() => { signOut = agreeToSignOut(); });
    expect(question()).toHaveAccessibleName(`Discard unsaved changes to ${asks}?`);
    answer("Cancel");
    await expect(signOut).resolves.toBe(false);
    expect(box(kind)).toHaveValue(WORDS);
    show({ lang: "es" });
    expect(scopeChange()).toBe(false);
    expect(question()).toHaveAccessibleName(expect.stringContaining(spanish));
    answer("Cancelar");
    show({ scope: "two" });
    await settle();
    expect([...document.querySelectorAll("input, textarea")].map((node) => node.value)).not.toContain(WORDS);
  });

  it("may be left while it is saved: the page left for says that it was, and the desk reads again", async () => {
    const answerOf = later();
    const { api, told, open, show } = setup({ mentions, [call]: vi.fn(() => answerOf.promise) });
    await open();
    await write(one);
    submit(kind);
    await waitFor(() => expect(api[call]).toHaveBeenCalledTimes(1));
    expect(allowWorkspaceNavigation("/m/messages")).toBe(true);
    show({ away: true });
    show();
    await open();
    // Back before the answer: the words are locked, and nothing sends them twice.
    expect(box(kind)).toHaveValue(WORDS);
    submit(kind);
    await settle();
    expect(api[call]).toHaveBeenCalledTimes(1);
    const reads = api.loadDesk.mock.calls.length;
    await act(async () => { answerOf.done(call === "updateCase" ? { status: "resolved", deadline: rest.deadline }
      : call === "recordCaseOutcome" ? { caseId: first.id, outcome: rest.outcome, summary: WORDS } : {}); });
    await settle();
    expect(told.mock.calls).toEqual([[`Saved: ${asks}.`, { failure: false }]]);
    await waitFor(() => expect(box(kind)).toHaveValue(""));
    expect(api.loadDesk.mock.calls.length).toBeGreaterThan(reads);
    expect(scopeChange()).toBe(true);
  });

  it("waits in its form when the save it was left with is refused", async () => {
    const answerOf = later();
    const { api, told, open, show } = setup({ mentions, [call]: vi.fn(() => answerOf.promise) });
    await open();
    await write(one);
    submit(kind);
    await waitFor(() => expect(api[call]).toHaveBeenCalledTimes(1));
    show({ away: true });
    await act(async () => { answerOf.fail(new Error("offline")); });
    await settle();
    expect(told).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(asks), { failure: true });
    show();
    await open();
    expect(box(kind)).toHaveValue(WORDS);
  });

  it("holds the case, not the menu, while it is being saved", async () => {
    const { api, onNotice, open } = setup({ mentions, [call]: vi.fn(() => new Promise(() => {})) });
    await open();
    await write(one);
    submit(kind);
    await waitFor(() => expect(api[call]).toHaveBeenCalledTimes(1));
    fireEvent.click(row(first));
    expect(question()).toBeNull();
    expect(onNotice).toHaveBeenLastCalledWith(`${first.reference} is still being saved. It stays open until there is an answer.`);
    expect(scopeChange()).toBe(false);
    expect(question()).toBeNull();
    expect(allowWorkspaceNavigation("/m/messages")).toBe(true);
  });
});

// A stored record two people may edit: what came back stands over what is saved
// by then, and a save looks at it once more before it is sent.
// #16240: a note sent again after a lost answer is stored once.
describe.each(KINDS.filter((one) => one.kind === "coordinatorNote"))("$what sent again", ({ kind, call, mentions }) => {
  const lost = () => Object.assign(new TypeError("Failed to fetch"), { keyless: false });
  const keys = (api) => api[call].mock.calls.map((args) => args.at(-1));
  const send = async () => { await act(async () => { submit(kind); }); await settle(); };

  it("goes under its first key after a lost answer, also over a menu press, and under a new one once it was saved", async () => {
    const { api, open, show } = setup({ mentions, [call]: vi.fn().mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost()).mockResolvedValue({}) });
    await open();
    await write({ kind });
    await send();
    expect(await screen.findByText("We could not confirm that this note was saved. Your text is still here. You can save it again: the same note is stored only once.")).toBeVisible();
    show({ away: true });
    show({});
    await open();
    await waitFor(() => expect(box(kind)).toHaveValue(WORDS));
    await send();
    await send();
    const [one, two, three] = keys(api);
    expect(one).toMatch(/^[\da-f-]{36}$/);
    expect([two, three]).toEqual([one, one]);
    await waitFor(() => expect(box(kind)).toHaveValue(""));
    await write({ kind });
    await send();
    expect(keys(api)[3]).toMatch(/^[\da-f-]{36}$/);
    expect(keys(api)[3]).not.toBe(one);
  });

  // #16739: the same words, meant as a new note later, still belong to the first one.
  const NO_COPY = /Sending it again did not add another copy\. To add the same words as a new note, enter them again\./;
  const MAYBE_TWICE = /We still could not confirm your earlier try, so the note may be on the issue twice\. Check the issue history\./;
  it("says that a second try added no copy when both went under the key, and then stores a new one", async () => {
    const { api, open } = setup({ mentions, [call]: vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue({}) });
    await open();
    await write({ kind });
    await send();
    await write({ kind }, "");
    await write({ kind });
    await send();
    expect(await screen.findByText(NO_COPY)).toBeVisible();
    await waitFor(() => expect(box(kind)).toHaveValue(""));
    await write({ kind });
    await send();
    const [first, second, third] = keys(api);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
    expect(screen.queryByText(NO_COPY)).toBeNull();
    expect(screen.getByText("Issue record saved.")).toBeVisible();
  });

  // The real mark of a save that the database could not take a key for.
  it.each([["the second", false, () => withoutItsKey({ data: { id: "note-2" } }).data], ["the first", true, () => ({})]])("keeps the doubt about the first try when %s went out without its key", async (_which, keyless, answer) => {
    const { open } = setup({ mentions, [call]: vi.fn().mockRejectedValueOnce(Object.assign(lost(), { keyless })).mockImplementation(async () => answer()) });
    await open();
    await write({ kind });
    await send();
    await send();
    expect(await screen.findByText(MAYBE_TWICE)).toBeVisible();
    expect(screen.queryByText(NO_COPY)).toBeNull();
  });

  it("goes under a new key once the first was stored after the person had left and come back", async () => {
    const answerOf = later();
    const { api, open, show } = setup({ mentions, [call]: vi.fn(() => answerOf.promise) });
    await open();
    await write({ kind });
    submit(kind);
    await waitFor(() => expect(api[call]).toHaveBeenCalledTimes(1));
    show({ away: true });
    show();
    await open();
    await act(async () => { answerOf.done({}); });
    await waitFor(() => expect(box(kind)).toHaveValue(""));
    await write({ kind });
    await send();
    expect(keys(api)).toHaveLength(2);
    expect(keys(api)[1]).not.toBe(keys(api)[0]);
  });

  it("goes under a new key with other words, and says nothing of sending again when it was refused or had no key", async () => {
    const { api, open } = setup({ mentions, [call]: vi.fn().mockRejectedValueOnce(lost())
      .mockRejectedValueOnce(Object.assign(new Error("refused"), { code: "42501", keyless: false }))
      .mockRejectedValueOnce(Object.assign(new TypeError("Failed to fetch"), { keyless: true })) });
    await open();
    await write({ kind });
    await send();
    await write({ kind }, `${WORDS} twice`);
    await send();
    expect(keys(api)[1]).not.toBe(keys(api)[0]);
    expect(screen.queryByText(/stored only once/)).toBeNull();
    await send();
    expect(keys(api)).toHaveLength(3);
    expect(screen.queryByText(/stored only once/)).toBeNull();
    expect(screen.getByText("We could not confirm that this note was saved. Look for it in the issue history before you save it again, because a second save can store it twice.")).toBeVisible();
  });
});

describe("a change of the case and somebody else's", () => {
  const deskWith = (values) => { const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk)); Object.assign(desk.cases[0], { status: "active", deadline: "2027-01-10" }, values); return desk; };
  const change = () => form("coordinatorChange").elements;

  it("comes back over a newer value: a field left alone shows it, one that both changed says so with the value saved now", async () => {
    let desk = deskWith();
    const { open, show } = setup({ desk: null, loadDesk: vi.fn(async () => structuredClone(desk)) });
    await open();
    type(change().deadline, "2027-02-01");
    type(change().reason, "Right date");
    show({ away: true });
    desk = deskWith({ deadline: "2027-01-20" });
    show();
    await open();
    expect(change().deadline).toHaveValue("2027-02-01");
    expect(change().reason).toHaveValue("Right date");
    expect(within(form("coordinatorChange")).getByRole("alert")).toHaveTextContent("It is now “Jan 20, 2027”. Your version is still here and is not saved.");
  });

  it("sends only what was changed here, and stops once when the stored value moved unseen", async () => {
    let row = { status: "active", deadline: "2027-01-10", articles: "", updatedAt: "1" };
    const { api, open } = setup({ desk: deskWith(), readCaseChange: vi.fn(async () => row), updateCase: vi.fn(async () => ({})) });
    await open();
    type(change().deadline, "2027-02-01");
    type(change().reason, "Right date");
    row = { ...row, deadline: "2027-01-20", updatedAt: "2" };
    submit("coordinatorChange");
    expect(await screen.findByText("Nothing was saved, because someone else changed this first. Check it and save again.")).toBeVisible();
    expect(api.updateCase).not.toHaveBeenCalled();
    expect(change().deadline).toHaveValue("2027-02-01");
    // The newer value was on screen long enough to be read (#15869).
    const now = performance.now.bind(performance);
    vi.spyOn(performance, "now").mockImplementation(() => now() + 5000);
    submit("coordinatorChange");
    await waitFor(() => expect(api.updateCase).toHaveBeenCalledExactlyOnceWith(first.id, { deadline: "2027-02-01", deadlineSeen: "2027-01-20", reason: "Right date", expectedUpdatedAt: "2" }));
    await waitFor(() => expect(change().reason).toHaveValue(""));
  });

  it("sends nothing when the stored case cannot be read, keeps the words and says it", async () => {
    const { api, open } = setup({ desk: deskWith(), readCaseChange: vi.fn(async () => { throw new Error("offline"); }) });
    await open();
    type(change().deadline, "2027-02-01");
    type(change().reason, "Right date");
    submit("coordinatorChange");
    expect(await screen.findByText("We couldn't check what is saved now, so nothing was saved. Try again.")).toBeVisible();
    expect(api.updateCase).not.toHaveBeenCalled();
    expect(change().deadline).toHaveValue("2027-02-01");
  });

  it("tells the page the person left for when the save stopped before it was sent", async () => {
    const read = later();
    const { api, told, open, show } = setup({ desk: deskWith(), readCaseChange: vi.fn(() => read.promise) });
    await open();
    type(change().deadline, "2027-02-01");
    type(change().reason, "Right date");
    submit("coordinatorChange");
    await settle();
    show({ away: true });
    await act(async () => { read.done({ status: "active", deadline: "2027-01-20" }); });
    await settle();
    expect(api.updateCase).not.toHaveBeenCalled();
    expect(told).toHaveBeenCalledExactlyOnceWith(`Not confirmed: your change of issue ${first.reference}. What you typed is still there. Check if it was saved before you send it again.`, { failure: true });
    show();
    await open();
    expect(change().deadline).toHaveValue("2027-02-01");
  });
});

describe("the assignment", () => {
  const PEOPLE = [{ userId: "s1", fullName: "Lena Ortiz", roles: ["steward"] }, { userId: "s2", fullName: "Sam Reyes", roles: ["steward"] }, { userId: "k1", fullName: "Kim Vale", roles: ["coordinator"] }];
  const deskWith = (stewardUserId) => { const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk)); Object.assign(desk.cases[0], { stewardUserId, coordinatorUserId: "" }); return desk; };
  const steward = () => form("coordinatorAssignment").elements.steward;
  const start = async (options) => { const page = setup({ loadAssignmentCandidates: vi.fn(async () => structuredClone(PEOPLE)), assignCase: vi.fn(async () => ({})), ...options }); await page.open(); await waitFor(() => expect(form("coordinatorAssignment")).not.toBeNull()); return page; };

  it("keeps the choice over a menu press, with its confirmation given anew, and asks by name before another role", async () => {
    const { open, show } = await start({ desk: deskWith("") });
    type(steward(), "s1");
    fireEvent.click(within(form("coordinatorAssignment")).getByRole("checkbox"));
    expect(allowWorkspaceNavigation("/m/messages")).toBe(true);
    show({ away: true });
    show();
    await open();
    await waitFor(() => expect(steward()).toHaveValue("s1"));
    expect(within(form("coordinatorAssignment")).getByRole("checkbox")).not.toBeChecked();
    expect(scopeChange()).toBe(false);
    expect(question()).toHaveAccessibleName(`Discard unsaved changes to your assignment on issue ${first.reference}?`);
  });

  it("says who holds the case now when somebody else assigned it meanwhile", async () => {
    let desk = deskWith("");
    const { open, show } = await start({ desk: null, loadDesk: vi.fn(async () => structuredClone(desk)) });
    type(steward(), "s1");
    show({ away: true });
    desk = deskWith("s2");
    show();
    await open();
    await waitFor(() => expect(steward()).toHaveValue("s1"));
    expect(within(form("coordinatorAssignment")).getByRole("alert")).toHaveTextContent("Sam Reyes");
  });

  it("cannot be sent twice by coming back during its save, and is settled by the answer", async () => {
    const answerOf = later();
    const { api, told, open, show } = await start({ desk: deskWith(""), assignCase: vi.fn(() => answerOf.promise) });
    type(steward(), "s1");
    fireEvent.click(within(form("coordinatorAssignment")).getByRole("checkbox"));
    submit("coordinatorAssignment");
    await waitFor(() => expect(api.assignCase).toHaveBeenCalledTimes(1));
    show({ away: true });
    show();
    await open();
    await waitFor(() => expect(steward()).toHaveValue("s1"));
    submit("coordinatorAssignment");
    await settle();
    expect(api.assignCase).toHaveBeenCalledTimes(1);
    await act(async () => { answerOf.done({}); });
    await settle();
    expect(told).toHaveBeenCalledExactlyOnceWith(`Saved: your assignment on issue ${first.reference}.`, { failure: false });
    expect(scopeChange()).toBe(true);
  });

  it("tells the page the person left for when the check before the save stopped it, and keeps the choice", async () => {
    const read = later();
    const { api, told, open, show } = await start({ desk: deskWith(""), readCaseAssignment: vi.fn(() => read.promise) });
    type(steward(), "s1");
    submit("coordinatorAssignment");
    await settle();
    show({ away: true });
    await act(async () => { read.done({ stewardUserId: "s2", stewardName: "Sam Reyes", coordinatorUserId: "", coordinatorName: "" }); });
    await settle();
    expect(api.assignCase).not.toHaveBeenCalled();
    expect(told).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`Not confirmed: your assignment on issue ${first.reference}.`), { failure: true });
    show();
    await open();
    await waitFor(() => expect(steward()).toHaveValue("s1"));
  });
});

// Only the transport is fictional. Project both the split queue and
// the closed-case window through the website's own member API.
describe.each(["en", "es"])("closed-case window, kept words %s", (lang) => {
  it.each([
    "old live", "old snapshot", "empty snapshot", "old different", "display retry", "definite", "fresh lost",
    "failed read", "same mount", "return resolved", "return stale list",
    "return active only", "changed words", "later reopen",
    "resolved prior", "other writer", "edited match", "empty reply", "wrong issue", "wrong outcome", "wrong summary",
  ])("%s", async (scenario) => {
    const { loadCoordinatorDesk, loadCoordinatorCases, loadCoordinatorCase, readCaseChange,
      coordinatorRecordCaseOutcome } = await import("../src/lib/memberApi.js");
    const { catalogue } = await import("../src/lib/i18n.js");
    const t = catalogue[lang];
    const words = lang === "en" ? "Hours restored" : "Horas restituidas";
    const changed = words + " (2)";
    const id = "case-4224";
    const old = "2026-12-01T12:00:00Z", reopened = "2026-12-08T12:00:00Z";
    const fresh = "2026-12-15T12:00:00Z", laterStamp = "2026-12-22T12:00:00Z";
    const active = { id, user_id: "m", reference: "G-4224", title: "Schedule", chapter_id: "ch",
      organization_id: "org", case_type: "Pay", step: "Step 2", status: "active", updated_at: reopened };
    let row = scenario === "resolved prior" ? { ...active, status: "resolved" } : { ...active };
    const result = (summary, stamp, by = "c") => ({ case_id: id, outcome: "settled", summary, recorded_by: by, recorded_at: stamp, updated_at: stamp });
    const prior = scenario.startsWith("old") || scenario === "definite" || scenario === "resolved prior";
    let outcome = prior ? result(scenario === "old different" ? changed : words, old, "colleague") : null;
    const events = [], writes = [], shots = [];
    let blocked = scenario === "display retry", stale = false, phase = "open";
    const snapshot = scenario.endsWith("snapshot");
    const ok = (data) => ({ data, error: null });
    const client = {
      async rpc(name, args) {
        if (name === "list_coordinator_cases") {
          const rows = stale ? [active] : row.status === "active" ? [row] : [];
          events.push([phase, "queue", rows[0]?.status ?? "empty", stale]);
          return ok(rows);
        }
        if (name === "get_coordinator_kpis") return ok({});
        if (["list_case_latest_updates", "list_vp_case_reviews"].includes(name)) return ok([]);
        if (name !== "coordinator_record_case_outcome") throw new Error(name);
        // Today's database does not know the form that takes the case's version (#16618).
        if (args && "p_expected_updated_at" in args) return { data: null, error: { code: "PGRST202", message: "Could not find the function" }, status: 404 };
        writes.push(args);
        const firstSend = writes.length === 1;
        if (firstSend) {
          const receipt = { caseId: id, outcome: args.p_outcome, summary: args.p_summary.trim() };
          if (scenario === "empty reply") return ok({});
          if (scenario === "wrong issue") return ok({ ...receipt, caseId: "different" });
          if (scenario === "wrong outcome") return ok({ ...receipt, outcome: "denied" });
          if (scenario === "wrong summary") return ok({ ...receipt, summary: changed });
          if (scenario === "other writer" || scenario === "edited match") {
            row = { ...row, status: "resolved", updated_at: fresh };
            outcome = result(scenario === "other writer" ? words : changed, fresh, "colleague");
            throw new TypeError("Failed to fetch");
          }
        }
        const lost = firstSend && scenario !== "definite";
        const applied = !lost || (!prior && scenario !== "failed read");
        events.push([phase, "write", args, { lost, applied }]);
        if (applied) {
          stale = false;
          const stamp = firstSend ? fresh : laterStamp;
          row = { ...row, status: "resolved", updated_at: stamp };
          outcome = result(args.p_summary.trim(), stamp);
        }
        if (!lost) {
          const reply = { caseId: id, outcome: args.p_outcome, summary: args.p_summary.trim() };
          events.push([phase, "reply", reply]);
          return ok(reply);
        }
        blocked = !prior && scenario !== "fresh lost";
        throw new TypeError("Failed to fetch");
      },
      from(table) {
        return {
          select(cols) { this.cols = cols; return this; },
          eq(_key, value) { expect(value).toBe(id); return this; },
          in() {
            if (table === "member_profiles") return ok([{ id: "m", full_name: "Lee North", initials: "LN" }]);
            if (table === "chapters") return ok([{ id: "ch", name: "Fiction" }]);
            return this;
          },
          order() { return this; },
          maybeSingle() {
            events.push([phase, this.cols === "*" ? "one" : "status", row.status, row.updated_at]);
            return ok({ ...row });
          },
          range() {
            if (table !== "member_case_outcomes") return ok([]);
            events.push([phase, "outcome", blocked ? "unavailable" : outcome]);
            if (blocked) throw new TypeError("Failed to fetch");
            return ok(outcome ? [{ ...outcome }] : []);
          },
        };
      },
    };
    const projected = (item) => {
      if (item) events.push([phase, "projection", item.status, item.updatedAt, typeof item.loadOutcome, item.outcome]);
      if (item?.loadOutcome) {
        const load = item.loadOutcome;
        item.loadOutcome = async () => {
          const value = await load();
          events.push([phase, "mapped", value]);
          return value;
        };
      }
      return item;
    };
    const api = {
      loadDesk: async (options) => {
        const page = await (snapshot ? loadCoordinatorCases(client, {}, lang) : loadCoordinatorDesk(client, lang, options));
        page.cases?.forEach(projected);
        return page;
      },
      ...(!snapshot && { loadKpis: async () => (await loadCoordinatorDesk(client, lang, { kpisOnly: true })).kpis }),
      loadCoordinatorCase: async (key) => projected(await loadCoordinatorCase(client, key, lang)),
      readCaseChange: (key) => readCaseChange(client, key),
      recordCaseOutcome: (key, fields) => coordinatorRecordCaseOutcome(client, key, fields),
      updateCase: vi.fn(), recordAccess: vi.fn(async () => ({ ok: true })),
    };
    const notices = vi.fn(), keeperNotices = vi.fn();
    const data = { member: { id: "c", chapterId: "ch", organizationId: "org", initials: "CP" } };
    const actor = { userId: "c", selectedOrganizationId: "org", roles: ["coordinator"], membershipStatus: "active" };
    function Visit({ away = false }) {
      const keeper = useKeeper("c:org:ch:coordinator");
      return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={keeperNotices}>
        {away ? <p>Messages</p> : <CoordinatorView data={data} api={api} accessActor={actor} onNotice={notices} />}
      </KeptDraftsProvider></LanguageProvider>;
    }
    const link = "/m/coordinator/cases?case=" + id;
    window.history.replaceState({}, "", link);
    const { rerender } = render(<Visit />);
    const current = () => document.querySelector(".gq-write__form--outcome");
    const check = () => within(current()).getByRole("checkbox");
    const panel = () => current()?.closest(".gq-write");
    const shot = (when) => {
      shots.push({ when, writes: writes.length, status: panel()?.querySelector("[name=status]")?.value,
        fact: Array.from(document.querySelectorAll(".gq-fact strong")).map((node) => node.textContent)
          .find((value) => [t["coordinator.statusActive"], t["coordinator.statusResolved"]].includes(value)),
        text: current()?.elements.summary.value, kind: current()?.elements.outcome.value,
        checked: current() && check().checked, confirm: current()?.querySelector(".gq-write__confirm").textContent,
        saved: panel()?.querySelector(".gq-write__saved")?.textContent,
        alert: panel()?.querySelector("[role=alert]")?.textContent,
        notices: notices.mock.calls.slice(), keeper: keeperNotices.mock.calls.slice() });
    };
    async function opened() {
      await waitFor(() => expect(current()).not.toBeNull());
      await settle();
      if (outcome) expect(screen.getByText(outcome.summary, { selector: ".gq-panel > p" })).toBeInTheDocument();
    }
    async function press(label) {
      phase = label;
      if (!check().checked) fireEvent.click(check());
      expect(check()).toBeChecked();
      shot(label);
      await act(async () => { fireEvent.click(within(current()).getByRole("button", { name: t["coordinator.recordOutcome"] })); });
      await settle();
      shot(label + " result");
    }
    const closed = `${t["coordinator.closedCaseSaved"].replace("{reference}", active.reference)} ${closingNoticeText(lang, null)}`;
    const expectedWrite = { p_case_id: id, p_outcome: "settled", p_summary: words };
    try {
      await opened();
      if (scenario === "display retry") {
        phase = "display";
        blocked = false;
        await act(async () => { fireEvent.click(within(screen.getByRole("region", { name: t["caseHistory.field.outcome"] })).getByRole("button", { name: t["app.tryAgain"] })); });
        await settle();
        shot("display");
        expect(events).toContainEqual(["display", "mapped", null]);
        expect(writes).toHaveLength(0);
        expect(notices).not.toHaveBeenCalled();
        return;
      }
      expect(check()).not.toBeChecked();
      type(current().elements.outcome, "settled");
      type(current().elements.summary, words);
      await settle();
      await press("A");
      expect(writes).toEqual([expectedWrite]);
      if (scenario.startsWith("old")) {
        expect(row.status).toBe("active");
        expect(outcome.updated_at).toBe(old);
        expect(panel().querySelector("[name=status]")).toHaveValue("active");
        expect({ notices: notices.mock.calls, saved: shots.at(-1).saved, text: current().elements.summary.value,
          alert: Boolean(shots.at(-1).alert) }).toEqual({ notices: [], saved: undefined, text: words, alert: true });
        return;
      }
      if (scenario === "definite") {
        expect(notices.mock.calls.map(([text]) => text)).toEqual([closed]);
        expect(current()).toBeNull();
        return;
      }
      if (scenario === "empty reply" || scenario.startsWith("wrong ")) {
        expect(shots.at(-1)).toMatchObject({ text: words, kind: "settled", saved: undefined, notices: [] });
        expect(shots.at(-1).alert).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
        await press("B");
        expect(events.filter(([phase, event]) => phase === "B" && ["status", "outcome", "write"].includes(event))
          .map(([, event]) => event).slice(0, 4)).toEqual(["status", "outcome", "status", "write"]);
        expect(writes).toEqual([expectedWrite, expectedWrite]);
        expect(notices.mock.calls.map(([text]) => text)).toEqual([closed]);
        return;
      }
      const saved = () => {
        // #16058: the outcome of the first press is stored as this person's own: saved, and sent once.
        expect(writes).toEqual([expectedWrite]);
        expect(notices.mock.calls.map(([text]) => text)).toEqual([closed]);
      };
      if (scenario === "fresh lost") {
        await press("B");
        saved();
        return;
      }
      if (["other writer", "edited match"].includes(scenario)) {
        // #16058: a colleague's outcome is shown first, also when it has the same words.
        expect(shots.at(-1)).toMatchObject({ text: words, saved: undefined, notices: [] });
        if (scenario === "edited match") type(current().elements.summary, changed);
        await press("B");
        expect(writes).toEqual([expectedWrite]);
        expect(notices.mock.calls.map(([text]) => text)).toEqual([coordinatorOutcomeT(lang, "coordinatorOutcome.notSavedThisTime", { reference: active.reference })]);
        await act(async () => { notices.mock.calls[0][1].run(); });
        await opened();
        expect(current().elements.summary).toHaveValue(scenario === "edited match" ? changed : words);
        expect(check()).not.toBeChecked();
        return;
      }
      if (scenario === "resolved prior") {
        expect(shots.at(-1)).toMatchObject({ text: words, saved: undefined, notices: [] });
        expect(shots.at(-1).alert).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
        await press("B");
        // #16739: the stored one is older than the press, so the press stored nothing: it goes out again.
        expect(writes).toEqual([expectedWrite, expectedWrite]);
        expect(shots.at(-1).alert).toBeUndefined();
        return;
      }
      if (scenario === "empty snapshot") {
        expect(shots.at(-1).alert).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
        expect(current().elements.summary).toHaveValue(words);
        expect(notices).not.toHaveBeenCalled();
        blocked = false;
        await press("B");
        expect(writes).toEqual([expectedWrite]);
        return;
      }
      expect(shots.at(-1).alert).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
      expect(notices).not.toHaveBeenCalled();
      expect(current().elements.summary).toHaveValue(words);
      if (scenario === "failed read") {
        await press("B");
        expect(writes).toHaveLength(1);
        expect(notices).not.toHaveBeenCalled();
        expect(shots.at(-1).alert).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
        expect(current().elements.summary).toHaveValue(words);
        return;
      }
      blocked = false;
      if (scenario !== "same mount") {
        phase = "return";
        expect(allowWorkspaceNavigation("/m/messages")).toBe(true);
        window.history.replaceState({}, "", "/m/messages");
        rerender(<Visit away />);
        expect(current()).toBeNull();
        await settle();
        stale = scenario === "return stale list";
        if (scenario === "later reopen") row = { ...active, updated_at: "2026-12-19T12:00:00Z" };
        window.history.replaceState({}, "", scenario === "return active only" ? "/m/coordinator/cases" : link);
        rerender(<Visit />);
        if (scenario === "return active only") {
          await waitFor(() => expect(events).toContainEqual(["return", "queue", "empty", false]));
          await settle();
          shot("active queue");
          expect(current()).toBeNull();
          expect(writes).toHaveLength(1);
          return;
        }
        await opened();
        shot("restored");
        expect(writes).toHaveLength(1);
        expect(check()).not.toBeChecked();
        expect(current().elements.summary).toHaveValue(words);
        expect(current().elements.outcome).toHaveValue("settled");
        expect(panel().querySelector("[name=status]")).toHaveValue(stale ? "active" : row.status);
        if (scenario === "changed words") type(current().elements.summary, changed);
      }
      await press("B");
      if (["changed words", "later reopen"].includes(scenario)) {
        expect(writes).toEqual([expectedWrite, { ...expectedWrite, p_summary: scenario === "changed words" ? changed : words }]);
        expect(notices.mock.calls.map(([text]) => text)).toEqual([closed]);
      } else saved();
      expect(keeperNotices).not.toHaveBeenCalled();
    } finally {
      console.info("TRACE " + JSON.stringify({ lang, scenario, events, shots, writes, row, outcome,
        accessEntries: api.recordAccess.mock.calls.length }));
    }
  });
});

// #16618: hold one read or reply across a navigation, or change a row
// between observations. No external connection; all rows here are fictional.
describe.each(["en", "es"])("late answers, kept words %s", (lang) => {
  it.each([
    "stored before return", "stored after return", "status timeout", "outcome timeout",
    "left during retry", "status moved", "outcome ahead", "old on resolved",
    "status missing", "active empty", "active older", "other scope", "changed kind", "later close lost",
  ])("%s", async (scenario) => {
    const { catalogue } = await import("../src/lib/i18n.js");
    const t = catalogue[lang];
    const old = "2026-12-01T12:00:00Z", opened = "2026-12-08T12:00:00Z", fresh = "2026-12-15T12:00:00Z";
    const resolved = { status: "resolved", updatedAt: fresh };
    const active = { status: "active", updatedAt: opened };
    const result = { kind: "settled", summary: WORDS, recordedBy: "me", updatedAtValue: fresh };
    const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const answer = later(), slow = later(), reads = [];
    const late = scenario.startsWith("stored");
    let phase = "display";
    const how = () => scenario === "active empty" || scenario === "active older" || scenario === "left during retry"
      || scenario.endsWith("timeout") || scenario === "outcome ahead" ? active : resolved;
    const status = vi.fn(async () => {
      reads.push("status");
      if (phase === "A") throw new TypeError("Failed to fetch");
      if (scenario === "later close lost") return reads.includes("write")
        ? { status: "resolved", updatedAt: "2026-12-23T12:00:00Z" }
        : { status: "active", updatedAt: "2026-12-19T12:00:00Z" };
      if (scenario === "status timeout" || scenario === "left during retry") return slow.promise;
      if (scenario === "status missing") return null;
      if (scenario === "status moved" && reads.includes("outcome")) return active;
      return how();
    });
    const outcome = vi.fn(async () => {
      reads.push("outcome");
      if (phase === "display") return null;
      if (phase === "A") throw new TypeError("Failed to fetch");
      if (scenario === "outcome timeout") return slow.promise;
      if (["left during retry", "active empty", "status timeout"].includes(scenario)) return null;
      if (["active older", "old on resolved"].includes(scenario)) return { ...result, updatedAtValue: old };
      return result;
    });
    Object.assign(desk.cases[0], active, { loadOutcome: outcome });
    const writeOutcome = vi.fn(async (caseId, fields) => {
      reads.push("write");
      if (phase === "B" && scenario === "later close lost") throw new TypeError("Failed to fetch");
      if (phase === "A") {
        if (late) return answer.promise;
        throw new TypeError("Failed to fetch");
      }
      return { caseId, ...fields };
    });
    const { show, open, onNotice } = setup({ desk, member: { id: "me" }, readCaseChange: status, recordCaseOutcome: writeOutcome });
    const kind = "coordinatorOutcome";
    const confirm = () => within(form(kind)).getByRole("checkbox");
    const press = () => {
      if (!confirm().checked) fireEvent.click(confirm());
      fireEvent.click(within(form(kind)).getByRole("button", { name: t["coordinator.recordOutcome"] }));
    };
    const lose = async () => {
      await act(async () => { answer.fail(new TypeError("Failed to fetch")); });
      await settle();
    };
    await open();
    show({ lang });
    await write({ kind, rest: { outcome: "settled" } });
    phase = "A";
    press();
    await settle();
    expect(writeOutcome).toHaveBeenCalledOnce();
    if (late || scenario === "other scope") {
      show({ away: true, lang });
      if (scenario === "stored before return") await lose();
      if (scenario === "other scope") {
        show({ scope: "two", lang });
        await open();
        expect(box(kind)).toHaveValue("");
        expect(confirm()).not.toBeChecked();
        expect(writeOutcome).toHaveBeenCalledOnce();
        return;
      }
      show({ lang });
      await open();
      if (scenario === "stored after return") await lose();
      expect(confirm()).not.toBeChecked();
    }
    expect(box(kind)).toHaveValue(WORDS);
    expect(writeOutcome).toHaveBeenCalledOnce();
    expect(onNotice).not.toHaveBeenCalled();
    if (scenario === "changed kind") type(form(kind).elements.outcome, "withdrawn");
    phase = "B";
    reads.length = 0;
    if (scenario.endsWith("timeout")) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        press();
        await act(async () => { await vi.advanceTimersByTimeAsync(10_100); });
        expect(within(form(kind)).getByRole("button", { name: t["coordinator.recordOutcome"] })).toBeEnabled();
        await act(async () => { slow.done(scenario === "status timeout" ? active : null); });
      } finally { vi.useRealTimers(); }
    } else {
      press();
      await settle();
      if (scenario === "left during retry") {
        show({ away: true, lang });
        await act(async () => { slow.done(active); });
        expect(writeOutcome).toHaveBeenCalledOnce();
        return;
      }
    }
    await settle();
    // "old on resolved": stored before the first press, so that one stored nothing (#16739).
    const intentional = ["active older", "active empty", "old on resolved", "changed kind", "later close lost"].includes(scenario);
    expect(writeOutcome).toHaveBeenCalledTimes(intentional ? 2 : 1);
    if (intentional) {
      expect(reads.indexOf("status")).toBeGreaterThanOrEqual(0);
      expect(reads.indexOf("outcome")).toBeGreaterThanOrEqual(0);
      expect(reads.indexOf("write")).toBeGreaterThan(reads.indexOf("status"));
      expect(reads.indexOf("write")).toBeGreaterThan(reads.indexOf("outcome"));
      // The version is the one the last read showed, not the one the page opened with (#16618).
      expect(writeOutcome).toHaveBeenLastCalledWith(first.id, { outcome: scenario === "changed kind" ? "withdrawn" : "settled", summary: WORDS, expectedUpdatedAt: expect.stringMatching(/^2026-12-/) });
    }
    // #16058: the person's own outcome, stored by the first press, is saved: once, and said so.
    if (late || (intentional && scenario !== "later close lost")) {
      expect(onNotice).toHaveBeenCalledOnce();
      expect(box(kind)).toHaveValue("");
    } else {
      expect(onNotice).not.toHaveBeenCalled();
      expect(box(kind)).toHaveValue(WORDS);
      expect(form(kind).closest(".gq-write").querySelector("[role=alert]")).toHaveTextContent(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
    }
  });
});
