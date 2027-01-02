// #15812: a reply or a case note being typed survives a background refresh in
// which the conversation read gets no answer. The real App, session loader and
// pages run here; the conversation tables answer through the real Supabase
// client over an in-process server, and only the desks' own reads are doubles.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { applyDeviceParityState, clearDeviceParityState } from "../src/lib/deviceParity.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { backend as offlineBackend } from "./fixtures/memberConversationPages.js";
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";

const model = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return { backend: createMemberBackendHarness(), live: null, stewardApi: null, coordinatorApi: null };
});
const LIVE = ["member_conversations", "member_conversation_summaries", "member_messages"];
const originalFrom = model.backend.client.from;
vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true, appAuthStorageUnavailable: false,
  appSupabase: model.backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(model.backend.client),
}));
vi.mock("../src/lib/memberSessionLoader.js", async (original) => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(...args) {
    let loader;
    const scoped = model.backend.scopedClient(args[1], () => loader);
    const client = { ...scoped, from: (table) => (LIVE.includes(table) ? model.live.client.from(table) : scoped.from(table)) };
    loader = implementation.createMemberSessionLoader(client, args[1], { ...args[2], concurrency: 8 });
    model.backend.state.loader = loader;
    return loader;
  } };
});
vi.mock("../src/views/StewardView.jsx", async (original) => {
  const actual = await original();
  return { ...actual, StewardView: (props) => <actual.StewardView {...props} api={model.stewardApi} /> };
});
vi.mock("../src/views/CoordinatorView.jsx", async (original) => {
  const actual = await original();
  return { ...actual, CoordinatorView: (props) => <actual.CoordinatorView {...props} api={model.coordinatorApi} /> };
});

const WAIT = { timeout: 15000 };
const NOTE = "Hi, checking in. Did the days come through on your pay stub?";
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const failConversations = () => model.live.setIntercept((call) => (call.table === "member_conversations"
  ? reply(500, { code: "XX000", message: "server trouble" }) : null));
const refuseConversations = () => model.live.setIntercept((call) => (call.table === "member_conversations"
  ? reply(403, { code: "42501", message: "refused" }) : null));
// What the 30 second timer, a focused window and a returning network all do.
const readAgain = () => act(async () => { window.dispatchEvent(new Event("focus")); await new Promise((done) => setTimeout(done, 0)); });

const CASE = { id: "t-case-1", subjectUserId: "t-member-1", memberName: "Test Member A", memberInitials: "TA", reference: "GR-T1", title: "Schedule change",
  caseType: "Scheduling", articles: "Art. 7", step: "Step 1", status: "active", deadline: "2099-01-04", updates: [], updatesTotal: 0, review: null };
const stewardDesk = () => ({ ...structuredClone(fallbackData.stewardDesk), caseload: [structuredClone(CASE)],
  threads: [{ id: "thread-1", memberName: "Renata Cole", memberInitials: "RC", preview: "They mandated me again.", updatedAt: "2026-12-01T09:00:00Z", awaitingReply: true,
    messages: [{ id: "m-1", sender_kind: "member", sender_name: "Renata Cole", body: "They mandated me again.", created_at: "2026-12-01T09:00:00Z" }] }],
  threadsCursor: null, threadsTotal: 1 });

function signIn({ role = "member", lang = "en", path }) {
  model.live = offlineBackend(2, { userId: "model-a" });
  const staff = role !== "member";
  model.backend.state.profiles = { "model-a": { id: "model-a", full_name: "Model Person", first_name: "Model", initials: "MP", language: lang, chapter_id: "chapter-model" } };
  Object.assign(model.backend.state.rows, {
    "table:member_roles": staff ? [{ role }] : [],
    "rpc:get_my_chapter_memberships": [{ chapterId: "chapter-model", organizationId: "org-model", selected: true, status: "active",
      roles: staff ? [role] : [], organizationRoles: [], chapterRoles: staff ? [role] : [] }],
  });
  applyDeviceParityState("app.selectedStaffHat", role);
  window.history.replaceState({}, "", path);
  render(<App />);
}

beforeEach(() => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Global network disabled"); }));
  vi.stubGlobal("matchMedia", (query) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.scrollTo = vi.fn(); localStorage.clear(); sessionStorage.clear(); clearDeviceParityState();
  Object.assign(model.backend.state, { session: { user: model.backend.user("model-a"), access_token: "model-token" },
    loader: null, pending: [], operations: [], hold: false, holdResource: null, fail: null, errors: {}, subscribers: [], namedSubscribers: {}, rows: {} });
  model.backend.client.from = (table) => (LIVE.includes(table) ? model.live.client.from(table) : originalFrom(table));
  model.stewardApi = { loadDesk: vi.fn(async () => stewardDesk()), loadThreadMessages: vi.fn(async () => ({ messages: stewardDesk().threads[0].messages, earlierCursor: null, total: 1 })),
    reply: vi.fn(), addStewardCaseNote: vi.fn(), listScheduled: vi.fn(async () => []), listContactNotes: vi.fn(async () => []) };
  model.coordinatorApi = { loadDesk: vi.fn(async () => structuredClone(fallbackData.coordinatorDesk)), updateCase: vi.fn(), addCaseNote: vi.fn(), logCaseContact: vi.fn(), recordCaseOutcome: vi.fn() };
});
afterEach(() => {
  model.backend.state.loader?.dispose(); model.live?.loader.dispose(); model.backend.client.from = originalFrom;
  cleanup(); clearDeviceParityState(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

// Types into the field, lets one refresh fail, and expects the same field with
// its text, focus and scroll place under the notice until a good read.
async function survivesOneFailedRefresh(field, lang, refresh = readAgain) {
  const copy = catalogue[lang];
  field.focus();
  fireEvent.change(field, { target: { value: NOTE } });
  const frame = field.closest('[role="dialog"]') ?? field.parentElement;
  frame.scrollTop = 40;
  const same = () => {
    expect(field.isConnected).toBe(true);
    expect(field).toHaveValue(NOTE);
    expect(document.activeElement).toBe(field);
    expect(frame.scrollTop).toBe(40);
    expect(screen.queryByText(copy["app.viewLoadFailedTitle"])).not.toBeInTheDocument();
  };
  expect(screen.queryByText(copy["toast.reloadFailed"])).not.toBeInTheDocument();
  failConversations();
  await refresh();
  const notice = await screen.findByText(copy["toast.reloadFailed"], {}, WAIT);
  expect(notice.closest('[role="alert"]')).not.toBeNull();
  expect(within(notice.parentElement).getByText(copy["app.tryAgain"])).toBeInTheDocument();
  // #15989: seen and read in the window that is open, not behind its shade.
  const openWindow = field.closest('[role="dialog"][aria-modal="true"]');
  if (openWindow) {
    expect(openWindow).toContainElement(notice);
    expect(within(openWindow).getAllByText(copy["toast.reloadFailed"])).toHaveLength(1);
  }
  same();
  // A second failed turn changes nothing.
  await refresh();
  same();
  model.live.setIntercept(null);
  await refresh();
  await waitFor(() => expect(screen.queryByText(copy["toast.reloadFailed"])).not.toBeInTheDocument(), WAIT);
  same();
}

const layouts = [false, true].flatMap((alt) => ["en", "es"].map((lang) => ({ alt, lang })));
const messagesPath = (alt) => `/m/messages${alt ? "?shell=alt" : ""}`;
async function openOwnConversation() {
  const row = await screen.findAllByText("Steward 0", {}, WAIT);
  await act(async () => { fireEvent.click(row[0].closest("button")); });
  return waitFor(() => {
    const field = document.querySelector('form :is(input, textarea)[maxlength="4000"]');
    expect(field).toBeTruthy();
    return field;
  }, WAIT);
}

it.each(layouts)("a member's reply in Messages, shell=$alt language=$lang", { timeout: 60000 }, async ({ alt, lang }) => {
  signIn({ lang, path: messagesPath(alt) });
  await survivesOneFailedRefresh(await openOwnConversation(), lang);
});

it.each(["steward", "coordinator"])("a %s's own reply in Messages", { timeout: 60000 }, async (role) => {
  signIn({ role, path: messagesPath(false) });
  await survivesOneFailedRefresh(await openOwnConversation(), "en");
});

it.each(["en", "es"])("a reply to a member on the committee member desk, language=%s", { timeout: 60000 }, async (lang) => {
  signIn({ role: "steward", lang, path: "/m/steward/messages" });
  const row = await screen.findAllByRole("button", { name: /Renata Cole/ }, WAIT);
  await act(async () => { fireEvent.click(row[0]); });
  const dialog = await screen.findByRole("dialog", {}, WAIT);
  await survivesOneFailedRefresh(dialog.querySelector("textarea"), lang);
});

it.each(["en", "es"])("a note in a Steward's case window, language=%s", { timeout: 60000 }, async (lang) => {
  signIn({ role: "steward", lang, path: "/m/steward/caseload" });
  const row = await screen.findAllByRole("button", { name: /GR-T1/ }, WAIT);
  await act(async () => { fireEvent.click(row[0]); });
  const dialog = await screen.findByRole("dialog", {}, WAIT);
  await survivesOneFailedRefresh(await waitFor(() => {
    const field = dialog.querySelector('textarea[name="note"]');
    expect(field).toBeTruthy();
    return field;
  }, WAIT), lang);
});

it("a note in the campaign lead's open issue", { timeout: 60000 }, async () => {
  signIn({ role: "coordinator", path: "/m/coordinator/cases/queue" });
  const [item] = fallbackData.coordinatorDesk.cases;
  const row = await screen.findAllByRole("button", { name: new RegExp(item.reference) }, WAIT);
  await act(async () => { fireEvent.click(row[0]); });
  const field = await waitFor(() => {
    const found = document.querySelector('#coordinator-cases textarea');
    expect(found).toBeTruthy();
    return found;
  }, WAIT);
  // This desk has no timer: a save elsewhere on the page reads the route again.
  await survivesOneFailedRefresh(field, "en", () => act(async () => {
    model.backend.state.loader.invalidateResources(model.backend.state.loader.resourcesForRoute("coordinator"));
    await new Promise((done) => setTimeout(done, 0));
  }));
});

it.each(layouts)("old counts are not certified while the read is missing, shell=$alt language=$lang", { timeout: 60000 }, async ({ alt, lang }) => {
  const copy = catalogue[lang];
  signIn({ lang, path: messagesPath(alt) });
  // The fixture's second conversation holds one unread message.
  await screen.findByRole("button", { name: copy["catchUp.buttonCount.one"] }, WAIT);
  failConversations();
  await readAgain();
  const button = await screen.findByRole("button", { name: copy["catchUp.buttonUnknown"] }, WAIT);
  fireEvent.click(button);
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: copy["catchUp.keepUnread"] }));
  expect(await screen.findByRole("heading", { name: copy["catchUp.doneIncompleteTitle"] })).toBeInTheDocument();
  expect(screen.queryByText(copy["catchUp.doneTitle"])).not.toBeInTheDocument();
  expect(within(screen.getByRole("dialog")).getByText(copy["toast.reloadFailed"])).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: copy["catchUp.back"] }));
  model.live.setIntercept(null);
  await readAgain();
  expect(await screen.findByRole("button", { name: copy["catchUp.buttonCount.one"] }, WAIT)).toBeInTheDocument();
});

it.each(["en", "es"])("a refused read still closes the page and only a good read opens it again, language=%s", { timeout: 60000 }, async (lang) => {
  const copy = catalogue[lang];
  signIn({ lang, path: messagesPath(false) });
  const field = await openOwnConversation();
  fireEvent.change(field, { target: { value: NOTE } });
  refuseConversations();
  await readAgain();
  expect(await screen.findByRole("heading", { name: copy["app.viewLoadFailedTitle"] }, WAIT)).toBeInTheDocument();
  expect(field.isConnected).toBe(false);
  expect(screen.queryByText("Steward 0")).not.toBeInTheDocument();
  failConversations();
  await readAgain();
  expect(screen.getByRole("heading", { name: copy["app.viewLoadFailedTitle"] })).toBeInTheDocument();
  model.live.setIntercept(null);
  await readAgain();
  expect((await screen.findAllByText("Steward 0", {}, WAIT)).length).toBeGreaterThan(0);
});

it.each(["/m/messages", "/m/steward/messages"])("a first load that fails on %s still says that the page did not load", { timeout: 60000 }, async (path) => {
  model.live = offlineBackend(2, { userId: "model-a" });
  const live = model.live;
  signIn({ role: "steward", path });
  model.live = live;
  failConversations();
  expect(await screen.findByRole("heading", { name: catalogue.en["app.viewLoadFailedTitle"] }, WAIT)).toBeInTheDocument();
  expect(screen.queryByText(catalogue.en["toast.reloadFailed"])).not.toBeInTheDocument();
});
