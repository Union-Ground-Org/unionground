// Text typed into a form comes back after a menu press, and is asked about
// before a change of hat or chapter and a Sign out: the real App and the real
// forms over a local database double (src/lib/keptDrafts.jsx).
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { writeActingHat } from "../src/lib/actingHat.js";
import { t } from "../src/lib/i18n.js";
import { signOutSafely } from "../src/lib/sessionManagement.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  const harness = createMemberBackendHarness();
  const roles = ["steward", "advisor"];
  harness.memberships = selected => [["a", "Alder Chapter"], ["b", "Birch Chapter"]].map(([id, name]) => ({
    chapterId: id, organizationId: "org", name, selected: id === selected, roles, organizationRoles: ["advisor"] }));
  const originalRpc = harness.client.rpc;
  harness.client.rpc = async (name, args) => {
    if (name === "get_group_time_zones") return { data: { released: false }, error: null };
    if (name === "get_admin_events") return { data: [], error: null };
    if (name === "list_member_event_drafts") return { data: [], error: null };
    if (name === "list_archived_member_event_drafts") return { data: { rows: [], nextCursor: null }, error: null };
    if ((name === "create_member_event" || name === "create_member_event_model" || name === "save_member_event_draft" || name === "update_member_event" || name === "update_member_event_model") && harness.state.eventSave) {
      return harness.state.eventSave(name, args);
    }
    if (name === "get_member_invitations") {
      const chapter = { id: harness.state.chapter, name: "Alder Chapter", timezone: "America/New_York", grantableRoles: ["steward", "coordinator", "advisor"], grantsAccess: false };
      return { data: { chapter, chapters: [chapter], items: [] }, error: null };
    }
    if (name !== "switch_my_chapter") return originalRpc(name, args);
    harness.state.switchCalls.push(args.p_chapter_id);
    harness.state.chapter = args.p_chapter_id;
    harness.state.rows["rpc:get_my_chapter_memberships"] = harness.memberships(args.p_chapter_id);
    return { data: { chapterId: args.p_chapter_id }, error: null };
  };
  return harness;
});
vi.mock("../src/lib/supabase.js", async original => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true, appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));
vi.mock("../src/lib/sessionManagement.js", async original => ({ ...await original(), signOutSafely: vi.fn(async () => {}) }));
vi.mock("../src/lib/memberSessionLoader.js", async original => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(client, user, options) {
    let loader;
    const scoped = backend.scopedClient(user, () => loader);
    const from = scoped.from;
    scoped.from = table => {
      if (table !== "member_profiles") return from(table);
      const profile = { id: user.id, first_name: "Robin", full_name: "Robin Model", language: backend.state.lang, chapter_id: backend.state.chapter };
      const query = new Proxy({}, { get: (_target, key) => key === "then"
        ? (resolve, reject) => Promise.resolve({ data: profile, error: null }).then(resolve, reject) : () => query });
      return query;
    };
    loader = implementation.createMemberSessionLoader(scoped, user, { ...options, concurrency: 8 });
    backend.state.loader = loader;
    return loader;
  } };
});
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 5; i += 1) await act(pause); };
const question = () => screen.queryByRole("dialog", { name: /^Discard unsaved changes to / });
const reply = async name => { fireEvent.click(within(question()).getByRole("button", { name })); await settle(); };

beforeEach(() => {
  vi.stubEnv("MODE", "kept-drafts-model");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  const desktop = query => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  vi.stubGlobal("matchMedia", desktop);
  window.matchMedia = desktop;
  localStorage.clear(); sessionStorage.clear(); window.scrollTo = vi.fn();
  signOutSafely.mockClear();
  Object.assign(backend.state, {
    session: { user: backend.user("robin"), access_token: "model-token" }, chapter: "a", lang: "en", eventSave: null, switchCalls: [], loader: null, pending: [], operations: [],
    hold: false, holdResource: null, fail: null, errors: null, subscribers: [], namedSubscribers: {}, feeds: [], liveSequences: new Map(),
    rows: {
      "table:member_roles": [{ role: "steward" }, { role: "advisor" }],
      "table:chapters": [{ id: "a", name: "Alder Chapter" }, { id: "b", name: "Birch Chapter" }],
      "rpc:get_my_chapter_memberships": backend.memberships("a"),
      "rpc:get_member_organization_configuration": { regionalFormats: { country: "US" }, switches: {} },
      "rpc:list_my_sessions": [{ handle: "this", current: true, deviceLabel: "computer", browserLabel: "chrome", lastActiveAt: "2026-12-24T05:00:00Z" }],
      "table:member_guide_threads": [], "table:member_guide_messages": [],
    },
  });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });


// The app's own move to another page, as a menu line makes it.
const go = async path => {
  await act(async () => { window.history.pushState({}, "", path); window.dispatchEvent(new PopStateEvent("popstate", { state: {} })); await pause(); });
  await settle();
};
async function open(hat, path) {
  writeActingHat("robin", hat);
  window.history.replaceState({}, "", path);
  render(<App />);
  await waitFor(() => expect(document.querySelector(".desktop-rail")).not.toBeNull(), { timeout: 8000 });
  await settle();
}
const type = (label, value) => fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value } });
const press = async name => { fireEvent.click(await screen.findByRole("button", { name }, { timeout: 5000 })); await settle(); };
const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, window.history.state]);
const anywhere = text => document.body.innerHTML.includes(text) || [...document.querySelectorAll("input, textarea")].some(node => node.value.includes(text));

const FORMS = [
  { form: "New meeting", hat: "steward", path: "/m/events-desk",
    fill: async () => { await press(/New meeting/); type(/^Title/, "Night shift meeting"); type(/^Summary/, "Two weeks of notice"); },
    shows: async () => { await waitFor(() => expect(screen.getByRole("textbox", { name: /^Title/ })).toHaveValue("Night shift meeting"), { timeout: 5000 }); expect(screen.getByRole("textbox", { name: /^Summary/ })).toHaveValue("Two weeks of notice"); },
    names: "“Night shift meeting”", words: "Night shift meeting" },
  { form: "Invite people", hat: "advisor", path: "/m/advisor/invite",
    fill: async () => { await screen.findByRole("textbox", { name: "Full name" }, { timeout: 8000 }); type("Full name", "Casey Rivera"); type("Email address", "casey@example.test"); },
    shows: async () => { await waitFor(() => expect(screen.getByRole("textbox", { name: "Full name" })).toHaveValue("Casey Rivera"), { timeout: 8000 }); expect(screen.getByRole("textbox", { name: "Email address" })).toHaveValue("casey@example.test"); },
    names: "your invitation", words: "Casey Rivera" },
  { form: "Broadcast", hat: "steward", path: "/m/steward/broadcasts",
    fill: async () => { await screen.findByRole("textbox", { name: "Title" }, { timeout: 8000 }); type("Title", "Notice of shifts"); type("Update", "Bring your schedule"); },
    shows: async () => { await waitFor(() => expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Notice of shifts"), { timeout: 8000 }); expect(screen.getByRole("textbox", { name: "Update" })).toHaveValue("Bring your schedule"); },
    names: "“Notice of shifts”", words: "Notice of shifts" },
];

describe.each(FORMS)("$form", ({ hat, path, fill, shows, names, words }) => {
  it("comes back after a menu press, with no question and nothing in the browser's storage", async () => {
    await open(hat, path);
    await fill();
    await go("/m/messages");
    expect(question()).toBeNull();
    expect(anywhere(words)).toBe(false);
    expect(stored()).not.toContain(words);
    await go(path);
    await shows();
  }, 30000);

  it("is named in the question before a campaign change, stays on Cancel and is gone in the new campaign", async () => {
    await open(hat, path);
    await fill();
    await go("/m/messages");
    const change = async () => {
      fireEvent.click(document.getElementById("chapter-flyout-trigger"));
      const flyout = await screen.findByRole("navigation", { name: /Campaigns/i });
      fireEvent.click(await within(flyout).findByRole("button", { name: /^Open Birch/ }));
      await settle();
    };
    await change();
    expect(question()).toHaveAccessibleName(`Discard unsaved changes to ${names}?`);
    await reply("Cancel");
    expect(backend.state.chapter).toBe("a");
    await go(path);
    await shows();
    await change();
    await reply("Discard changes");
    await waitFor(() => expect(backend.state.chapter).toBe("b"));
    await settle();
    await go(path);
    expect(anywhere(words)).toBe(false);
  }, 30000);

  it("comes back in the other site view and in this one again, without a question", async () => {
    await open(hat, path);
    await fill();
    await go("/m/settings");
    await press("Try the new view");
    await waitFor(() => expect(document.querySelector(".ug-ftr-switch")).not.toBeNull(), { timeout: 8000 });
    expect(question()).toBeNull();
    await go(path);
    await shows();
    // Now with the form on the screen: one view takes the place of the other at once.
    fireEvent.click(document.querySelector(".ug-ftr-switch"));
    await waitFor(() => expect(document.querySelector(".desktop-rail")).not.toBeNull(), { timeout: 8000 });
    expect(question()).toBeNull();
    await shows();
  }, 40000);

  it("is asked about before Sign out, and gone for the next person", async () => {
    await open(hat, path);
    await fill();
    await go("/m/messages");
    fireEvent.click(await screen.findByRole("button", { name: /Robin Model/ }));
    fireEvent.click(await waitFor(() => within(document.querySelector(".profile-account-menu")).getByRole("button", { name: /Sign out/ })));
    await settle();
    expect(question()).toHaveAccessibleName(`Discard unsaved changes to ${names}?`);
    await reply("Cancel");
    expect(signOutSafely).not.toHaveBeenCalled();
    backend.state.session = { user: backend.user("casey"), access_token: "other-token" };
    await act(async () => { backend.state.auth("SIGNED_IN", backend.state.session); await pause(); });
    await settle();
    await go(path);
    expect(anywhere(words)).toBe(false);
  }, 30000);
});

it("asks one question, naming every form, before a change of hat", async () => {
  await open("steward", FORMS[0].path);
  await FORMS[0].fill();
  await go(FORMS[2].path);
  await FORMS[2].fill();
  await go("/m/messages");
  const change = async () => {
    fireEvent.click(await screen.findByRole("button", { name: /Working as/ }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Advisor/ }).catch(() => screen.getByRole("menuitem", { name: /Advisor/ })));
    await settle();
  };
  await change();
  expect(question()).toHaveAccessibleName("Discard unsaved changes to “Night shift meeting” and “Notice of shifts”?");
  await reply("Cancel");
  await go(FORMS[0].path);
  await FORMS[0].shows();
  await change();
  await reply("Discard changes");
  await waitFor(() => expect(screen.queryByRole("button", { name: /Working as Advisor/ })).not.toBeNull());
  await go("/m/events-desk");
  expect(anywhere("Night shift meeting")).toBe(false);
}, 30000);

// Opening a desk's page puts its hat on by itself, which ends the Member's words.
it("marks Back to a held desk as a change of hat for a Member, and a page of the same hat not", async () => {
  await open("member", "/m/messages");
  const moves = [];
  const watch = event => { moves.push([window.location.pathname, event.detail.scopeChange]); event.preventDefault(); };
  window.addEventListener("sg:before-navigate", watch);
  try {
    await go("/m/steward");
    await go("/m/settings");
  } finally { window.removeEventListener("sg:before-navigate", watch); }
  expect(moves).toEqual([["/m/steward", true], ["/m/settings", false]]);
  await go("/m/steward");
  await waitFor(() => expect(screen.queryByRole("button", { name: /Working as Committee/ })).not.toBeNull());
  window.addEventListener("sg:before-navigate", watch);
  try { await go("/m/steward/broadcasts"); } finally { window.removeEventListener("sg:before-navigate", watch); }
  expect(moves.at(-1)).toEqual(["/m/steward/broadcasts", false]);
}, 30000);

// UX-UNIONGROUND-WORDS-FOR-A-DELETED-TASK-OR-EVENT-STILL-ASK-20261224: the Tasks
// page reads the task itself before it calls the words' task gone.
// The board listens only while it is on the screen. What was deleted while it was
// closed, it reads when its topic is live again; what is deleted later, it hears.
it.each(["while the board was closed", "after coming back"])("shows a comment on a task that was deleted %s once, and then changes the hat without a question", async (when) => {
  const id = "11111111-2222-4333-8444-555555555555";
  backend.state.rows["table:chapter_tasks"] = [{ id, title: "Call the night shift", description: "", status: "to_do", priority: "normal", workstream: "General", chapter_id: "a", created_by: "robin", assignee_id: "robin", order_index: 0, created_at: "2026-12-20T12:00:00Z", updated_at: "2026-12-20T12:00:00Z" }];
  await open("steward", "/m/tasks/list");
  fireEvent.click((await screen.findAllByText("Call the night shift", {}, { timeout: 8000 }))[0]);
  await settle();
  const comment = () => screen.queryByPlaceholderText("Add a task-specific update…");
  if (!comment()) { fireEvent.click(await screen.findByRole("button", { name: /^Comments/ })); await settle(); }
  fireEvent.change(comment(), { target: { value: "Rae cannot come on Friday" } });
  await go("/m/messages");
  if (when === "after coming back") await go("/m/tasks/list");
  // Deleting stamps the row, and the board's reads no longer return it.
  const record = { ...backend.state.rows["table:chapter_tasks"][0], deleted_at: "2026-12-24T12:00:00Z", updated_at: "2026-12-24T12:00:00Z" };
  backend.state.rows["table:chapter_tasks"] = [];
  if (when === "after coming back") {
    const feed = backend.state.feeds.findLast(({ name, filter }) => name === "chapter-tasks:a" && filter.event === "UPDATE");
    await act(async () => { feed.callback({ payload: { table: "chapter_tasks", operation: "UPDATE", record } }); await pause(); });
  } else {
    await go("/m/tasks/list");
    await act(async () => { backend.state.namedSubscribers["chapter-tasks:a"]("SUBSCRIBED"); await pause(); });
  }
  await settle();
  const shown = await screen.findByRole("group", { name: "your comment on “Call the night shift”" }, { timeout: 8000 });
  expect(shown).toHaveTextContent("Rae cannot come on Friday");
  fireEvent.click(await screen.findByRole("button", { name: /Working as/ }));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: /Advisor/ }).catch(() => screen.getByRole("menuitem", { name: /Advisor/ })));
  await settle();
  expect(question()).toBeNull();
  await waitFor(() => expect(screen.queryByRole("button", { name: /Working as Advisor/ })).not.toBeNull());
  expect(anywhere("Rae cannot come on Friday")).toBe(false);
}, 30000);

describe("Events save refused while a campaign switch waits (#15831)", () => {
  const deferred = () => { let done; const promise = new Promise((resolve) => { done = resolve; }); return { promise, done }; };
  const localizedQuestion = (lang) => screen.queryByRole("dialog", { name: new RegExp(`^${t(lang, "leave.title", { list: "SPLIT" }).split("SPLIT")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });

  it.each(["en", "es"])("offers one polite, named discard when the event comes back (%s)", async (lang) => {
    backend.state.lang = lang;
    const path = "/m/events-desk";
    await open("steward", path);
    await press(t(lang, "admin.newEvent"));
    const title = () => screen.getByLabelText(new RegExp(`^${t(lang, "admin.fieldTitle")}`));
    fireEvent.change(title(), { target: { value: "Night shift rally" } });
    await go("/m/messages");
    await go(path);
    expect(title()).toHaveValue("Night shift rally");
    const notice = await screen.findByText(t(lang, "leave.restored"));
    const status = notice.closest('[role="status"]');
    expect(status).not.toBeNull();
    fireEvent.click(within(status).getByRole("button", { name: t(lang, "leave.discardText") }));
    expect(localizedQuestion(lang)).toHaveAccessibleName(/Night shift rally/);
    fireEvent.click(within(localizedQuestion(lang)).getByRole("button", { name: t(lang, "leave.discard") }));
    await settle();
    expect(anywhere("Night shift rally")).toBe(false);
    expect(screen.queryByText(t(lang, "leave.restored"))).toBeNull();
    expect(document.getElementById("main-content")).toHaveFocus();
    await go("/m/messages");
    await go(path);
    expect(anywhere("Night shift rally")).toBe(false);
  }, 30000);

  async function switchChapterWithKeyboard(lang) {
    const trigger = document.getElementById("chapter-flyout-trigger");
    trigger.focus();
    fireEvent.click(trigger);
    const flyout = await screen.findByRole("navigation", { name: t(lang, "chapterRail.landmark") });
    const choice = await within(flyout).findByRole("button", { name: new RegExp(`^${t(lang, "chapterRail.open", { name: "Birch Chapter" })}`) });
    choice.focus();
    expect(choice).toHaveFocus();
    fireEvent.keyDown(choice, { key: "Enter" });
    fireEvent.click(choice);
    await settle();
  }

  it.each(["en", "es"])("stops the chapter switch, keeps the Events desk open with typed words and shows the refusal error on Create meeting (%s)", async (lang) => {
    backend.state.lang = lang;
    const pending = deferred();
    backend.state.eventSave = vi.fn(() => pending.promise);
    await open("steward", "/m/events-desk");
    await press(t(lang, "admin.newEvent"));
    const titleInput = screen.getByLabelText(new RegExp(`^${t(lang, "admin.fieldTitle")}`));
    fireEvent.change(titleInput, { target: { value: "Night shift rally" } });
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t(lang, "admin.fieldStarts")}`)), { target: { value: "2099-11-18T18:00" } });
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t(lang, "admin.fieldLocation")}`)), { target: { value: "Union hall" } });
    fireEvent.change(screen.getByLabelText(new RegExp(`^${t(lang, "admin.fieldSummary")}`)), { target: { value: "Two weeks of notice" } });
    fireEvent.submit(titleInput.closest("form"));
    await waitFor(() => expect(backend.state.eventSave).toHaveBeenCalledTimes(1));

    await switchChapterWithKeyboard(lang);
    expect(localizedQuestion(lang)).toBeNull();
    expect(backend.state.switchCalls).toEqual([]);
    expect(screen.getByLabelText(new RegExp(`^${t(lang, "admin.fieldTitle")}`))).toHaveValue("Night shift rally");

    await act(async () => { pending.done({ data: null, error: { code: "22023", message: "event id already exists" } }); });
    await settle();

    expect(backend.state.chapter).toBe("a");
    expect(backend.state.switchCalls).toEqual([]);
    expect(screen.getByLabelText(new RegExp(`^${t(lang, "admin.fieldTitle")}`))).toHaveValue("Night shift rally");
    expect(screen.getByLabelText(new RegExp(`^${t(lang, "admin.fieldSummary")}`))).toHaveValue("Two weeks of notice");
    expect(screen.getByRole("alert")).toHaveTextContent(t(lang, "admin.eventIdTaken"));
    expect(document.body).not.toHaveTextContent(t(lang, "chapterRail.switchRefused"));
    await waitFor(() => expect(document.getElementById("chapter-flyout-trigger")).toHaveFocus());

    // After the refusal, switching chapters again asks before dropping the typed event.
    await switchChapterWithKeyboard(lang);
    expect(localizedQuestion(lang)).toHaveAccessibleName(
      t(lang, "leave.title", { list: t(lang, "leave.quoted", { text: "Night shift rally" }) }),
    );
    fireEvent.click(within(localizedQuestion(lang)).getByRole("button", { name: t(lang, "admin.cancel") }));
    await settle();
    expect(backend.state.chapter).toBe("a");
    expect(screen.getByLabelText(new RegExp(`^${t(lang, "admin.fieldTitle")}`))).toHaveValue("Night shift rally");
  }, 30000);

  it("stops the switch on a refused staff-only draft save and switches once a retry succeeds", async () => {
    const first = deferred();
    const second = deferred();
    backend.state.eventSave = vi.fn().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    await open("steward", "/m/events-desk");
    await press(t("en", "admin.newEvent"));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Draft rally" } });
    fireEvent.change(screen.getByLabelText(/^Summary/), { target: { value: "Keep these words" } });
    fireEvent.click(await screen.findByRole("button", { name: t("en", "admin.saveDraft") }));
    await waitFor(() => expect(backend.state.eventSave).toHaveBeenCalledTimes(1));

    await switchChapterWithKeyboard("en");
    expect(question()).toBeNull();
    expect(backend.state.switchCalls).toEqual([]);

    await act(async () => { first.done({ data: null, error: { code: "22023", message: "too many event drafts" } }); });
    await settle();

    expect(backend.state.chapter).toBe("a");
    expect(backend.state.switchCalls).toEqual([]);
    expect(screen.getByLabelText(/^Title/)).toHaveValue("Draft rally");
    expect(screen.getByLabelText(/^Summary/)).toHaveValue("Keep these words");
    expect(screen.getByRole("alert")).toHaveTextContent(t("en", "admin.eventDraftLimitReached"));

    // Retry succeeds while switching chapters: switch completes without asking.
    fireEvent.click(await screen.findByRole("button", { name: t("en", "admin.saveDraft") }));
    await waitFor(() => expect(backend.state.eventSave).toHaveBeenCalledTimes(2));
    await switchChapterWithKeyboard("en");
    expect(question()).toBeNull();
    await act(async () => { second.done({ data: { id: "draft-1", title: "Draft rally" }, error: null }); });
    await waitFor(() => expect(backend.state.chapter).toBe("b"));
    expect(backend.state.switchCalls).toEqual(["b"]);
  }, 30000);

  it("stops the chapter switch even if the event save is refused while a leave question for another form is open", async () => {
    const pending = deferred();
    backend.state.eventSave = vi.fn(() => pending.promise);
    await open("steward", "/m/steward/broadcasts");
    await screen.findByRole("textbox", { name: "Title" }, { timeout: 8000 });
    type("Title", "Notice of shifts");
    type("Update", "Bring your schedule");
    await go("/m/events-desk");
    await press(t("en", "admin.newEvent"));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Night shift rally" } });
    fireEvent.click(await screen.findByRole("button", { name: t("en", "admin.saveDraft") }));
    await waitFor(() => expect(backend.state.eventSave).toHaveBeenCalledTimes(1));

    await switchChapterWithKeyboard("en");
    // Only the unsaved broadcast is named; the event save is being waited for.
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Notice of shifts”?");

    // Refusal lands while the leave dialog is still open.
    await act(async () => { pending.done({ data: null, error: { code: "22023", message: "too many event drafts" } }); });
    await settle();

    await reply("Discard changes");
    expect(backend.state.chapter).toBe("a");
    expect(backend.state.switchCalls).toEqual([]);
    expect(screen.getByLabelText(/^Title/)).toHaveValue("Night shift rally");
    expect(screen.getByRole("alert")).toHaveTextContent(t("en", "admin.eventDraftLimitReached"));

    // Next attempt names both unsaved forms.
    await switchChapterWithKeyboard("en");
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Notice of shifts” and “Night shift rally”?");
  }, 30000);

  it("stops the chapter switch and keeps the event draft when the person left Events for Messages before switching", async () => {
    const pending = deferred();
    backend.state.eventSave = vi.fn(() => pending.promise);
    await open("steward", "/m/events-desk");
    await press(t("en", "admin.newEvent"));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Night shift rally" } });
    fireEvent.click(await screen.findByRole("button", { name: t("en", "admin.saveDraft") }));
    await waitFor(() => expect(backend.state.eventSave).toHaveBeenCalledTimes(1));

    await go("/m/messages");
    await switchChapterWithKeyboard("en");
    expect(question()).toBeNull();
    expect(backend.state.switchCalls).toEqual([]);

    await act(async () => { pending.done({ data: null, error: { code: "42501", message: "permission denied" } }); });
    await settle();

    expect(backend.state.chapter).toBe("a");
    expect(backend.state.switchCalls).toEqual([]);
    await waitFor(() => expect(document.querySelector(".toast")).toHaveTextContent(t("en", "leave.notSavedAway", { name: "“Night shift rally”" })));

    await go("/m/events-desk");
    await waitFor(() => expect(screen.getByLabelText(/^Title/)).toHaveValue("Night shift rally"));
  }, 30000);

  it("stops the chapter switch and keeps the event with its refusal error at 320 px phone width", async () => {
    const phone = () => ({ matches: false, media: "", addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    vi.stubGlobal("matchMedia", phone);
    window.matchMedia = phone;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 320 });
    const pending = deferred();
    backend.state.eventSave = vi.fn(() => pending.promise);
    writeActingHat("robin", "steward");
    window.history.replaceState({}, "", "/m/events-desk");
    render(<App />);
    await press(t("en", "admin.newEvent"));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Phone rally" } });
    fireEvent.click(await screen.findByRole("button", { name: t("en", "admin.saveDraft") }));
    await waitFor(() => expect(backend.state.eventSave).toHaveBeenCalledTimes(1));

    // On phone width, open My campaign (/m/organize/organize) and switch via ChapterMembershipSwitch.
    await go("/m/organize/organize");
    fireEvent.click(await screen.findByRole("button", { name: /Birch Chapter/ }));
    await settle();
    expect(question()).toBeNull();
    expect(backend.state.switchCalls).toEqual([]);

    await act(async () => { pending.done({ data: null, error: { code: "42501", message: "permission denied" } }); });
    await settle();

    expect(backend.state.chapter).toBe("a");
    expect(backend.state.switchCalls).toEqual([]);
    await waitFor(() => expect(document.querySelector(".toast")).toHaveTextContent(t("en", "leave.notSavedAway", { name: "“Phone rally”" })));
    await go("/m/events-desk");
    await waitFor(() => expect(screen.getByLabelText(/^Title/)).toHaveValue("Phone rally"));
  }, 30000);
  it.each(["en", "es"])("asks before dropping words typed in the Events form while the chapter switch waited for its save (%s)", async (lang) => {
    backend.state.lang = lang;
    const pending = deferred();
    backend.state.eventSave = vi.fn(() => pending.promise);
    await open("steward", "/m/events-desk");
    await press(t(lang, "admin.newEvent"));
    const titleField = () => screen.getByLabelText(new RegExp(`^${t(lang, "admin.fieldTitle")}`));
    fireEvent.change(titleField(), { target: { value: "Draft rally" } });
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "admin.saveDraft") }));
    await waitFor(() => expect(backend.state.eventSave).toHaveBeenCalledTimes(1));

    await switchChapterWithKeyboard(lang);
    expect(localizedQuestion(lang)).toBeNull();
    expect(backend.state.switchCalls).toEqual([]);

    // User keeps editing the open form while the chapter switch waits.
    fireEvent.change(titleField(), { target: { value: "Draft rally at six" } });
    await act(async () => { pending.done({ data: { id: "draft-1", title: "Draft rally" }, error: null }); });
    await settle();

    // Must ask about the newly typed words instead of switching silently.
    expect(backend.state.chapter).toBe("a");
    expect(backend.state.switchCalls).toEqual([]);
    expect(localizedQuestion(lang)).toHaveAccessibleName(
      t(lang, "leave.title", { list: t(lang, "leave.quoted", { text: "Draft rally at six" }) }),
    );
    fireEvent.click(within(localizedQuestion(lang)).getByRole("button", { name: t(lang, "admin.cancel") }));
    await settle();
    expect(backend.state.chapter).toBe("a");
    expect(titleField()).toHaveValue("Draft rally at six");

    // Switching again and choosing Discard completes the switch.
    await switchChapterWithKeyboard(lang);
    fireEvent.click(within(localizedQuestion(lang)).getByRole("button", { name: t(lang, "leave.discard") }));
    await waitFor(() => expect(backend.state.chapter).toBe("b"));
  }, 30000);

  it("asks before dropping words typed on another page while the chapter switch waited, without double-asking pre-discarded forms", async () => {
    const first = deferred();
    backend.state.eventSave = vi.fn(() => first.promise);
    await open("steward", "/m/events-desk");
    await press(t("en", "admin.newEvent"));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Draft rally" } });
    fireEvent.click(await screen.findByRole("button", { name: t("en", "admin.saveDraft") }));
    await waitFor(() => expect(backend.state.eventSave).toHaveBeenCalledTimes(1));

    await switchChapterWithKeyboard("en");
    expect(question()).toBeNull();

    // Move to Broadcasts during the wait and type new text there.
    await go("/m/steward/broadcasts");
    await screen.findByRole("textbox", { name: "Title" }, { timeout: 8000 });
    type("Title", "Urgent shift update");
    await act(async () => { first.done({ data: { id: "draft-1", title: "Draft rally" }, error: null }); });
    await settle();

    expect(backend.state.chapter).toBe("a");
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Urgent shift update”?");
    await reply("Cancel");
    expect(backend.state.chapter).toBe("a");
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Urgent shift update");

    // Now start another event save with Broadcasts already unsaved: consenting
    // to discard Broadcasts before the wait must not ask a second time once
    // the event save succeeds with no new typing.
    const second = deferred();
    backend.state.eventSave = vi.fn(() => second.promise);
    await go("/m/events-desk");
    await press(t("en", "admin.newEvent"));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Second draft" } });
    fireEvent.click(await screen.findByRole("button", { name: t("en", "admin.saveDraft") }));
    await waitFor(() => expect(backend.state.eventSave).toHaveBeenCalledTimes(1));

    await switchChapterWithKeyboard("en");
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Urgent shift update”?");
    await reply("Discard changes");
    await act(async () => { second.done({ data: { id: "draft-2", title: "Second draft" }, error: null }); });
    await waitFor(() => expect(backend.state.chapter).toBe("b"));
    expect(question()).toBeNull();
  }, 30000);

  it("turns Create meeting into an edit of the created event when newer words are typed while it saves", async () => {
    const createPending = deferred();
    const calls = [];
    backend.state.eventSave = vi.fn((name, args) => {
      calls.push({ name, args });
      if (name === "create_member_event" || name === "create_member_event_model") return createPending.promise;
      return Promise.resolve({ data: { id: args.p_id, updated: true, version: 2 }, error: null });
    });
    await open("steward", "/m/events-desk");
    await press(t("en", "admin.newEvent"));
    const titleField = () => screen.getByLabelText(/^Title/);
    fireEvent.change(titleField(), { target: { value: "Night shift rally" } });
    fireEvent.change(screen.getByLabelText(/^Starts/), { target: { value: "2099-11-18T18:00" } });
    fireEvent.change(screen.getByLabelText(/^Location/), { target: { value: "Union hall" } });
    fireEvent.change(screen.getByLabelText(/^Summary/), { target: { value: "Two weeks of notice" } });
    fireEvent.submit(titleField().closest("form"));
    await waitFor(() => expect(calls).toHaveLength(1));

    await switchChapterWithKeyboard("en");
    expect(question()).toBeNull();

    // Edit the title while Create event is still in flight.
    fireEvent.change(titleField(), { target: { value: "Night shift rally at six" } });
    await act(async () => { createPending.done({ data: { id: "night-shift-rally", created: true }, error: null }); });
    await settle();

    // Switch asks about the newer words; cancelling keeps the form open as an edit.
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Night shift rally at six”?");
    await reply("Cancel");
    expect(backend.state.chapter).toBe("a");
    expect(titleField()).toHaveValue("Night shift rally at six");
    // Web name field is only in create mode; saving again updates the created event.
    expect(screen.queryByLabelText(/^Web name/)).toBeNull();
    fireEvent.submit(titleField().closest("form"));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].name).toMatch(/^update_member_event/);
    expect(calls[1].args.p_id).toBe("night-shift-rally");
    expect(calls[1].args.p_title).toBe("Night shift rally at six");
    expect(calls[1].args.p_expected_version).toBe(1);
  }, 30000);
});
