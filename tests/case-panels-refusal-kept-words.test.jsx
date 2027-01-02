import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { KeptRegion } from "../src/components/keptForms.jsx";
import { CaseHandoff } from "../src/features/caseHandoff/CaseHandoff.jsx";
import { StewardAway } from "../src/features/caseNotes/StewardAway.jsx";
import { loadMemberContacts } from "../src/features/memberContacts/api.js";
import { MemberContactLog } from "../src/features/memberContacts/MemberContactLog.jsx";
import { useAccessEnd } from "../src/lib/accessEnd.js";
import { listCaseRetaliationFlags, listProcedures, loadCaseworkCase } from "../src/lib/caseworkApi.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { reloadAccessEnded } from "../src/lib/reloadAccess.js";
import { loadTaskCheckoff } from "../src/lib/taskCheckoff.js";
import { TaskCheckoffPanel } from "../src/views/TaskCheckoffPanel.jsx";

// The same fault as the Casework hub's (#16624) on the other case panels: a
// refused read closed the panel, but the real keeper gave the words back to the
// same person who tried again.
afterEach(cleanup);
const WORDS = "Words only this person typed";
const refusal = () => new MemberApiError("Read", { code: "42501", message: "permission denied" });
const stepUp = () => new MemberApiError("Read", { code: "42501", message: "step-up required" });
const offline = () => new TypeError("Failed to fetch");
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

const caseData = {
  scope: { id: "c1", organization_id: "o", chapter_id: "ch", title: "Overtime", is_restricted: false, step: "Step 1", status: "active", time_zone: "America/New_York" },
  strength: [], deadlines: [], checklists: [], transitions: [], alerts: [], management: [], retaliation: [], links: [], reminders: [], accessGrants: [],
};
const flags = { enabled: true, windowDays: 180, warningDays: 30, criticalDays: 7, flags: [{ id: "f1", caseId: "c1", source: "member_report", incidentOn: "2026-12-01", status: "open", note: null }] };
const checkoff = { enabled: true, list: { taskId: "t1", mode: "split_even", status: "open", createdBy: "x", canManage: false, entries: [{ id: "e1", memberUserId: "m1", memberName: "Member One", assignedStewardId: "me", assignedStewardName: "Me", status: "pending", note: "", actionedBy: null, actionedByName: null }] } };

// Each panel: what its read answers, and how somebody comes to type in it.
const settlementApi = { loadSettlement: async () => null, loadSettlementEligibility: async () => true, saveSettlement: vi.fn() };
const requestsApi = { listInformationRequests: async () => ({ state: "ready", rows: [] }), logInformationRequest: vi.fn() };
const openStep = () => { const tab = [...document.querySelectorAll("[role=tab]")].find((node) => /^(Steps|Pasos)/.test(node.textContent)); if (tab?.getAttribute("aria-selected") === "false") fireEvent.click(tab); };
const closedForm = (words) => [...document.querySelectorAll("button[aria-expanded=false]")].find((node) => words.test(node.textContent));
// `signIn.answers` is what the client says next about the sign-in. One client or
// api for each `read`, as in the app: a new one would start a new read.
const signedIn = { data: { session: {} }, error: null };
const signIn = { answers: [] };
const once = (make) => { const made = new Map(); return (read) => { if (!made.has(read)) made.set(read, make(read)); return made.get(read); }; };
const clientOf = once((read) => ({
  auth: { getSession: async () => signIn.answers.shift() ?? signedIn },
  rpc: async () => { try { return { data: await read(), error: null }; } catch (error) { return { data: null, error }; } },
}));
const contactsApi = once((read) => ({ loadMemberContacts: (id) => loadMemberContacts(clientOf(read), id), logMemberContact: vi.fn() }));
const PANELS = [
  ["the case tools", caseData, (read) => <CaseworkOperationsPanel caseId="c1" caseOptions={[]} api={{ loadCaseworkCase: read, renameCase: vi.fn() }} />,
    "[name=title]", () => document.querySelector("[data-kept='case:c1:tools:title']") ?? [...document.querySelectorAll("button[aria-expanded=false]")].find((node) => /title|título/i.test(node.textContent))],
  ["the check-off list", checkoff, (read) => <TaskCheckoffPanel taskId="t1" memberId="me" client={{ rpc: async () => { try { return { data: await read(), error: null }; } catch (error) { return { data: null, error }; } } }} />, ".task-checkoff textarea, textarea[maxlength='500']",
    () => [...document.querySelectorAll("button[aria-expanded=false]")].find((node) => /note|nota/i.test(node.textContent))],
  ["the handoff offer", { mine: true, blocked: null, pending: null, notes: [], candidates: [{ id: "s2", name: "Bea", open: 0 }], reminders: 0 }, (read) => <CaseHandoff caseId="c1" client={clientOf(read)} />,
    "textarea[name=handoff-note]", () => null],
  ["the away coverage", { periods: [], candidates: [{ id: "s2", name: "Bea" }], dates: [] }, (read) => <StewardAway staff chapter="ch" zone="America/New_York" client={clientOf(read)} />,
    "textarea[name=note]", () => null],
  ["the contacts with a member", { contacts: [], canLog: true }, (read) => <MemberContactLog memberId="m1" caseId="c1" api={contactsApi(read)} />, ".member-contact-log__form textarea", () => null],
];

const OWN_READER = PANELS.slice(5).map(([name]) => name);

describe.each(["en", "es"].flatMap((lang) => PANELS.map((panel) => [lang, ...panel])))("%s: a refused read of %s", (lang, what, data, panel, field, opener) => {
  let keeper;
  function App({ scope = "one", children }) {
    keeper = useKeeper(scope);
    return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>
      <KeptRegion name="case:c1:note" label="your note"><form><input name="caseNote" /></form></KeptRegion>
      {children}
    </KeptDraftsProvider></LanguageProvider>;
  }
  afterEach(() => { signIn.answers = []; });
  const answers = [];
  const read = vi.fn(async () => { const next = answers.shift(); if (next instanceof Error) throw next; return data; });
  const visit = (scope) => <App scope={scope}>{panel(read)}</App>;
  const away = <App><p>Messages</p></App>;
  async function box() {
    await settle();
    // Some forms are on another tab, or read their own list first.
    for (let step = 0; step < 3 && !document.querySelector(field); step += 1) { const button = opener(); if (button) fireEvent.click(button); await settle(); }
    return waitFor(() => { const node = document.querySelector(field); if (!node) throw new Error(`no ${field}`); return node; });
  }
  async function typeAndLeave() {
    const view = render(visit());
    fireEvent.change(await box(), { target: { value: WORDS } });
    fireEvent.change(document.querySelector("[name=caseNote]"), { target: { value: "Unrelated note" } });
    view.rerender(away);
    expect(keeper.labels()).toHaveLength(2);
    return view;
  }
  async function nextVisits(view, failure) {
    answers.push(failure);
    view.rerender(visit());
    await settle();
    view.rerender(away);
    view.rerender(visit());
    return box();
  }

  it("leaves nothing typed for the same person who tries again, and leaves other forms alone", async () => {
    const view = await typeAndLeave();
    expect(await nextVisits(view, refusal())).toHaveValue("");
    expect(keeper.labels()).toEqual(["your note"]);
    expect(document.querySelector("[name=caseNote]")).toHaveValue("Unrelated note");
  });

  const later = () => { let fail, done; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };

  it("leaves nothing typed when the refusal answers after the page was left", async () => {
    const view = await typeAndLeave();
    const slow = later();
    read.mockReturnValueOnce(slow.promise);
    view.rerender(visit());
    view.rerender(away);
    await act(async () => { slow.fail(refusal()); });
    await settle();
    expect(keeper.labels()).toEqual(["your note"]);
    view.rerender(visit());
    expect(await box()).toHaveValue("");
  });

  // The words on screen are gone then too, so their form must not stand there
  // as if they were kept, and an answer on its way must not bring it back.
  it("closes the panel of a newer visit when a refusal of the last one answers late", async () => {
    const view = await typeAndLeave();
    const [slow, next] = [later(), later()];
    read.mockReturnValueOnce(slow.promise).mockReturnValueOnce(next.promise);
    view.rerender(visit());
    view.rerender(away);
    view.rerender(visit());
    await act(async () => { slow.fail(refusal()); });
    await act(async () => { next.done(data); });
    await settle();
    expect(document.querySelector(`${field}, .task-checkoff__row, [role=tab]`)).toBeNull();
    expect(keeper.labels()).toEqual(["your note"]);
    view.rerender(away);
    view.rerender(visit());
    expect(await box()).toHaveValue("");
  });

  it("keeps the words after a read that only failed", async () => {
    const view = await typeAndLeave();
    expect(await nextVisits(view, offline())).toHaveValue(WORDS);
  });

  // The same, but the read refused is that of an earlier visit: this visit has a
  // read of its own out, also from before the switch, whose answer shows nothing.
  it("reads once more when the read of an earlier visit is refused after the keeper was replaced", async () => {
    const [first, second] = [later(), later()];
    read.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const view = render(visit());
    await settle();
    view.rerender(<App><p>Messages</p></App>);
    view.rerender(visit());
    await settle();
    view.rerender(visit("two"));
    await settle();
    await act(async () => { first.fail(refusal()); });
    await act(async () => { second.done(data); });
    expect(await box()).toHaveValue("");
    const reads = read.mock.calls.length;
    await settle();
    expect(read.mock.calls.length).toBe(reads);
  });

  it.runIf(OWN_READER.includes(what))("keeps the words when the sign-in could not be renewed, although the read was refused", async () => {
    const view = await typeAndLeave();
    // Asked before the read, and again once it was refused.
    signIn.answers = [signedIn, unanswered];
    expect(await nextVisits(view, refusal())).toHaveValue(WORDS);
    expect(signIn.answers).toEqual([]);
  });

  // A chapter switch that the server refuses makes a new keeper while the panel
  // stays on the page. The refusal is of the time before; one new read decides.
  it("reads once more when a refusal answers after the keeper was replaced", async () => {
    const slow = later();
    read.mockReturnValueOnce(slow.promise);
    const view = render(visit());
    await settle();
    view.rerender(visit("two"));
    await settle();
    const before = read.mock.calls.length;
    await act(async () => { slow.fail(refusal()); });
    expect(await box()).toHaveValue("");
    expect(read.mock.calls.length).toBeGreaterThan(before);
  });

  // Read 1 is slow, read 2 starts later and is allowed, new words are typed, and
  // only then read 1 is refused. The panel reads once more, and that decides.
  async function olderRefusal(extra) {
    const slow = later();
    read.mockReturnValueOnce(slow.promise);
    const view = render(visit());
    await settle();
    view.rerender(away);
    view.rerender(visit());
    fireEvent.change(await box(), { target: { value: WORDS } });
    const before = read.mock.calls.length;
    if (extra) answers.push(extra);
    await act(async () => { slow.fail(refusal()); });
    await settle();
    expect(read.mock.calls.length).toBe(before + 1);
    return view;
  }

  it("keeps words typed after a later read was allowed, when the read that follows is allowed", async () => {
    await olderRefusal(null);
    expect(await box()).toHaveValue(WORDS);
  });

  it("drops them when the read that follows is refused", async () => {
    const view = await olderRefusal(refusal());
    expect(document.querySelector(field)).toBeNull();
    expect(keeper.labels()).toEqual([]);
    view.rerender(away);
    view.rerender(visit());
    expect(await box()).toHaveValue("");
  });
});

const unanswered = { data: { session: null }, error: Object.assign(new Error("Failed to fetch"), { name: "AuthRetryableFetchError", status: 0 }) };

describe("a sign-in whose renewal found no network is a failed read", () => {
  function refusing(sessions) {
    const refused = { data: null, error: { code: "42501", message: "permission denied" }, status: 401 };
    const query = new Proxy({}, { get: (_, part) => (part === "then" ? (resolve) => Promise.resolve(refused).then(resolve) : () => query) });
    return { auth: { getSession: async () => (sessions.length > 1 ? sessions.shift() : sessions[0]) }, from: () => query, rpc: async () => refused };
  }
  it.each([["the case tools", loadCaseworkCase], ["the filing window", listCaseRetaliationFlags], ["the check-off list", loadTaskCheckoff], ["the contacts with a member", loadMemberContacts], ["the procedures", listProcedures]])("for %s", async (_what, load) => {
    const failure = (...sessions) => load(refusing(sessions), "id").then(() => null, (error) => error);
    expect(reloadAccessEnded(await failure(unanswered))).toBe(false);
    expect(reloadAccessEnded(await failure(signedIn, unanswered))).toBe(false);
    expect(reloadAccessEnded(await failure(signedIn))).toBe(true);
  });
});

// The case tools check the deadline inside a read that was already allowed.
// Reading again after that refusal would be refused again, without an end.
it("a read whose own second check is refused counts as refused and starts no other", () => {
  const close = vi.fn(), again = vi.fn();
  const { result } = renderHook(() => useAccessEnd("two checks", ["two:"], close, again));
  const read = result.current.current.begin();
  expect(read.allowed()).toBe(true);
  expect(read.end()).toBe(true);
  expect(close).toHaveBeenCalledOnce();
  expect(again).not.toHaveBeenCalled();
  expect(read.ended()).toBe(true);
});

// Approve & open case: the tools' read also checks that no deadline is open. The
// window is left and opened again while that check is out, and it is refused.
describe.each(["en", "es"])("%s: a refused deadline check of the case tools", (lang) => {
  afterEach(() => vi.useRealTimers());
  function App({ children }) { return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={useKeeper("one")}>{children}</KeptDraftsProvider></LanguageProvider>; }
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const tick = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  it.each([0, 100, 700, 1700])("ends with Try again when the window was opened again after %s ms", async (left) => {
    vi.useFakeTimers();
    const api = {
      loadCaseworkCase: vi.fn(async () => { await wait(300); return { ...caseData, scope: { ...caseData.scope, deadline: null, steward_user_id: "s1" } }; }),
      readOpenedFormCase: vi.fn(async () => { await wait(1500); throw refusal(); }),
    };
    const panel = <App><CaseworkOperationsPanel caseId="c1" caseOptions={[]} deadlineStewardId="s1" api={api} /></App>;
    const view = render(panel);
    if (left) { await tick(left); view.rerender(<App><p>Messages</p></App>); view.rerender(panel); }
    await tick(10_000);
    const reads = api.loadCaseworkCase.mock.calls.length;
    expect(reads).toBeLessThanOrEqual(3);
    await tick(20_000);
    expect(api.loadCaseworkCase).toHaveBeenCalledTimes(reads);
    expect(screen.getByRole("button", { name: catalogue[lang]["app.tryAgain"] })).toBeInTheDocument();
  });
  // Read 2 was allowed, although read 3 had overtaken it: read 1 is still older.
  it("still knows an allowed read that a newer one overtook", async () => {
    const answers = []; const loadCaseworkCase = vi.fn(() => new Promise((resolve, reject) => answers.push({ resolve, reject })));
    let keeper;
    const Page = ({ children }) => { keeper = useKeeper("one"); return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>; };
    const panel = <Page><KeptRegion name="case:c1:tools:title" label="a title"><form><input name="kept" /></form></KeptRegion><CaseworkOperationsPanel caseId="c1" caseOptions={[]} deadlineStewardId="s1" api={{ loadCaseworkCase }} /></Page>;
    const view = render(panel);
    for (let k = 0; k < 2; k += 1) { view.rerender(<Page><p>Messages</p></Page>); view.rerender(panel); }
    fireEvent.change(document.querySelector("[name=kept]"), { target: { value: WORDS } });
    await act(async () => { answers[1].resolve(caseData); });
    await act(async () => { answers[0].reject(refusal()); });
    await settle();
    expect(loadCaseworkCase).toHaveBeenCalledTimes(4);
    expect(keeper.labels()).toEqual(["a title"]);
  });
});
