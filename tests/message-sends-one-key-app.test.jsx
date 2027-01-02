// #15782: the seven sends to and from a Steward, each saved while its answer is
// lost, then sent again by the person. The server double keeps the rule of
// 20261221067124: the same key and content answers with the first message, the
// same key with other content is refused, and a send with no key always stores.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import * as memberApi from "../src/lib/memberApi.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { StewardView } from "../src/views/StewardView.jsx";
import { capturedAppClientFixture } from "./helpers/capturedAppClientFixture.js";

const backend = await vi.hoisted(async () => {
  const { createMemberBackendHarness } = await import("./helpers/memberBackendHarness.js");
  return createMemberBackendHarness();
});
vi.mock("../src/lib/supabase.js", async (original) => ({
  ...await original(), appBackendKind: "live", hasAppBackend: true,
  appAuthStorageUnavailable: false, appSupabase: backend.client,
  createCapturedAppSessionRpcClient: () => capturedAppClientFixture(backend.client),
}));

const LOST = { data: null, error: { message: "TypeError: Failed to fetch", details: "", hint: "", code: "" } };
const WORDS = "Fictional question about overtime";
const at = "2026-08-12T19:30:00.000Z";
const conversation = { id: "conversation-1", title: "Fictional steward", counterpart_name: "Fictional steward", counterpart_role: "steward", updated_at: at };
const LANGS = ["en", "es"];

// `stored` is what the database holds. The first call is saved and unanswered.
function keyedServer(rows) {
  const stored = [];
  const calls = [];
  const send = async (name, args) => {
    calls.push({ name, args });
    const { p_operation_id: key, ...content } = args;
    const first = key && stored.find((row) => row.key === key);
    if (first && JSON.stringify(first.content) !== JSON.stringify(content)) {
      return { data: null, error: { code: "22023", message: "message retry does not match the original send" } };
    }
    const row = first ?? { key, content, id: `saved-${stored.length + 1}`, conversation: args.p_conversation_id ?? "conversation-1" };
    if (!first) { stored.push(row); rows(name, args, row); }
    if (calls.length === 1) return structuredClone(LOST);
    return { data: name === "schedule_member_message" ? { id: row.id, status: "pending" }
      : { conversationId: row.conversation, messageId: row.id, stewardUserId: args.p_steward_user_id, awardedPoints: 0 }, error: null };
  };
  return { stored, calls, send };
}
const SENDS = new Set(["send_member_message", "start_member_conversation", "start_member_steward_conversation", "send_member_resource", "schedule_member_message", "send_steward_reply", "send_steward_resource"]);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  endMessageDraftSession();
  window.scrollTo = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

const expectOneMessage = (server, name) => {
  expect(server.calls.map((call) => call.name)).toEqual([name, name]);
  expect(server.calls[0].args.p_operation_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(server.calls[1].args).toEqual(server.calls[0].args);
  expect(server.stored).toHaveLength(1);
};

describe.each(LANGS)("a member's send on the website whose answer was lost (%s)", (lang) => {
  const copy = (key) => t(lang, key);
  let server;
  function open({ conversations = [conversation], path = "/m/messages?conversation=conversation-1" } = {}) {
    vi.stubEnv("MODE", "authenticated-model");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("inert model backend")));
    window.history.replaceState({}, "", path);
    localStorage.setItem("ug-language", lang);
    Object.assign(backend.state, {
      session: { user: backend.user("model-a"), access_token: "model-token" },
      loader: null, pending: [], operations: [], subscribers: [], namedSubscribers: {}, feeds: [], liveSequences: new Map(), errors: {},
      profiles: { "model-a": { id: "model-a", first_name: "Model", full_name: "Model Person", initials: "MP", language: lang, chapter_id: "chapter-model" } },
      rows: {
        "table:member_conversations": conversations,
        "table:member_messages": conversations.length ? [{ id: "message-1", conversation_id: "conversation-1", sender_kind: "steward", body: "Fictional incoming message", created_at: at }] : [],
        "table:chapter_documents": [{ id: "document-1", title: "Fictional handbook", document_type: "guide", status: "published", visibility: "chapter", chapter_id: "chapter-model" }],
        "rpc:get_member_chapter_stewards": [{ id: "steward-1", name: "Fictional Steward", chapterId: "chapter-model" }],
      },
    });
    server = keyedServer((name, args, row) => {
      const rows = backend.state.rows;
      if (!rows["table:member_conversations"].length) rows["table:member_conversations"] = [{ ...conversation, steward_user_id: args.p_steward_user_id ?? null }];
      if (name === "schedule_member_message") {
        rows["table:member_scheduled_messages"] = [{ id: row.id, conversation_id: "conversation-1", actor_id: "model-a", body: args.p_body, scheduled_for: args.p_scheduled_for, status: "pending", created_at: at }];
      } else rows["table:member_messages"] = [...rows["table:member_messages"], { id: row.id, conversation_id: "conversation-1", user_id: "model-a", sender_kind: "member", sender_name: "Model Person", body: args.p_body, created_at: "2026-08-12T19:31:00.000Z" }];
    });
    const rest = backend.client.rpc;
    vi.spyOn(backend.client, "rpc").mockImplementation((name, args) => SENDS.has(name) ? server.send(name, args) : rest(name, args));
    render(<App />);
  }
  const box = () => screen.findByPlaceholderText(copy("inbox.composerPlaceholder"), {}, { timeout: 8_000 });
  const shown = () => [...document.querySelectorAll(".inbox-msg")].filter((row) => row.textContent.includes(WORDS));
  async function sendTwice(input) {
    await act(async () => fireEvent.click(within(input.closest("form")).getByRole("button", { name: copy("inbox.send"), exact: true })));
    await waitFor(() => expect(document.querySelector(".composer-not-sent")).toHaveTextContent(copy("offline.unconfirmedMessage")));
    const again = within(document.querySelector(".composer-not-sent")).getByRole("button", { name: copy("inbox.notSentRetry") });
    expect(again).toBeInTheDocument();
    await act(async () => fireEvent.click(again));
    await waitFor(() => expect(server.calls).toHaveLength(2));
    await waitFor(() => expect(input).toHaveValue(""));
    await waitFor(() => expect(document.querySelector(".composer-not-sent")).toBeNull());
  }

  it("send_member_message: stores and shows one message", async () => {
    open();
    const input = await box();
    fireEvent.change(input, { target: { value: WORDS } });
    await sendTwice(input);
    expectOneMessage(server, "send_member_message");
    await waitFor(() => expect(shown()).toHaveLength(1));
  });

  it("keeps the message that was read again, with its own time, when the read after the second send fails", async () => {
    open();
    const input = await box();
    fireEvent.change(input, { target: { value: WORDS } });
    await act(async () => fireEvent.click(within(input.closest("form")).getByRole("button", { name: copy("inbox.send"), exact: true })));
    await waitFor(() => expect(shown()).toHaveLength(1));
    const time = shown()[0].querySelector("time").textContent;
    backend.state.errors["table:member_messages"] = { message: "TypeError: Failed to fetch" };
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: copy("inbox.notSentRetry") })));
    await waitFor(() => expect(input).toHaveValue(""));
    expect(server.stored).toHaveLength(1);
    expect(shown()).toHaveLength(1);
    expect(shown()[0].querySelector("time")).toHaveTextContent(time);
  });

  it("schedule_member_message: schedules and shows one message", async () => {
    open();
    const input = await box();
    const time = input.closest("form").querySelector('input[type="datetime-local"]');
    fireEvent.change(time, { target: { value: "2099-11-10T09:00" } });
    fireEvent.change(input, { target: { value: WORDS } });
    await sendTwice(input);
    expectOneMessage(server, "schedule_member_message");
    await waitFor(() => expect(document.querySelectorAll(".inbox-scheduled__row")).toHaveLength(1));
    expect(document.querySelector(".inbox-scheduled__row")).toHaveTextContent(WORDS);
  });

  it("send_member_resource: shares the document once", async () => {
    open();
    const input = await box();
    const form = within(input.closest("form"));
    await waitFor(() => expect(form.getByRole("option", { name: "Fictional handbook", hidden: true })).toBeInTheDocument());
    fireEvent.change(form.getByLabelText(copy("inbox.shareResource"), { selector: "select" }), { target: { value: "document-1" } });
    fireEvent.change(input, { target: { value: WORDS } });
    await sendTwice(input);
    expectOneMessage(server, "send_member_resource");
    await waitFor(() => expect(shown()).toHaveLength(1));
  });

  it("start_member_steward_conversation: starts one conversation with one message", async () => {
    open({ conversations: [], path: "/m" });
    fireEvent.click((await screen.findAllByRole("button", { name: t(lang, "today.contactStewardNamed", { name: "Fictional Steward" }) }, { timeout: 8_000 }))[0]);
    const input = await screen.findByLabelText(copy("inbox.firstMessageLabel"), {}, { timeout: 8_000 });
    fireEvent.change(input, { target: { value: WORDS } });
    await act(async () => fireEvent.submit(input.closest("form")));
    await waitFor(() => expect(input.closest("form")).toHaveTextContent(copy("offline.unconfirmedMessage")));
    await act(async () => fireEvent.submit(input.closest("form")));
    await waitFor(() => expect(server.calls).toHaveLength(2));
    expectOneMessage(server, "start_member_steward_conversation");
    await waitFor(() => expect(shown()).toHaveLength(1));
  });

  it("start_member_conversation: starts one conversation with one message", async () => {
    open({ conversations: [], path: "/m/messages" });
    const input = await screen.findByLabelText(copy("inbox.firstMessageLabel"), {}, { timeout: 8_000 });
    fireEvent.change(input, { target: { value: WORDS } });
    // The page reads the inbox again after a lost answer; here that read fails
    // too, so the form stays and the person presses the button again.
    backend.state.errors["table:member_conversations"] = { message: "TypeError: Failed to fetch" };
    await act(async () => fireEvent.submit(input.closest("form")));
    await waitFor(() => expect(input.closest("form")).toHaveTextContent(copy("offline.unconfirmedMessage")));
    delete backend.state.errors["table:member_conversations"];
    await act(async () => fireEvent.submit(input.closest("form")));
    await waitFor(() => expect(server.calls).toHaveLength(2));
    expectOneMessage(server, "start_member_conversation");
    await waitFor(() => expect(shown()).toHaveLength(1));
  });
});

describe.each(LANGS)("a Steward's send on the desk whose answer was lost (%s)", (lang) => {
  const copy = (key) => t(lang, key);
  async function open() {
    const messages = [{ id: "m-new", conversation_id: "conv-1", sender_kind: "member", sender_name: "Renata Cole", body: "Newest from Renata", created_at: at }];
    const scheduled = [];
    const server = keyedServer((name, args, row) => {
      if (name === "schedule_member_message") scheduled.push({ id: row.id, conversation_id: "conv-1", body: args.p_body, scheduled_for: args.p_scheduled_for, status: "pending" });
      else messages.push({ id: row.id, conversation_id: "conv-1", sender_kind: "steward", sender_name: "Chapter steward", body: args.p_body, created_at: "2026-08-12T19:31:00.000Z" });
    });
    const client = { rpc: server.send };
    const desk = () => ({
      queue: [], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 },
      threads: [{ id: "conv-1", memberName: "Renata Cole", memberInitials: "RC", preview: "Newest from Renata", updatedAt: at, awaitingReply: true, messages: [...messages] }],
    });
    const api = {
      loadDesk: vi.fn(async () => desk()),
      listScheduled: vi.fn(async () => [...scheduled]),
      loadThreadMessages: vi.fn(async () => ({ messages: [...messages], earlierCursor: null, total: messages.length })),
      reply: (...args) => memberApi.sendStewardReply(client, ...args),
      sendResource: (...args) => memberApi.sendStewardResource(client, ...args),
      schedule: (...args) => memberApi.scheduleMemberMessage(client, ...args),
    };
    render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-1", initials: "SO" }, product: { documents: [{ id: "document-1", title: "Fictional handbook", status: "published", visibility: "chapter" }] } }} api={api} onNotice={() => {}} /></LanguageProvider>);
    fireEvent.click(await screen.findByText("Newest from Renata"));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    return { server, dialog, box: within(dialog).getByPlaceholderText(copy("steward.threadPlaceholder")) };
  }
  async function sendTwice({ server, dialog, box }) {
    fireEvent.change(box, { target: { value: WORDS } });
    fireEvent.submit(box.closest("form"));
    const alert = await within(dialog).findByText(copy("offline.unconfirmedMessage"), { exact: false, selector: ".composer-not-sent" });
    expect(box).toHaveValue(WORDS);
    fireEvent.click(within(alert).getByRole("button", { name: copy("inbox.notSentRetry") }));
    await waitFor(() => expect(server.calls).toHaveLength(2));
    await waitFor(() => expect(box).toHaveValue(""));
    expect(dialog.querySelector(".composer-not-sent")).toBeNull();
    await waitFor(() => expect([...dialog.querySelectorAll("article, .inbox-scheduled__row")].filter((row) => row.textContent.includes(WORDS))).toHaveLength(1));
  }

  it("send_steward_reply: stores and shows one reply", async () => {
    const page = await open();
    await sendTwice(page);
    expectOneMessage(page.server, "send_steward_reply");
  });

  it("send_steward_resource: shares the document once", async () => {
    const page = await open();
    fireEvent.change(within(page.dialog).getByLabelText(copy("inbox.shareResource")), { target: { value: "document-1" } });
    await sendTwice(page);
    expectOneMessage(page.server, "send_steward_resource");
  });

  it("schedule_member_message: schedules one reply", async () => {
    const page = await open();
    fireEvent.change(page.dialog.querySelector('.thread-composer input[type="datetime-local"]'), { target: { value: "2099-11-10T09:00" } });
    await sendTwice(page);
    expectOneMessage(page.server, "schedule_member_message");
  });
});
