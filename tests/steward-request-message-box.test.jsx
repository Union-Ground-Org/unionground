// #16003: the first message to the member of a request this Steward holds, from
// the desk's own request dialog.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { loadStewardRequests, sendStewardRequestMessage } from "../src/lib/memberApi.js";
import { isConfirmedRefusal, isUnansweredWrite } from "../src/lib/outbox.js";
import { StewardView } from "../src/views/StewardView.jsx";

afterEach(cleanup);

const held = { id: "req-2", memberName: "Devon Pratt", memberInitials: "DP", lessonLabel: "", status: "acknowledged", heldByMe: true, createdAt: "2026-07-18T14:00:00Z" };
const messageId = "7b656aee-75ec-40ca-972a-c06154acecea";
const conversationId = "c9de0db5-d368-4329-afa1-cdbcb0be97e2";
const stored = { messageId, conversationId };
const replay = { messageId, conversationId: null };
const refusal = (details) => Object.assign(new Error("Send steward request message: refused"), { code: "42501", details });
const lost = () => Object.assign(new Error("TypeError: Failed to fetch"), { code: "" });

function desk(item = held, messageRequest = vi.fn().mockResolvedValue(stored)) {
  const thread = { id: "conv-1", memberName: "Renata Cole", memberInitials: "RC", preview: "They mandated me again.", updatedAt: "2026-07-21T09:00:00Z", awaitingReply: false,
    messages: [{ id: "m-1", sender_kind: "steward", sender_name: "Chapter steward", body: "I have your request.", created_at: "2026-07-21T09:00:00Z" }] };
  const page = { rows: [], nextCursor: null, total: 0 };
  return {
    loadDesk: vi.fn(async () => ({ caseload: [], queue: [item], queueCursor: null, queueTotal: 1, threads: [thread], threadsCursor: null, threadsTotal: 1,
      broadcasts: [], broadcastsCursor: null, broadcastsTotal: 0, formsInbox: [], formsCursor: null, formsTotal: 0, kpis: { openRequests: 1, awaitingReply: 0 } })),
    loadRequests: vi.fn(async () => page), loadThreads: vi.fn(async () => page), loadForms: vi.fn(async () => page), loadBroadcasts: vi.fn(async () => page),
    loadThreadMessages: vi.fn(async () => ({ messages: thread.messages, earlierCursor: null, total: 1 })),
    listContactNotes: vi.fn(async () => []), listScheduled: vi.fn(async () => []), reply: vi.fn(), triage: vi.fn(async () => ({})), messageRequest,
  };
}
const data = { member: { id: "steward-1", organizationId: "org-1", chapterId: "chapter-a", chapterName: "Chapter A", initials: "SO" }, roles: ["steward"], events: [], product: { documents: [] } };
const onNotice = vi.fn();
afterEach(() => onNotice.mockClear());

function App({ api, lang = "en", scope = "one", page = true }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={onNotice}>{page ? <StewardView data={data} api={api} onNotice={onNotice} /> : <p>Elsewhere</p>}</KeptDraftsProvider></LanguageProvider>;
}
async function openRequest(name = "Devon Pratt") {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog", { name });
}
const box = (dialog, lang = "en") => within(dialog).queryByRole("textbox", { name: translate(lang, "steward.requestMessageLabel") });
const write = (dialog, value) => fireEvent.change(box(dialog), { target: { value } });
const press = (dialog, lang = "en") => fireEvent.click(within(dialog).getByRole("button", { name: translate(lang, "steward.requestMessageSend") }));

it("sends one message on two presses, says so, empties the box and reads the desk again", async () => {
  let answer;
  const api = desk(held, vi.fn(() => new Promise((resolve) => { answer = resolve; })));
  render(<App api={api} />);
  const dialog = await openRequest();
  write(dialog, "  Thursday works  ");
  press(dialog);
  press(dialog);
  await act(async () => answer(stored));
  expect(api.messageRequest).toHaveBeenCalledTimes(1);
  expect(api.messageRequest).toHaveBeenCalledWith("req-2", "Thursday works", expect.stringMatching(/^[0-9a-f-]{36}$/));
  await waitFor(() => expect(box(dialog)).toHaveValue(""));
  expect(onNotice).toHaveBeenCalledWith("Message sent.");
  await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
});

it.each([false, true])("retires a confirmed send while keeping later edits (away when confirmed: %s)", async (away) => {
  let answer;
  const api = desk(held, vi.fn().mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; })).mockResolvedValue(stored));
  const view = render(<App api={api} />);
  let dialog = await openRequest();
  write(dialog, "Ready");
  press(dialog);
  write(dialog, "Ready tomorrow");
  if (away) view.rerender(<App api={api} page={false} />);
  await act(async () => answer(stored));
  if (away) {
    view.rerender(<App api={api} />);
    dialog = await openRequest();
  }
  expect(box(dialog)).toHaveValue("Ready tomorrow");
  write(dialog, "Ready");
  press(dialog);
  await waitFor(() => expect(api.messageRequest).toHaveBeenCalledTimes(2));
  const [first, second] = api.messageRequest.mock.calls;
  expect(second).toEqual(["req-2", "Ready", expect.any(String)]);
  expect(second[2]).not.toBe(first[2]);
});

// Where the Steward is when the answer comes, and whether an earlier message is still unanswered.
it.each([["here", false], ["away", false], ["back", false], ["here", true], ["away", true], ["back", true]])("empties the box when the sent words were changed and typed back during the send (%s, earlier unanswered: %s)", async (where, earlier) => {
  let answer;
  const messageRequest = vi.fn();
  if (earlier) messageRequest.mockRejectedValueOnce(lost());
  messageRequest.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; })).mockResolvedValue(stored);
  const api = desk(held, messageRequest);
  const view = render(<App api={api} />);
  let dialog = await openRequest();
  if (earlier) {
    write(dialog, "Friday works");
    press(dialog);
    await within(dialog).findByRole("alert");
  }
  write(dialog, "Ready");
  press(dialog);
  write(dialog, "Ready ");
  if (where !== "here") view.rerender(<App api={api} page={false} />);
  if (where === "back") {
    view.rerender(<App api={api} />);
    dialog = await openRequest();
    write(dialog, "Ready tomorrow");
  }
  if (where !== "away") write(dialog, "Ready");
  await act(async () => answer(stored));
  if (where === "away") {
    view.rerender(<App api={api} />);
    dialog = await openRequest();
  }
  await waitFor(() => expect(box(dialog)).toHaveValue(""));
  const calls = messageRequest.mock.calls.length;
  press(dialog);
  expect(messageRequest).toHaveBeenCalledTimes(calls);
  if (!earlier) return;
  // The unanswered message keeps its key.
  write(dialog, "Friday works");
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Look in Messages before you send again.");
  press(dialog);
  await waitFor(() => expect(messageRequest).toHaveBeenCalledTimes(calls + 1));
  expect(messageRequest.mock.calls.at(-1)).toEqual(messageRequest.mock.calls[0]);
});

it("never calls a lost answer unsent, and sends the same words under the same key and new words under a new one", async () => {
  const api = desk(held, vi.fn().mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost()).mockResolvedValue(stored));
  render(<App api={api} />);
  const dialog = await openRequest();
  write(dialog, "Thursday works");
  press(dialog);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Look in Messages before you send again.");
  expect(box(dialog)).toHaveValue("Thursday works");
  press(dialog);
  await waitFor(() => expect(api.messageRequest).toHaveBeenCalledTimes(2));
  await within(dialog).findByRole("alert");
  write(dialog, "Friday works");
  press(dialog);
  await waitFor(() => expect(api.messageRequest).toHaveBeenCalledTimes(3));
  const keys = api.messageRequest.mock.calls.map((call) => call[2]);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});

it("keeps the words and the key when the dialog closes or the page is left, and gives them to nobody else", async () => {
  const api = desk(held, vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue(stored));
  const view = render(<App api={api} />);
  let dialog = await openRequest();
  write(dialog, "Thursday works");
  press(dialog);
  await within(dialog).findByRole("alert");
  fireEvent.click(within(dialog).getAllByRole("button", { name: /^Close$/ })[0]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  dialog = await openRequest();
  expect(box(dialog)).toHaveValue("Thursday works");
  expect(within(dialog).getByRole("alert")).toHaveTextContent(translate("en", "steward.requestMessageUnconfirmed"));
  view.rerender(<App api={api} page={false} />);
  view.rerender(<App api={api} />);
  dialog = await openRequest();
  expect(box(dialog)).toHaveValue("Thursday works");
  expect(within(dialog).getByRole("alert")).toHaveTextContent(translate("en", "steward.requestMessageUnconfirmed"));
  expect(api.messageRequest).toHaveBeenCalledTimes(1);
  press(dialog);
  await waitFor(() => expect(api.messageRequest).toHaveBeenCalledTimes(2));
  expect(api.messageRequest.mock.calls[1][2]).toBe(api.messageRequest.mock.calls[0][2]);
  await waitFor(() => expect(box(dialog)).toHaveValue(""));
  write(dialog, "Something private");
  view.rerender(<App api={api} scope="another person" page={false} />);
  view.rerender(<App api={api} scope="another person" />);
  expect(box(await openRequest())).toHaveValue("");
});

it.each(["en", "es"])("says when the request is no longer theirs, without naming a block, and keeps the words (%s)", async (lang) => {
  const api = desk(held, vi.fn().mockRejectedValue(refusal("steward_request_message_unavailable")));
  render(<App api={api} lang={lang} />);
  const dialog = await openRequest();
  fireEvent.change(box(dialog, lang), { target: { value: "Hello" } });
  press(dialog, lang);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(translate(lang, "steward.requestMessageRefused"));
  expect(box(dialog, lang)).toHaveValue("Hello");
});

it("shows no box on a request this Steward does not hold, one that is closed, or a server that does not answer the question", async () => {
  for (const item of [{ ...held, heldByMe: undefined }, { ...held, status: "closed" }]) {
    render(<App api={desk(item)} />);
    expect(box(await openRequest())).toBeNull();
    cleanup();
  }
});

it.each(["en", "es"])("keeps the conversation and the reply on screen when the request has ended, and says why (%s)", async (lang) => {
  const api = desk();
  api.reply.mockRejectedValue(Object.assign(new Error("Send steward reply: conversation unavailable"), { code: "22023", details: "steward_request_ended" }));
  render(<App api={api} lang={lang} />);
  fireEvent.click(await screen.findByText("They mandated me again."));
  const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
  fireEvent.change(within(dialog).getByPlaceholderText(translate(lang, "steward.threadPlaceholder")), { target: { value: "One more thing" } });
  fireEvent.click(within(dialog).getByRole("button", { name: translate(lang, "steward.threadSend") }));
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(translate(lang, "rpcError.steward_request_ended"));
  expect(within(dialog).getByDisplayValue("One more thing")).toBeInTheDocument();
  expect(within(dialog).getByText("I have your request.")).toBeInTheDocument();
});

it.each([
  ["no response", null],
  ["no data", { data: null, error: null }],
  ["a boolean", { data: true, error: null }],
  ["an array", { data: [stored], error: null }],
  ["only a conversation", { data: { conversationId }, error: null }],
  ["only a message", { data: { messageId }, error: null }],
  ["an undefined conversation", { data: { messageId, conversationId: undefined }, error: null }],
  ["a blank ID", { data: { messageId: "  ", conversationId }, error: null }],
  ["a numeric ID", { data: { messageId: 1, conversationId }, error: null }],
  ["a non-UUID message", { data: { messageId: "m1", conversationId }, error: null }],
  ["a non-UUID replay", { data: { messageId: "m1", conversationId: null }, error: null }],
  ["a non-UUID conversation", { data: { messageId, conversationId: "c1" }, error: null }],
  ["an invalid conversation", { data: { messageId, conversationId: false }, error: null }],
  ["an unsuccessful status", { status: 504, data: stored, error: null }],
  ["a practice result", { data: { practice: true, ...stored }, error: null }],
])("leaves a live first send unconfirmed for %s", async (_name, result) => {
  const rpc = vi.fn(async () => result);
  await expect(sendStewardRequestMessage({ rpc }, "req-2", "Hello", "key-1")).rejects.toMatchObject({
    details: "steward_request_message_unconfirmed",
  });
  expect(rpc).toHaveBeenCalledTimes(1);
});

it.each([conversationId, null])("accepts a stored first message even on replay (conversation: %s)", async (id) => {
  const receipt = { messageId, conversationId: id };
  const rpc = vi.fn(async () => ({ data: receipt, error: null }));
  expect(await sendStewardRequestMessage({ rpc }, "req-2", "Hello", "key-1")).toEqual(receipt);
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("keeps the draft and key until a deliberate send confirms the missing receipt", async () => {
  const rpc = vi.fn().mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValue({ data: replay, error: null });
  const api = desk(held, (...args) => sendStewardRequestMessage({ rpc }, ...args));
  render(<App api={api} />);
  const dialog = await openRequest();
  write(dialog, "  Thursday works  ");
  press(dialog);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(translate("en", "steward.requestMessageUnconfirmed"));
  expect(box(dialog)).toHaveValue("  Thursday works  ");
  expect(onNotice).not.toHaveBeenCalledWith("Message sent.");
  expect(api.loadDesk).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledTimes(1);
  const key = rpc.mock.calls[0][1].p_operation_id;
  expect(key).toEqual(expect.any(String));
  press(dialog);
  await waitFor(() => expect(box(dialog)).toHaveValue(""));
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  expect(onNotice).toHaveBeenCalledWith("Message sent.");
});

it.each([false, true])("restores the warning and exact draft for an incomplete receipt (away at reply: %s)", async (away) => {
  let answer;
  const rpc = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }))
    .mockResolvedValue({ data: replay, error: null });
  const api = desk(held, (...args) => sendStewardRequestMessage({ rpc }, ...args));
  const view = render(<App api={api} />);
  let dialog = await openRequest();
  write(dialog, "  Thursday works  ");
  press(dialog);
  if (away) view.rerender(<App api={api} page={false} />);
  await act(async () => answer({ data: { messageId }, error: null }));
  if (!away) view.rerender(<App api={api} page={false} />);
  view.rerender(<App api={api} lang="es" />);
  dialog = await openRequest();
  expect(box(dialog, "es")).toHaveValue("  Thursday works  ");
  expect(within(dialog).getByRole("alert")).toHaveTextContent(translate("es", "steward.requestMessageUnconfirmed"));
  expect(onNotice).not.toHaveBeenCalledWith("Message sent.");
  expect(api.loadDesk).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenCalledTimes(1);
  press(dialog, "es");
  await waitFor(() => expect(box(dialog, "es")).toHaveValue(""));
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  expect(onNotice).toHaveBeenCalledWith(translate("es", "steward.requestMessageSent"));
  expect(within(dialog).queryByRole("alert")).toBeNull();
  view.rerender(<App api={api} page={false} />);
  view.rerender(<App api={api} />);
  dialog = await openRequest();
  expect(box(dialog)).toHaveValue("");
  expect(within(dialog).queryByRole("alert")).toBeNull();
});

it("ties a late warning to the attempted words, not newer edits or another person", async () => {
  let reject;
  const api = desk(held, vi.fn(() => new Promise((_, fail) => { reject = fail; })));
  const view = render(<App api={api} />);
  let dialog = await openRequest();
  write(dialog, "Ready");
  press(dialog);
  write(dialog, "Ready tomorrow");
  await act(async () => reject(lost()));
  expect(box(dialog)).toHaveValue("Ready tomorrow");
  expect(within(dialog).queryByRole("alert")).toBeNull();
  write(dialog, "  Ready  ");
  expect(within(dialog).getByRole("alert")).toHaveTextContent(translate("en", "steward.requestMessageUnconfirmed"));
  view.rerender(<App api={api} scope="another person" page={false} />);
  view.rerender(<App api={api} scope="another person" />);
  dialog = await openRequest();
  expect(box(dialog)).toHaveValue("");
  write(dialog, "Ready");
  expect(within(dialog).queryByRole("alert")).toBeNull();
  expect(api.messageRequest).toHaveBeenCalledTimes(1);
});

it.each([[500, false], [504, true]])("distinguishes a first-send rollback from a lost gateway answer (HTTP %i)", async (status, unanswered) => {
  const error = { code: "57014", message: "canceling statement due to statement timeout" };
  const rpc = vi.fn(async () => ({ status, data: null, error }));
  const failure = await sendStewardRequestMessage({ rpc }, "req-2", "  Hello  ", "key-1").catch((cause) => cause);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("send_steward_request_message", { p_request_id: "req-2", p_body: "Hello", p_operation_id: "key-1" });
  expect(isUnansweredWrite(failure)).toBe(unanswered);
  expect(isConfirmedRefusal(failure)).toBe(!unanswered);
});

it("asks the server which requests are the Steward's own, and only about acknowledged ones", async () => {
  const rows = [{ id: "a", status: "acknowledged" }, { id: "b", status: "acknowledged" }, { id: "c", status: "requested" }];
  const client = (answer) => ({
    rpc: vi.fn(async (name) => (name === "list_steward_requests" ? { data: rows, error: null } : answer)),
    from: () => ({ select: () => ({ in: async () => ({ data: [], error: null }), then: (done) => Promise.resolve({ data: [], error: null }).then(done) }) }),
  });
  const own = client({ data: [{ request_id: "b", conversation_id: "C9" }], error: null });
  expect((await loadStewardRequests(own)).rows.map((row) => [row.heldByMe, row.conversationId])).toEqual([[undefined, undefined], [true, "C9"], [undefined, undefined]]);
  expect(own.rpc).toHaveBeenCalledWith("list_steward_requests_i_hold", { p_request_ids: ["a", "b"] });
  // Before the migration is applied the function is missing, whichever way the
  // server says so. Nothing is offered, so the desk looks as it does today.
  for (const code of ["PGRST202", "42883"]) {
    const early = client({ data: null, error: { code, message: "not found" } });
    expect((await loadStewardRequests(early)).rows.map((row) => row.heldByMe)).toEqual([undefined, undefined, undefined]);
  }
  const rpc = vi.fn(async () => ({ data: stored, error: null }));
  await sendStewardRequestMessage({ rpc }, "req-2", "  Hello  ", "key-1");
  expect(rpc).toHaveBeenCalledWith("send_steward_request_message", { p_request_id: "req-2", p_body: "Hello", p_operation_id: "key-1" });
});

it.each([
  ["en", { code: "42501", details: "steward_request_message_unavailable" }, "steward.requestMessageRefused"],
  ["es", { code: "42501", message: "authentication required" }, "rpcError.authenticationRequired"],
  ["en", { code: "22023", message: "invalid message" }, "steward.requestMessageRetryRefused"],
])("keeps an earlier warning alongside a refused retry until confirmation (%s, %o)", async (lang, error, reason) => {
  const rpc = vi.fn().mockRejectedValueOnce(lost())
    .mockResolvedValueOnce({ status: 400, data: null, error })
    .mockResolvedValue({ data: replay, error: null });
  const api = desk(held, (...args) => sendStewardRequestMessage({ rpc }, ...args));
  const view = render(<App api={api} lang={lang} />);
  let dialog = await openRequest();
  const warning = translate(lang, "steward.requestMessageUnconfirmed");
  fireEvent.change(box(dialog, lang), { target: { value: "  Thursday  " } });
  press(dialog, lang);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(warning);
  await act(async () => press(dialog, lang));
  const checkRefusal = () => {
    const alert = within(dialog).getByRole("alert");
    expect(alert).toHaveTextContent(translate(lang, "steward.requestMessageEarlier"));
    expect(alert).not.toHaveTextContent(warning);
    expect(alert).not.toHaveTextContent(translate(lang, "steward.requestMessageFailed"));
    expect(alert).toHaveTextContent(translate(lang, reason));
    expect(box(dialog, lang)).toHaveValue("  Thursday  ");
  };
  checkRefusal();
  view.rerender(<App api={api} lang={lang} page={false} />);
  view.rerender(<App api={api} lang={lang} />);
  dialog = await openRequest();
  checkRefusal();
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  expect(onNotice).not.toHaveBeenCalledWith(translate(lang, "steward.requestMessageSent"));
  press(dialog, lang);
  await waitFor(() => expect(box(dialog, lang)).toHaveValue(""));
  expect(within(dialog).queryByRole("alert")).toBeNull();
  expect(onNotice).toHaveBeenCalledWith(translate(lang, "steward.requestMessageSent"));
  expect(rpc).toHaveBeenCalledTimes(3);
  expect(rpc.mock.calls[2]).toEqual(rpc.mock.calls[0]);
});

it.each([false, true])("keeps a late refusal off unrelated edits (earlier unanswered send: %s)", async (retry) => {
  let reject;
  const send = vi.fn(() => new Promise((_, fail) => { reject = fail; }));
  if (retry) send.mockRejectedValueOnce(lost());
  const api = desk(held, send);
  render(<App api={api} />);
  const dialog = await openRequest();
  write(dialog, "Ready");
  if (retry) {
    press(dialog);
    await within(dialog).findByRole("alert");
  }
  press(dialog);
  write(dialog, "Ready tomorrow");
  await act(async () => reject(refusal("steward_request_message_unavailable")));
  expect(box(dialog)).toHaveValue("Ready tomorrow");
  expect(within(dialog).queryByRole("alert")).toBeNull();
  write(dialog, "  Ready  ");
  const alert = within(dialog).getByRole("alert");
  expect(alert).toHaveTextContent(translate("en", "steward.requestMessageRefused"));
  if (retry) expect(alert).toHaveTextContent(translate("en", "steward.requestMessageEarlier"));
  else expect(alert).not.toHaveTextContent(translate("en", "steward.requestMessageUnconfirmed"));
  expect(send).toHaveBeenCalledTimes(retry ? 2 : 1);
});

it.each([false, true])("keeps the unresolved key across clearing, closing and retyping (pending at close: %s)", async (pending) => {
  let reject;
  const send = vi.fn().mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
    .mockResolvedValue(replay);
  const api = desk(held, send);
  render(<App api={api} />);
  let dialog = await openRequest();
  write(dialog, "Ready");
  press(dialog);
  if (!pending) await act(async () => reject(lost()));
  write(dialog, "");
  expect(within(dialog).queryByRole("alert")).toBeNull();
  fireEvent.click(within(dialog).getAllByRole("button", { name: /^Close$/ })[0]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  if (pending) await act(async () => reject(lost()));
  dialog = await openRequest();
  expect(box(dialog)).toHaveValue("");
  expect(within(dialog).queryByRole("alert")).toBeNull();
  write(dialog, "  Ready  ");
  expect(within(dialog).getByRole("alert")).toHaveTextContent(translate("en", "steward.requestMessageUnconfirmed"));
  expect(send).toHaveBeenCalledTimes(1);
  press(dialog);
  await waitFor(() => expect(box(dialog)).toHaveValue(""));
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
});

it.each([
  ["receipt naming another request", { status: 200, data: { ...stored, requestId: "req-1" }, error: null }],
  ["replay naming another operation", { status: 200, data: { ...replay, operationId: "old-key" }, error: null }],
  ["accepted, still processing", { status: 202, data: stored, error: null }],
  ["no content with stale data", { status: 204, data: stored, error: null }],
  ["undecodable HTTP 200", { status: 200, data: null, error: { message: "{" } }],
  ["contradictory HTTP 201", { status: 201, data: null, error: { code: "42501", message: "refused" } }],
  ["connection failure", { status: 0, data: null, error: { code: "08006", message: "connection closed" } }],
  ["unknown driver error", { data: null, error: { code: "PGRST001", message: "connection lost" } }],
  ["exception without a response", null],
])("treats an unproven transport result as unanswered: %s", async (_name, result) => {
  const rpc = vi.fn();
  if (result) rpc.mockResolvedValueOnce(result);
  else rpc.mockRejectedValueOnce(new Error("response interrupted"));
  rpc.mockResolvedValue({ data: replay, error: null });
  const api = desk(held, (...args) => sendStewardRequestMessage({ rpc }, ...args));
  render(<App api={api} />);
  const dialog = await openRequest();
  write(dialog, "  Ready  ");
  press(dialog);
  const alert = await within(dialog).findByRole("alert");
  expect(alert).toHaveTextContent(translate("en", "steward.requestMessageUnconfirmed"));
  expect(alert).not.toHaveTextContent(translate("en", "steward.requestMessageFailed"));
  expect(box(dialog)).toHaveValue("  Ready  ");
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(api.loadDesk).toHaveBeenCalledTimes(1);
  expect(onNotice).not.toHaveBeenCalledWith("Message sent.");
  press(dialog);
  await waitFor(() => expect(box(dialog)).toHaveValue(""));
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
});

it.each(["en", "es"])("retains A through a confirmed B while away, without advising a resend on refusal (%s)", async (lang) => {
  let finish;
  const rpc = vi.fn().mockResolvedValueOnce({ data: null, error: null })
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce({ status: 403, data: null, error: { code: "42501", details: "steward_request_message_unavailable" } })
    .mockResolvedValue({ data: replay, error: null });
  const api = desk(held, (...args) => sendStewardRequestMessage({ rpc }, ...args));
  const view = render(<App api={api} lang={lang} />);
  let dialog = await openRequest();
  const edit = (value) => fireEvent.change(box(dialog, lang), { target: { value } });
  edit("  A  ");
  await act(async () => press(dialog, lang));
  edit("B");
  press(dialog, lang);
  view.rerender(<App api={api} lang={lang} page={false} />);
  await act(async () => finish({ data: stored, error: null }));
  view.rerender(<App api={api} lang={lang} />);
  dialog = await openRequest();
  expect(box(dialog, lang)).toHaveValue("");
  edit("A");
  expect(within(dialog).getByRole("alert")).toHaveTextContent(translate(lang, "steward.requestMessageUnconfirmed"));
  expect(rpc).toHaveBeenCalledTimes(2);
  await act(async () => press(dialog, lang));
  const notice = within(dialog).getByRole("alert");
  expect(notice).toHaveTextContent(translate(lang, "steward.requestMessageEarlier"));
  expect(notice).toHaveTextContent(translate(lang, "steward.requestMessageRefused"));
  expect(notice).not.toHaveTextContent(translate(lang, "steward.requestMessageUnconfirmed"));
  expect(box(dialog, lang)).toHaveValue("A");
  await act(async () => press(dialog, lang));
  expect(box(dialog, lang)).toHaveValue("");
  const keys = rpc.mock.calls.map(([, payload]) => payload.p_operation_id);
  expect(keys[0]).not.toBe(keys[1]);
  expect(keys).toEqual([keys[0], keys[1], keys[0], keys[0]]);
});

it("does not announce a previous keeper's success or retire another person's attempt", async () => {
  let finish;
  const rpc = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockRejectedValueOnce(lost()).mockResolvedValue({ data: stored, error: null });
  const api = desk(held, (...args) => sendStewardRequestMessage({ rpc }, ...args));
  const view = render(<App api={api} />);
  let dialog = await openRequest();
  write(dialog, "Ready");
  press(dialog);
  view.rerender(<App api={api} scope="other" />);
  dialog = await screen.findByRole("dialog", { name: held.memberName });
  expect(box(dialog)).toHaveValue("");
  write(dialog, "Ready");
  await act(async () => press(dialog));
  await act(async () => finish({ data: stored, error: null }));
  expect(box(dialog)).toHaveValue("Ready");
  expect(within(dialog).getByRole("alert")).toHaveTextContent(translate("en", "steward.requestMessageUnconfirmed"));
  expect(onNotice).not.toHaveBeenCalledWith("Message sent.");
  expect(rpc).toHaveBeenCalledTimes(2);
  await act(async () => press(dialog));
  expect(rpc.mock.calls[0]).not.toEqual(rpc.mock.calls[1]);
  expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[2]);
  expect(box(dialog)).toHaveValue("");
});

it("keeps a late success off the same member's other request and retry", async () => {
  let finish;
  const rpc = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
    .mockRejectedValueOnce(lost()).mockResolvedValue({ status: 200, data: stored, error: null });
  const send = (...args) => sendStewardRequestMessage({ rpc }, ...args);
  const first = desk(held, send);
  const other = desk({ ...held, id: "req-1" }, send);
  const view = render(<App api={first} />);
  let dialog = await openRequest();
  write(dialog, "Ready");
  press(dialog);
  view.rerender(<App api={first} page={false} />);
  view.rerender(<App api={other} />);
  dialog = await openRequest();
  expect(box(dialog)).toHaveValue("");
  write(dialog, "Ready");
  await act(async () => press(dialog));
  await act(async () => finish({ status: 200, data: { ...stored, messageId: "0e679612-67ae-4ac4-8254-aa9e7b397c13" }, error: null }));
  expect(box(dialog)).toHaveValue("Ready");
  expect(within(dialog).getByRole("alert")).toHaveTextContent(translate("en", "steward.requestMessageUnconfirmed"));
  expect(onNotice).not.toHaveBeenCalledWith("Message sent.");
  expect(other.loadDesk).toHaveBeenCalledTimes(1);
  await act(async () => press(dialog));
  expect(box(dialog)).toHaveValue("");
  const calls = rpc.mock.calls.map(([, payload]) => payload);
  expect(calls.map((c) => c.p_request_id)).toEqual(["req-2", "req-1", "req-1"]);
  expect(calls[0].p_operation_id).not.toBe(calls[1].p_operation_id);
  expect(calls[2]).toEqual(calls[1]);
});

// The box goes with the request; what was typed for it does not.
const leaveAsks = () => {
  const names = [];
  window.dispatchEvent(new CustomEvent("sg:before-sign-out", { detail: { hold: (entry) => names.push(entry.name) } }));
  return names;
};
const readAgain = (api, item) => {
  api.loadDesk.mockImplementation(async () => ({ ...(await desk(item).loadDesk()) }));
  api.loadRequests.mockImplementation(async () => ({ rows: [item], nextCursor: null, total: 1 }));
  return { ...api };
};

it.each(["en", "es"])("shows the typed words after the Steward's own Close request, until they are discarded (%s)", async (lang) => {
  const api = desk();
  render(<App api={api} lang={lang} />);
  const dialog = await openRequest();
  fireEvent.change(box(dialog, lang), { target: { value: "Words of mine" } });
  readAgain(api, { ...held, status: "closed", heldByMe: undefined });
  fireEvent.click(within(dialog).getByRole("button", { name: translate(lang, "steward.closeRequest") }));
  fireEvent.click(within(await screen.findByTestId("confirm-action")).getByRole("button", { name: translate(lang, "steward.closeRequest") }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const again = await openRequest();
  expect(box(again, lang)).toBeNull();
  expect(within(again).getByText("Words of mine")).toBeInTheDocument();
  expect(within(again).getByText(translate(lang, "steward.leave.closedMeanwhile"))).toBeInTheDocument();
  expect(leaveAsks()).toHaveLength(1);
  fireEvent.click(within(again).getByRole("button", { name: translate(lang, "leave.discard") }));
  expect(within(again).queryByText("Words of mine")).toBeNull();
  expect(leaveAsks()).toHaveLength(0);
});

it("shows the words when somebody else closes the request or the held list gives no answer, and gives the box back with them", async () => {
  for (const [next, line] of [[{ ...held, status: "closed", heldByMe: undefined }, "steward.leave.closedMeanwhile"], [{ ...held, heldByMe: undefined }, "steward.requestMessageLeft"]]) {
    const api = desk();
    const view = render(<App api={api} />);
    const dialog = await openRequest();
    write(dialog, "Words of mine");
    view.rerender(<App api={readAgain(api, next)} />);
    await waitFor(() => expect(box(screen.getByRole("dialog"))).toBeNull());
    expect(screen.getByText("Words of mine")).toBeInTheDocument();
    expect(screen.getByText(translate("en", line))).toBeInTheDocument();
    view.rerender(<App api={readAgain(api, held)} />);
    await waitFor(() => expect(box(screen.getByRole("dialog"))).toHaveValue("Words of mine"));
    cleanup();
  }
});

it("keeps saying to look in Messages when a request closes after a lost answer, and never calls those words unsent", async () => {
  const api = desk(held, vi.fn().mockRejectedValue(lost()));
  const view = render(<App api={api} />);
  const dialog = await openRequest();
  write(dialog, "Words of mine");
  await act(async () => press(dialog));
  view.rerender(<App api={readAgain(api, { ...held, status: "closed", heldByMe: undefined })} />);
  await waitFor(() => expect(box(screen.getByRole("dialog"))).toBeNull());
  expect(screen.getByText(translate("en", "steward.requestMessageLeftUnconfirmed"))).toBeInTheDocument();
  expect(screen.queryByText(translate("en", "steward.leave.closedMeanwhile"))).toBeNull();
  expect(screen.getByText("Words of mine")).toBeInTheDocument();
});

it("lets go of the words when a send still on its way is confirmed after the request closed", async () => {
  let answer;
  const api = desk(held, vi.fn(() => new Promise((resolve) => { answer = resolve; })));
  const view = render(<App api={api} />);
  const dialog = await openRequest();
  write(dialog, "Words of mine");
  press(dialog);
  view.rerender(<App api={readAgain(api, { ...held, status: "closed", heldByMe: undefined })} />);
  await waitFor(() => expect(box(screen.getByRole("dialog"))).toBeNull());
  expect(screen.getByText("Words of mine")).toBeInTheDocument();
  await act(async () => answer(stored));
  await waitFor(() => expect(screen.queryByText("Words of mine")).toBeNull());
  expect(leaveAsks()).toHaveLength(0);
});

it("offers the chat in the same window right after the first message", async () => {
  const api = desk(held);
  api.loadSourceLanding = vi.fn();
  render(<App api={api} />);
  const dialog = await openRequest();
  expect(within(dialog).queryByRole("button", { name: "Open chat" })).toBeNull();
  write(dialog, "Ready");
  readAgain(api, { ...held, conversationId });
  await act(async () => press(dialog));
  expect(await screen.findByRole("button", { name: "Open chat" })).toBeInTheDocument();
});

it("shows the request list although the held list never answers", async () => {
  vi.useFakeTimers();
  try {
    const rpc = vi.fn((name) => (name === "list_steward_requests_i_hold" ? new Promise(() => {})
      : Promise.resolve({ data: [{ id: "req-2", user_id: "m-1", member_name: "Devon Pratt", status: "acknowledged", total_count: 1 }], error: null })));
    const client = { rpc, from: () => ({ select: async () => ({ data: [], error: null }) }) };
    let result;
    void loadStewardRequests(client).then((value) => { result = value; });
    await vi.advanceTimersByTimeAsync(4_900);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].heldByMe).toBeUndefined();
  } finally { vi.useRealTimers(); }
});
