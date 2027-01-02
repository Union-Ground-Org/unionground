// #16624 on the staff desks: a refused desk read closes the open case, but the
// real keeper gave the typed words back to the same person who tried again.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadCoordinatorCases, loadCoordinatorDesk, loadStewardDesk } from "../src/lib/memberApi.js";
import { CasesView } from "../src/views/CasesView.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const NOTE = "Management will send the staffing sheets on Monday.";
const row = { id: "c1", user_id: "m1", chapter_id: null, reference: "G-2418", title: "Shift change", case_type: "Grievance", articles: "", step: "Step 1", status: "active", deadline: null, updated_at: "2026-12-01T12:00:00Z" };
const GOOD = { data: [row], status: 200, error: null };
const EMPTY = { data: [], status: 200, error: null };
const REFUSED = { data: null, status: 403, error: { code: "42501", message: "permission denied" } };
const STEP_UP = { data: null, status: 403, error: { code: "42501", message: "step-up required" } };
const DROPPED = { data: null, status: 0, error: { code: "", message: "TypeError: Failed to fetch" } };
const signedIn = { data: { session: { user: { id: "s1" } } }, error: null };
const unanswered = { data: { session: null }, error: Object.assign(new Error("Failed to fetch"), { name: "AuthRetryableFetchError", status: 0 }) };
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });

const answers = (data) => {
  const chain = new Proxy({}, { get: (_target, key) => (key === "then" ? (resolve, reject) => Promise.resolve({ data, error: null }).then(resolve, reject) : () => chain) });
  return chain;
};

// One server for both desks. `reads` answers one desk read after the other, the
// last one again and again; `sessions` what the client says about the sign-in.
function server(reads) {
  const next = () => (reads.length > 1 ? reads.shift() : reads[0]);
  const state = { sessions: [], answer: null };
  const client = {
    auth: { getSession: async () => state.sessions.shift() ?? signedIn },
    from: (table) => {
      if (table === "member_profiles") return answers([{ id: "m1", full_name: "Renata Cole", initials: "RC" }]);
      if (table !== "member_cases") return answers([]);
      let status = null;
      const chain = new Proxy({}, { get: (_target, key) => {
        if (key === "then") return (resolve, reject) => state.answer.then((answer) => (answer.error || status === "active" ? answer : EMPTY)).then(resolve, reject);
        return (name, value) => { if (key === "eq" && name === "status") status = value; return chain; };
      } });
      return chain;
    },
    rpc: async (name) => (name === "list_coordinator_cases" ? next() : { data: name === "get_coordinator_kpis" ? {} : [], error: null }),
  };
  return {
    state,
    steward: { loadDesk: vi.fn((options) => { state.answer = Promise.resolve(next()); return loadStewardDesk(client, options); }), addStewardCaseNote: vi.fn() },
    coordinator: { loadDesk: vi.fn((options) => loadCoordinatorDesk(client, "en", options)), loadCases: vi.fn((options) => loadCoordinatorCases(client, options)), updateCase: vi.fn(), addCaseNote: vi.fn(), logCaseContact: vi.fn(), recordCaseOutcome: vi.fn() },
  };
}
const DESKS = [
  ["the committee member desk", "steward", "/m/steward/caseload", (desk) => <StewardView data={{ member: { id: "s1", initials: "SO" }, roles: ["steward"] }} api={desk.steward} onNotice={() => {}} />],
  ["the coordinator's desk", "coordinator", "/m/coordinator/cases/queue", (desk) => <WorkspacePages view="coordinator" hat="coordinator" location="/m/coordinator/cases/queue" navigate={vi.fn()}><CoordinatorView data={fallbackData} api={desk.coordinator} /></WorkspacePages>],
];

afterEach(() => { cleanup(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });

describe.each(["en", "es"].flatMap((lang) => DESKS.map((desk) => [lang, ...desk])))("%s: %s", (lang, _name, kind, path, view) => {
  let keeper;
  function App({ children }) { keeper = useKeeper("one"); return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>; }
  const box = () => (kind === "steward" ? document.querySelector('textarea[name="note"]')
    : document.querySelector('[data-kept="case:c1:coordinatorNote"] textarea'));
  const opener = () => document.querySelector(".ug-case") ?? screen.queryAllByRole("button", { name: kind === "steward" ? /Shift change/ : /Renata Cole G-2418/ })[0];
  async function open() {
    await waitFor(() => expect(box() ?? opener()).toBeTruthy(), { timeout: 4000 });
    if (!box()) fireEvent.click(opener());
    await waitFor(() => expect(box()).not.toBeNull(), { timeout: 4000 });
    return box();
  }
  // Type, leave, come back to `kinds`, leave again, come back to a good desk.
  async function visits(second, prepare = () => {}) {
    window.history.replaceState({}, "", path);
    const desk = server([GOOD, second, GOOD]);
    const shown = view(desk);
    const page = render(<App>{shown}</App>);
    fireEvent.change(await open(), { target: { value: NOTE } });
    await settle();
    page.rerender(<App><p>Messages</p></App>);
    expect(keeper.labels()).toHaveLength(1);
    prepare(desk.state);
    page.rerender(<App>{shown}</App>);
    await waitFor(() => expect(desk[kind].loadDesk).toHaveBeenCalledTimes(2));
    await settle();
    const closed = box() === null;
    const failureLine = document.body.textContent.includes(catalogue[lang]["steward.deskLoadFailed"]);
    page.rerender(<App><p>Messages</p></App>);
    page.rerender(<App>{shown}</App>);
    const field = await open();
    return { closed, field, failureLine };
  }

  it("a refused read leaves nothing typed for the same person who tries again", async () => {
    const { closed, field, failureLine } = await visits(REFUSED);
    expect(closed).toBe(true);
    // Only the caseload was refused inside an answer that came: no word that the desk did not load.
    if (kind === "steward") expect(failureLine).toBe(false);
    expect(field).toHaveValue("");
    expect(keeper.labels()).toEqual([]);
  });
  it("a read that only failed keeps the words", async () => {
    expect((await visits(DROPPED)).field).toHaveValue(NOTE);
  });
  it.each([["during", [signedIn, unanswered]], ["before", [unanswered, signedIn]]])("a refusal keeps the words when the renewal found no network %s the read", async (_when, sessions) => {
    expect((await visits(REFUSED, (state) => { state.sessions = sessions; })).field).toHaveValue(NOTE);
  });

  const later = () => { let done; const promise = new Promise((resolve) => { done = resolve; }); return { promise, done }; };
  // Read 1 is slow; the page is left and opened again; read 2 is allowed; words
  // are typed; then read 1 is refused. One more read decides.
  async function olderRefusal(last) {
    window.history.replaceState({}, "", path);
    const slow = later();
    const desk = server([slow.promise, GOOD, last, GOOD]);
    const shown = view(desk);
    const page = render(<App>{shown}</App>);
    await waitFor(() => expect(desk[kind].loadDesk).toHaveBeenCalledTimes(1));
    page.rerender(<App><p>Messages</p></App>);
    page.rerender(<App>{shown}</App>);
    fireEvent.change(await open(), { target: { value: NOTE } });
    await act(async () => { slow.done(REFUSED); });
    await waitFor(() => expect(desk[kind].loadDesk).toHaveBeenCalledTimes(3));
    await settle();
    return () => { page.rerender(<App><p>Messages</p></App>); page.rerender(<App>{shown}</App>); };
  }
  it("a refusal older than an allowed read leaves the words when the next read is allowed", async () => {
    await olderRefusal(GOOD);
    expect(box()).toHaveValue(NOTE);
  });
  it("and drops them when the next read is refused", async () => {
    const again = await olderRefusal(REFUSED);
    expect(box()).toBeNull();
    expect(keeper.labels()).toEqual([]);
    again();
    expect(await open()).toHaveValue("");
  });
  it("a refusal that answers after the page was left leaves nothing typed", async () => {
    window.history.replaceState({}, "", path);
    const slow = later();
    const desk = server([GOOD, slow.promise, GOOD]);
    const shown = view(desk);
    const page = render(<App>{shown}</App>);
    fireEvent.change(await open(), { target: { value: NOTE } });
    page.rerender(<App><p>Messages</p></App>);
    page.rerender(<App>{shown}</App>);
    await waitFor(() => expect(desk[kind].loadDesk).toHaveBeenCalledTimes(2));
    page.rerender(<App><p>Messages</p></App>);
    await act(async () => { slow.done(REFUSED); });
    await settle();
    expect(keeper.labels()).toEqual([]);
    page.rerender(<App>{shown}</App>);
    expect(await open()).toHaveValue("");
  });

  // My work opens the person's own case under a staff hat, over the same keeper.
  it("a refused desk leaves what is typed on the person's own issue", async () => {
    window.history.replaceState({}, "", path);
    const report = { id: "r1", status: "submitted", management_person: "Pat", adverse_action: "Hours cut" };
    const caseworkApi = { loadRetaliationReports: async () => [report], submitRetaliationReport: vi.fn(), withdrawRetaliationReport: vi.fn() };
    const mine = { id: "own-1", reference: "GR-OWN", title: "My schedule", type: "Scheduling", status: "active", step: "Step 1", deadlineValue: "2027-03-01", updates: [], files: [] };
    const own = <CasesView data={{ member: { id: "s1", organizationId: "o1", chapterId: "ch", membershipStatus: "active" }, cases: [mine] }} caseworkApi={caseworkApi} onUpdateCase={vi.fn()} onAddCaseUpdate={vi.fn()} />;
    const WORDS = { "input[name=deadline]": "2027-04-02", "textarea[name=update]": "My note", "textarea[name=adverseAction]": "What was done to me", "input[name=reason]": "Settled" };
    const show = async () => { if (!screen.queryByRole("dialog")) fireEvent.click(screen.getAllByRole("button", { name: /My schedule/ })[0]); await settle(); };
    const page = render(<App>{own}</App>);
    await show();
    for (const [field, value] of Object.entries(WORDS)) fireEvent.change(document.querySelector(field), { target: { value } });
    await settle();
    const desk = server([REFUSED]);
    page.rerender(<App>{view(desk)}</App>);
    await waitFor(() => expect(desk[kind].loadDesk).toHaveBeenCalled());
    await settle();
    expect(keeper.labels()).toHaveLength(4);
    page.rerender(<App>{own}</App>);
    await show();
    for (const [field, value] of Object.entries(WORDS)) expect(document.querySelector(field)).toHaveValue(value);
  });
});

// #16747: the notice asks for a reload, so it offers one, for a refused caseload
// and for one that got no answer.
it.each(["en", "es"].flatMap((lang) => [[lang, "was refused", REFUSED], [lang, "got no answer", DROPPED]]))("%s: the committee member desk's caseload notice offers another read when the caseload %s", async (lang, _what, first) => {
  const say = (key) => catalogue[lang][key];
  window.history.replaceState({}, "", "/m/steward/caseload");
  const desk = server([first, GOOD]);
  render(<LanguageProvider lang={lang}>{DESKS[0][3](desk)}</LanguageProvider>);
  const notice = (await screen.findByText(say("steward.caseloadUnavailable"), { exact: false })).closest(".cwk-empty");
  expect(document.body.textContent).not.toContain(say("steward.deskLoadFailed"));
  const again = within(notice).getByRole("button", { name: say("steward.tryAgain") });
  again.focus();
  fireEvent.click(again);
  // A browser takes focus from a section that is hidden while the case list's code loads.
  again.blur();
  expect(await screen.findByRole("button", { name: /Shift change/ })).toBeInTheDocument();
  // The button left with the notice: focus is on the section's name (standard 2.4).
  expect(document.activeElement).toHaveTextContent(new RegExp(`^${say("steward.caseloadTitle")}$`));
  expect(desk.steward.loadDesk).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(say("steward.caseloadUnavailable"), { exact: false })).toBeNull();
});
