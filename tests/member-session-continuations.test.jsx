import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { memberResourcesForRoute } from "../src/lib/memberSessionLoader.js";
import { t as translate } from "../src/lib/i18n.js";
import { keepKeyboardShortcutsOn } from "./helpers/keyboardShortcuts.js";

keepKeyboardShortcutsOn();

// Canonical double: tests/helpers/memberBackendHarness.js. Session continuation
// leaves task persistence, message-action routing, and insert capture off.
const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return createMemberBackendHarness({
    persistTaskWrites: false,
    messageActions: false,
    captureInserts: false,
  });
});
vi.mock("../src/lib/supabase.js", async original => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true,
  appAuthStorageUnavailable: false, createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client), appSupabase: backend.client,
}));
vi.mock("../src/lib/memberSessionLoader.js", async original => {
  const implementation = await original();
  return { ...implementation, createMemberSessionLoader(...args) {
    let loader;
    loader = implementation.createMemberSessionLoader(backend.scopedClient(args[1], () => loader), args[1], { ...args[2], concurrency: 8 });
    backend.state.loader = loader;
    return loader;
  } };
});

vi.mock("../src/lib/guideApi.js", () => ({ requestGuideReply: async () => {
  if (backend.state.holdReply) return new Promise(resolve => { backend.state.replyPending = resolve; });
  return { answer: "Saved model answer", sources: [] };
} }));
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
async function flush(work = () => {}) { await act(async () => { work(); await pause(); }); }
function go(view) {
  window.history.pushState({}, "", view === "today" ? "/m" : `/m/${view}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
beforeEach(() => {
  vi.stubEnv("MODE", "authenticated-model");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
  localStorage.clear(); sessionStorage.clear();
  window.scrollTo = vi.fn(); window.history.replaceState({}, "", "/m");
  Object.assign(backend.state, {
    session: { user: backend.user("model-a"), access_token: "model-token" },
    loader: null, pending: [], operations: [], hold: false, holdResource: null, fail: null, failAfterRightsWrite: false, holdReply: false, replyPending: null, subscribers: [], namedSubscribers: {}, feeds: [], liveSequences: new Map(),
    rows: {
      "rpc:get_member_organization_configuration": { regionalFormats: { country: "US" } },
      "table:member_rights_lessons": [{ id: "lesson", label: "Model lesson", title: "Model lesson", steps: ["One"], order_index: 1 }],
      "table:member_rights_progress": [{ lesson_id: "lesson", completed_steps: [] }],
      "table:member_guide_threads": [{ id: "guide", title: "Retained model conversation" }],
      "table:member_guide_messages": [{ id: "answer", thread_id: "guide", role: "assistant", body: "Retained model answer" }],
      "table:member_notifications": [{ id: "notice", title: "Model notice", read_at: null, created_at: "2026-09-06T12:00:00Z" }],
    },
  });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });


it.each([false, true])('old Compass save cannot cross identity; failed history=%s', async (failedHistory) => {
  const state = backend.state;
  state.rows['table:member_guide_threads']=[];
  state.rows['table:member_guide_messages']=[];
  state.rows['rpc:save_member_guide_exchange']='old-private-thread';
  render(<App/>);
  await screen.findByRole('heading',{name:/Model/});
  fireEvent.click([...document.querySelectorAll('.morehub-row')].find(row=>row.textContent.includes('Union Ground Guide')));
  let dialog=await screen.findByRole('dialog',{name:'Union Ground Guide'});
  await waitFor(()=>expect(state.loader.inspect().get('table:member_guide_threads')?.status).toBe('loaded'));
  state.holdResource='rpc:save_member_guide_exchange';
  fireEvent.change(within(dialog).getByLabelText('Ask Union Ground Guide a question'),{target:{value:'Private old user question'}});
  fireEvent.click(within(dialog).getByRole('button',{name:'Send'}));
  await waitFor(()=>expect(state.pending.some(r=>r.resource==='rpc:save_member_guide_exchange')).toBe(true));
  const old=state.pending.find(r=>r.resource==='rpc:save_member_guide_exchange');
  await flush(()=>{
    state.session={user:backend.user('model-b'),access_token:'new-test-token'};
    state.auth('SIGNED_IN',state.session);
  });
  await waitFor(()=>expect(state.loader.userId).toBe('model-b'));
  await screen.findByRole('heading',{name:/NewIdentity/});
  state.fail=failedHistory ? 'table:member_guide_threads' : null;
  state.holdResource=null;
  await flush(()=>old.resolve({data:'old-private-thread',error:null}));
  await flush(); await flush();
  if(!screen.queryByRole('dialog',{name:'Union Ground Guide'})) fireEvent.click([...document.querySelectorAll('.morehub-row')].find(row=>row.textContent.includes('Union Ground Guide')));
  dialog=await screen.findByRole('dialog',{name:'Union Ground Guide'});
  if (failedHistory) await within(dialog).findByRole('alert');
  else await waitFor(() => expect(state.loader.inspect().get('table:member_guide_threads')?.status).toBe('loaded'));
  fireEvent.click(within(dialog).getByRole('button',{name:/conversations/i}));
  expect(within(dialog).queryByRole('button',{name:'Private old user question'})).toBeNull();
});

it('R5 adversarial: retained Rights data and a failed refresh expose a retry together', async()=>{
 const state=backend.state;
 render(<App/>);await screen.findByRole('heading',{name:/Model/});
 await flush(()=>go('rights'));
 await screen.findByRole('heading',{name:'Organizing rights'});
 state.fail='table:member_rights_lessons';
 await act(async()=>{await state.loader.loadRoute('rights',{force:true});});
 expect(state.loader.failuresForResources(['table:member_rights_lessons'])).toHaveLength(1);
 expect(screen.getByRole('heading',{name:'Organizing rights'})).toBeVisible();
 expect(screen.queryByRole('button',{name:'Try again'})).not.toBeNull();
});

it('R5 adversarial: saved Rights progress survives a failed read and offers retry', async()=>{
 const state=backend.state;
 render(<App/>);await screen.findByRole('heading',{name:/Model/});
 await flush(()=>go('rights'));
 await screen.findByRole('heading',{name:'Organizing rights'});
 const start=document.querySelector('.learn-hero__cta');if(start)fireEvent.click(start);
 await waitFor(()=>expect(document.querySelector('.learn-step')).not.toBeNull());
 state.failAfterRightsWrite=true;
 fireEvent.click(document.querySelector('.learn-step'));
 await waitFor(()=>expect(state.loader.failuresForResources(['table:member_rights_progress'])).toHaveLength(1));
 await flush(); await flush();
 expect(state.rows['table:member_rights_progress'][0].completed_steps).toEqual([0]);
 // Write succeeded on the server; stale retained data is not proof it failed.
 expect(document.querySelector('.learn-step').getAttribute('aria-pressed')).toBe('true');
 expect(screen.queryByRole('button',{name:'Try again'})).not.toBeNull();
});


it.each([false, true])("old forced refresh is retired before completion; failure=%s", async fail => {
  const state = backend.state;
  render(<App />);
  await screen.findByRole("heading", { name: /Model/ });
  const oldLoader = state.loader;
  state.holdResource = "table:member_rights_progress";
  let refresh;
  await flush(() => { refresh = oldLoader.loadRoute("rights", { force: true }); });
  await waitFor(() => expect(state.pending.length).toBeGreaterThan(0));
  const oldRequests = state.pending.splice(0);
  state.holdResource = null;
  await flush(() => {
    state.session = { user: backend.user("model-b"), access_token: "new-token" };
    state.auth("SIGNED_IN", state.session);
  });
  await screen.findByRole("heading", { name: /NewIdentity/ });
  const newLoader = state.loader;
  const before = state.operations.length;
  await act(async () => {
    for (const request of oldRequests) request.resolve({ data: fail ? null : request.data, error: fail ? { message: "Private old failure" } : null });
    await refresh;
  });
  await flush();
  expect(state.loader).toBe(newLoader);
  expect(oldLoader.inspect().size).toBe(0);
  expect(state.operations.slice(before).some(op => op.loader === oldLoader)).toBe(false);
  expect(screen.queryByText("Private old failure")).toBeNull();
  expect(screen.getByRole("heading", { name: /NewIdentity/ })).toBeVisible();
});

it("old realtime inserts and SUBSCRIBED callbacks cannot mutate the next identity", async () => {
  const state = backend.state;
  render(<App />);
  await screen.findByRole("heading", { name: /Model/ });
  const oldLoader = state.loader;
  const feeds = [...state.feeds];
  const subscribers = [...state.subscribers];
  await flush(() => {
    state.session = { user: backend.user("model-b"), access_token: "new-token" };
    state.auth("SIGNED_IN", state.session);
  });
  await screen.findByRole("heading", { name: /NewIdentity/ });
  await waitFor(() => expect(memberResourcesForRoute("today").every(name => state.loader.inspect().get(name)?.status === "loaded")).toBe(true));
  const before = state.operations.length;
  const revision = state.loader.revision;
  await flush(() => {
    for (const feed of feeds) feed.callback({ new: { id: "private-old-event", title: "Private old notification", body: "Private old task message", created_at: "2026-09-07T00:00:00Z" } });
    for (const subscriber of subscribers) subscriber?.("SUBSCRIBED");
  });
  expect(state.operations.length).toBe(before);
  expect(state.loader.revision).toBe(revision);
  expect(oldLoader.inspect().size).toBe(0);
  expect(screen.queryByText(/Private old/)).toBeNull();
});


it.each(["reply", "history", "same-user-new-generation", "same-user-new-login"])("Compass continuation stops at the %s boundary", async phase => {
  const state = backend.state;
  state.rows["table:member_guide_threads"] = [];
  state.rows["table:member_guide_messages"] = [];
  state.rows["rpc:save_member_guide_exchange"] = "private-thread";
  render(<App />);
  await screen.findByRole("heading", { name: /Model/ });
  fireEvent.click([...document.querySelectorAll(".morehub-row")].find(row => row.textContent.includes("Union Ground Guide")));
  const dialog = await screen.findByRole("dialog", { name: "Union Ground Guide" });
  await waitFor(() => expect(state.loader.inspect().get("table:member_guide_threads")?.status).toBe("loaded"));
  state.holdReply = phase === "reply";
  state.holdResource = phase === "history" ? "table:member_guide_threads" : "rpc:save_member_guide_exchange";
  fireEvent.change(within(dialog).getByLabelText("Ask Union Ground Guide a question"), { target: { value: "Private old question" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(phase === "reply" ? state.replyPending : state.pending.length).toBeTruthy());
  const oldRequests = state.pending.splice(0);
  const oldLoader = state.loader;
  state.holdResource = null;
  await flush(() => {
    state.session = { user: backend.user(phase === "same-user-new-login" ? "model-a" : "model-b"), access_token: "new-token" };
    state.auth("SIGNED_IN", state.session);
  });
  await screen.findByRole("heading", { name: phase === "same-user-new-login" ? /Model/ : /NewIdentity/ });
  await waitFor(() => expect(state.loader).not.toBe(oldLoader));
  if (phase === "same-user-new-generation") {
    await flush(() => {
      state.session = { user: backend.user("model-a"), access_token: "new-a-token" };
      state.auth("SIGNED_IN", state.session);
    });
    await screen.findByRole("heading", { name: /Model/ });
  }
  const operationCount = state.operations.length;
  await flush(() => {
    state.replyPending?.({ answer: "Private old answer", sources: [] });
    for (const request of oldRequests) request.resolve({ data: request.data, error: null });
  });
  await flush();
  expect(state.operations.slice(operationCount).filter(op => op.resource === "rpc:save_member_guide_exchange")).toHaveLength(0);
  expect(oldLoader.inspect().size).toBe(0);
  fireEvent.click([...document.querySelectorAll(".morehub-row")].find(row => row.textContent.includes("Union Ground Guide")));
  const fresh = await screen.findByRole("dialog", { name: "Union Ground Guide" });
  await waitFor(() => expect(state.loader.inspect().get("table:member_guide_threads")?.status).toBe("loaded"));
  fireEvent.click(within(fresh).getByRole("button", { name: /conversations/i }));
  expect(within(fresh).queryByRole("button", { name: "Private old question" })).toBeNull();
  expect(within(fresh).getByLabelText("Ask Union Ground Guide a question")).toHaveValue("");
});

it("confirmed Rights progress persists across navigation and is replaced only by a successful read", async () => {
  const state = backend.state;
  render(<App />);
  await screen.findByRole("heading", { name: /Model/ });
  await flush(() => go("rights"));
  await screen.findByRole("heading", { name: "Organizing rights" });
  fireEvent.click(await screen.findByRole("button", { name: /^(Start|Continue) the walkthrough$/ }));
  state.failAfterRightsWrite = true;
  fireEvent.click(document.querySelector(".learn-step"));
  await screen.findByRole("button", { name: "Try again" });
  expect(document.querySelector(".learn-step")).toHaveAttribute("aria-pressed", "true");
  await flush(() => go("today"));
  await screen.findByRole("heading", { name: /Model/ });
  await flush(() => go("rights"));
  await screen.findByRole("heading", { name: "Organizing rights" });
  fireEvent.click(await screen.findByRole("button", { name: /^(Start|Continue) the walkthrough$/ }));
  expect(document.querySelector(".learn-step")).toHaveAttribute("aria-pressed", "true");
  const before = state.operations.length;
  await flush(); await flush();
  expect(state.operations.length).toBe(before); // no automatic retry loop
  state.fail = null;
  state.rows["table:member_rights_progress"] = [{ lesson_id: "lesson", completed_steps: [] }];
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(state.loader.inspect().get("table:member_rights_progress")?.status).toBe("loaded"));
  // Refresh retains the open lesson instead of returning to the Learn index.
  await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
  // The retry alert can clear before the lesson applies the returned progress.
  await waitFor(() => expect(screen.getByRole("button", { name: "One" })).toHaveAttribute("aria-pressed", "false"));
});

it("palette hydration cannot publish the old identity's private search rows", async () => {
  const state = backend.state;
  state.rows['table:member_kb_articles'] = [{ id: 'private-kb', title: 'Private old search row', body: 'Private old body' }];
  render(<App />);
  await screen.findByRole('heading', { name: /Model/ });
  state.holdResource = 'table:member_kb_articles';
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  await waitFor(() => expect(state.pending.length).toBeGreaterThan(0));
  const requests = state.pending.splice(0);
  state.holdResource = null;
  state.rows['table:member_kb_articles'] = [];
  await flush(() => {
    state.session = { user: backend.user('model-b'), access_token: 'new-token' };
    state.auth('SIGNED_IN', state.session);
  });
  await screen.findByRole('heading', { name: /NewIdentity/ });
  await flush(() => { for (const request of requests) request.resolve({ data: request.data, error: null }); });
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  const palette = await screen.findByRole('dialog', { name: 'Command palette' });
  // A palette that rendered no options would still satisfy the stale-row
  // absence check below. Compass is a static command on every member identity.
  expect(within(palette).getByRole('option', { name: 'Union Ground Guide' })).toBeInTheDocument();
  const input = within(palette).getByRole('combobox');
  fireEvent.change(input, { target: { value: 'Private old search row' } });
  await waitFor(() => expect(state.loader.inspect().get('table:member_kb_articles')?.status).toBe('loaded'));
  expect(within(palette).queryByRole('option', { name: /Private old search row/ })).toBeNull();
  fireEvent.change(input, { target: { value: '' } });
  expect(within(palette).getByRole('option', { name: 'Union Ground Guide' })).toBeInTheDocument();
});

it("old board callbacks cannot publish or reconcile under a new member", async () => {
  const state = backend.state;
  vi.stubGlobal('matchMedia', query => ({ matches: query.includes('min-width'), media: query, addEventListener() {}, removeEventListener() {} }));
  state.rows['table:member_roles'] = [{ role: 'steward' }];
  state.rows['table:chapter_workstreams'] = [{ id: 'stream', name: 'General' }];
  state.rows['table:chapter_tasks'] = [{ id: 'task', title: 'Shared task', workstream: 'General', status: 'in_progress', assignee_id: 'model-a', chapter_id: 'chapter-model', created_at: '2026-09-06T12:00:00Z', updated_at: '2026-09-06T12:00:00Z' }];
  render(<App />);
  await screen.findByRole('heading', { name: /Model/ });
  const { applyDeviceParityState } = await import('../src/lib/deviceParity.js');
  await flush(() => applyDeviceParityState('app.selectedStaffHat', 'steward'));
  await flush(() => go('tasks'));
  await screen.findByText('Shared task');
  const feed = state.feeds.findLast(item => item.name === 'chapter-tasks:chapter-model' && item.filter.event === 'UPDATE');
  const subscribed = state.namedSubscribers['chapter-tasks:chapter-model'];
  expect(feed).toBeDefined();
  expect(subscribed).toBeTypeOf('function');
  await flush(() => {
    state.session = { user: backend.user('model-b'), access_token: 'new-token' };
    state.auth('SIGNED_IN', state.session);
    go('today');
  });
  await screen.findByRole('heading', { name: /NewIdentity/ });
  await waitFor(() => expect(state.loader.stateForRoute('today').status).toBe('loaded'));
  const revision = state.loader.revision;
  await flush(() => {
    feed.callback({ payload: { table: 'chapter_tasks', operation: 'UPDATE', record: { id: 'task', title: 'Private old board change', updated_at: '2026-09-07T00:00:00Z' } } });
    subscribed('SUBSCRIBED');
  });
  expect(state.loader.revision).toBe(revision);
  expect(screen.queryByText('Private old board change')).toBeNull();
});

// #16797: late answers about a block, in the app itself: two private chats and a channel with the blocked person's post.
const PERSON = "00000000-0000-4000-8000-000000000002";
const LOST_READ = { code: "57014", message: "canceling statement" };
const blockAnswer = (blocked) => ({ id: "peer-1", state: blocked ? "blocked_by_viewer" : "open", ...(blocked ? { blockedId: PERSON, chapterId: "chapter-model" } : { blockedId: null, unblockedId: PERSON }) });
async function openChats(lang, blocked) {
  const state = backend.state;
  const thread = "00000000-0000-4000-8000-000000000006";
  Object.assign(state.rows, {
    "table:chapter_spaces": [{ id: "space-1", chapter_id: "chapter-model", name: "Safety", visibility: "chapter", archived_at: null }],
    "table:chapter_threads": [{ id: thread, space_id: "space-1", chapter_id: "chapter-model", title: "Loading dock", kind: "topic", status: "open", created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-24T14:12:00Z" }],
    "table:chapter_thread_posts": [{ id: "post-1", thread_id: thread, chapter_id: "chapter-model", author_id: PERSON, author_name: "Pat Tamarack", written_in_office: false, body: "Words of the blocked person", mentioned_user_ids: [], created_at: "2026-12-24T14:12:00Z" }],
    "rpc:get_my_channel_blocks": { people: blocked ? [PERSON] : [], official: [], chapterId: "chapter-model" },
    "rpc:list_reward_peer_contact": { available: true, canRequest: false, code: "", incoming: [], outgoing: [], conversations: [{ id: "peer-1", peerName: "Pat Tamarack", peerInitials: "PT", state: blocked ? "blocked_by_viewer" : "open", messages: [], updatedAt: "2026-12-24T14:00:00Z", unreadCount: 0 }] },
  });
  state.profiles = { "model-a": { id: "model-a", first_name: "Model", full_name: "Model Member", initials: "MM", language: lang, chapter_id: "chapter-model" } };
  render(<App />);
  await screen.findByRole("heading", { name: /Model/ });
  const say = (key, values) => translate(lang, key, values);
  const press = async (key, values) => { const button = await screen.findByRole("button", { name: say(key, values) }); await flush(() => { fireEvent.click(button); }); };
  const chat = async () => {
    await flush(() => go("messages"));
    fireEvent.click((await screen.findAllByRole("button", { name: /Pat Tamarack/ }))[0]);
  };
  const block = async () => { await press("inbox.peerBlock", { name: "Pat Tamarack" }); await press("inbox.peerBlockYes"); };
  const answer = async (request, data) => { await flush(() => { request.resolve({ data, error: null }); }); await flush(); };
  const failing = () => { state.errors = { "rpc:get_my_channel_blocks": LOST_READ, "rpc:list_reward_peer_contact": LOST_READ }; };
  const topic = () => screen.findByRole("button", { name: /Loading dock/ });
  return { state, say, press, chat, block, answer, failing, topic };
}
afterEach(() => { delete backend.state.errors; delete backend.state.profiles; });

it.each(["en", "es"])("never shows a blocked person again when an earlier Unblock is answered after the Block (%s)", async (lang) => {
  const { state, say, press, chat, block, answer, failing, topic } = await openChats(lang, true);
  await chat();
  state.holdResource = "rpc:set_peer_conversation_block";
  await press("inbox.peerUnblock");
  await waitFor(() => expect(state.pending).toHaveLength(1));
  state.holdResource = null;
  await flush(() => go("today"));
  await chat();
  state.rows["rpc:set_peer_conversation_block"] = blockAnswer(false);
  state.rows["rpc:get_my_channel_blocks"] = { people: [], official: [], chapterId: "chapter-model" };
  state.rows["rpc:list_reward_peer_contact"].conversations[0].state = "open";
  await press("inbox.peerUnblock");
  await screen.findByLabelText(say("inbox.peerComposer"));
  failing();
  state.rows["rpc:set_peer_conversation_block"] = blockAnswer(true);
  await block();
  expect(await screen.findByRole("button", { name: say("inbox.peerUnblock") })).toBeInTheDocument();
  await answer(state.pending[0], blockAnswer(false));
  expect(screen.getByRole("button", { name: say("inbox.peerUnblock") })).toBeInTheDocument();
  expect(screen.queryByLabelText(say("inbox.peerComposer"))).toBeNull();
  await flush(() => go("organize/organize"));
  expect(await topic()).toHaveTextContent(/0$/);
  fireEvent.click(await topic());
  expect(await screen.findByRole("dialog", { name: "Loading dock" })).toHaveTextContent(say("channelBlocks.blocked"));
  expect(screen.queryByText("Words of the blocked person")).toBeNull();
});

// Tab A pressed Unblock and its answer is slow; another tab or device blocked again. Coming back here asks for both lists.
it.each(["en", "es"].flatMap((lang) => [[lang, "good"], [lang, "failed"]]))("keeps a Block made elsewhere when this page's older Unblock is answered (%s, refresh %s)", async (lang, refresh) => {
  const { state, say, press, chat, answer, failing, topic } = await openChats(lang, true);
  await chat();
  state.holdResource = "rpc:set_peer_conversation_block";
  await press("inbox.peerUnblock");
  await waitFor(() => expect(state.pending).toHaveLength(1));
  state.holdResource = null;
  if (refresh === "failed") failing();
  await flush(() => { window.dispatchEvent(new Event("focus")); });
  await flush();
  failing();
  await answer(state.pending[0], blockAnswer(false));
  expect(screen.queryByLabelText(say("inbox.peerComposer"))).toBeNull();
  await flush(() => go("organize/organize"));
  expect(await topic()).toHaveTextContent(/0$/);
  fireEvent.click(await topic());
  expect(await screen.findByRole("dialog", { name: "Loading dock" })).toHaveTextContent(say("channelBlocks.blocked"));
  expect(screen.queryByText("Words of the blocked person")).toBeNull();
});

it.each(["en", "es"])("brings the person back with the good read after Unblock, in the chat and in Organize (%s)", async (lang) => {
  const { state, say, press, chat, failing, topic } = await openChats(lang, true);
  await chat();
  state.rows["rpc:set_peer_conversation_block"] = blockAnswer(false);
  failing();
  await press("inbox.peerUnblock");
  const line = await screen.findByText(`${say("inbox.peerUnread.nothing", { name: "Pat Tamarack" })} ${say("inbox.peerHidden.nothing")}`);
  const again = within(line.closest(".peer-thread__safety")).getByRole("button", { name: say("app.tryAgain") });
  expect(screen.queryByLabelText(say("inbox.peerComposer"))).toBeNull();
  delete state.errors;
  state.rows["rpc:get_my_channel_blocks"] = { people: [], official: [], chapterId: "chapter-model" };
  state.rows["rpc:list_reward_peer_contact"].conversations[0].state = "open";
  await flush(() => { fireEvent.click(again); });
  expect(await screen.findByLabelText(say("inbox.peerComposer"))).toBeInTheDocument();
  await flush(() => go("organize/organize"));
  fireEvent.click(await topic());
  await screen.findByRole("dialog", { name: "Loading dock" });
  expect(await screen.findByText("Words of the blocked person")).toBeInTheDocument();
});

// #16465: a block made in another tab or on a phone counts in an open Organize when the reader comes back to it.
it("asks again whom the reader blocked, and only that, when they come back to Organize", async () => {
  const state = backend.state;
  render(<App />);
  await screen.findByRole("heading", { name: /Model/ });
  await flush(() => go("organize/organize"));
  await waitFor(() => expect(state.loader.inspect().get("rpc:get_my_channel_blocks")?.status).toBe("loaded"));
  await flush();
  const asked = () => state.operations.map((operation) => operation.resource);
  const { length } = asked();
  await flush(() => { window.dispatchEvent(new Event("focus")); });
  await waitFor(() => expect(asked().length).toBeGreaterThan(length));
  await flush();
  expect(new Set(asked().slice(length))).toEqual(new Set(["rpc:get_my_channel_blocks"]));
  // Not on a page without channels.
  await flush(() => go("voting"));
  await flush();
  const before = asked().filter((name) => name === "rpc:get_my_channel_blocks").length;
  await flush(() => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
  expect(asked().filter((name) => name === "rpc:get_my_channel_blocks")).toHaveLength(before);
});

it.each(["messages", "organize/organize"])("reads once per return to %s even when the prior return is still waiting", async (view) => {
  const state = backend.state;
  const resource = "rpc:get_my_channel_blocks";
  render(<App />);
  await screen.findByRole("heading", { name: /Model/ });
  await flush(() => go(view));
  await waitFor(() => expect(state.loader.inspect().get(resource)?.status).toBe("loaded"));
  const reads = () => state.operations.filter(op => op.resource === resource).length;
  const before = reads();
  state.holdResource = resource;
  // Timestamp each pair together even if rendering in the test takes a while.
  const pair = async (first, second) => {
    for (const event of [new Event(first), new Event(second)]) {
      await flush(() => (event.type === "focus" ? window : document).dispatchEvent(event));
    }
  };
  await pair("visibilitychange", "focus");
  expect(reads()).toBe(before + 1);
  state.holdResource = null;
  window.dispatchEvent(new Event("blur"));
  await pair("focus", "visibilitychange");
  expect(reads()).toBe(before + 2);
  await flush(() => state.pending[0].resolve({ data: state.pending[0].data, error: null }));
});

// #16797: the block was made on a phone while Home was open, and the return to the tab found Home, where nothing asks.
// Opening a thread saves the read mark and loads the list with it; the topic list has no such save, and the save can fail.
it.each([["en", "You blocked this person."], ["es", "Bloqueaste a esta persona."]])("asks for the list again when Organize is opened from another page of the site (%s)", async (lang, line) => {
  const state = backend.state;
  const [person, thread] = ["00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000006"];
  Object.assign(state.rows, {
    "table:chapter_spaces": [{ id: "space-1", chapter_id: "chapter-model", name: "Safety", visibility: "chapter", archived_at: null }],
    "table:chapter_threads": [{ id: thread, space_id: "space-1", chapter_id: "chapter-model", title: "Loading dock", kind: "topic", status: "open", created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-24T14:12:00Z" }],
    "table:chapter_thread_posts": [{ id: "post-1", thread_id: thread, chapter_id: "chapter-model", author_id: person, author_name: "Pat Tamarack", written_in_office: false, body: "Words of the blocked person", mentioned_user_ids: [], created_at: "2026-12-24T14:12:00Z" }],
  });
  state.profiles = { "model-a": { id: "model-a", first_name: "Model", full_name: "Model Member", initials: "MM", language: lang, chapter_id: "chapter-model" } };
  state.fail = "rpc:mark_chapter_space_read";
  render(<App />);
  await screen.findByRole("heading", { name: /Model/ });
  const asked = () => state.operations.filter((operation) => operation.resource === "rpc:get_my_channel_blocks").length;
  const topic = () => screen.findByRole("button", { name: /Loading dock/ });
  await flush(() => go("organize/organize"));
  expect(await topic()).toHaveTextContent(/1$/);
  // The first opening asks once: the page's own load does it.
  expect(asked()).toBe(1);
  await flush(() => go("today"));
  state.rows["rpc:get_my_channel_blocks"] = { people: [person], official: [], chapterId: "chapter-model" };
  await flush(() => { window.dispatchEvent(new Event("focus")); });
  expect(asked()).toBe(1);
  await flush(() => go("organize/organize"));
  await waitFor(async () => expect(await topic()).toHaveTextContent(/0$/));
  expect(asked()).toBe(2);
  fireEvent.click(await topic());
  expect(await screen.findByRole("dialog", { name: "Loading dock" })).toHaveTextContent(line);
  expect(screen.queryByText("Words of the blocked person")).toBeNull();
});

it.each(["en", "es"])("lets the list asked for when Organize opened bring nobody back who was blocked meanwhile (%s)", async (lang) => {
  const { state, say, chat, block, answer, failing, topic } = await openChats(lang, false);
  await chat();
  state.holdResource = "rpc:set_peer_conversation_block";
  await block();
  await waitFor(() => expect(state.pending).toHaveLength(1));
  // Organize asks whom the reader blocked before the Block is stored.
  state.holdResource = "rpc:get_my_channel_blocks";
  await flush(() => go("organize/organize"));
  await waitFor(() => expect(state.pending).toHaveLength(2));
  expect(state.pending[1]).toMatchObject({ resource: "rpc:get_my_channel_blocks", data: { people: [] } });
  state.holdResource = null;
  failing();
  await answer(state.pending[0], blockAnswer(true));
  await answer(state.pending[1], state.pending[1].data);
  expect(await topic()).toHaveTextContent(/0$/);
  fireEvent.click(await topic());
  expect(await screen.findByRole("dialog", { name: "Loading dock" })).toHaveTextContent(say("channelBlocks.blocked"));
  expect(screen.queryByText("Words of the blocked person")).toBeNull();
});
