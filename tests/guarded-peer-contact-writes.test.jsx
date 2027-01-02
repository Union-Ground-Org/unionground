// BUG-UNIONGROUND-WEB-LATE-PEER-WRITE-PUBLISHES-AFTER-ACCOUNT-CHANGE-20261204
// (#12251): a private reply, contact request, request answer or block whose
// answer lands after the account changed must publish nothing: not into the
// Messages peer projection (and its page-wide device-parity store), and not
// into App's data.peerContact through onPeerContactChange. App runs each of
// these writes under the member operation captured at the press, as it
// already runs the first message to an officer. These open the real Messages
// view on fixture data with the real session guard and the same wrapper App
// uses, change the account while each answer is in flight, then let it land.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { createSessionGuard } from "../src/lib/sessionGuard.js";
import { GUARDED_PEER_CONTACT_WRITES, guardPeerContactWrites } from "../src/features/messaging/guardedPeerContactApi.js";
import { MessagesView } from "../src/views/MessagesView.jsx";

const conversation = { id: "peer-tamarack", peerName: "Alex Rivera", peerInitials: "AR", state: "open", updatedAt: "2026-12-04T12:00:00Z",
  messages: [{ id: "m-1", sentByMe: false, body: "Earlier words stay readable", createdAt: "2026-12-04T11:59:00Z" }] };

function deferred() {
  let settle;
  const promise = new Promise((resolve) => { settle = resolve; });
  return { promise, settle };
}

let memberSeq = 0;
beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({}, "", "/m/messages");
  memberSeq += 1;
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

// One signed-in member, the session guard App keeps, and a raw api whose
// every write waits until the test lets its answer land.
function openMessages({ incoming = [], conversations = [conversation] } = {}) {
  const memberId = `tamarack-member-${memberSeq}`;
  const guard = createSessionGuard();
  guard.beginSession(memberId);
  const pending = {};
  const raw = Object.fromEntries(GUARDED_PEER_CONTACT_WRITES.map((name) => [name, vi.fn(() => {
    pending[name] = deferred();
    return pending[name].promise;
  })]));
  // What App hands Messages: the writes under the operation captured for
  // this member and session generation.
  const api = guardPeerContactWrites(raw, guard.captureOperation(memberId, guard.generation));
  const onPeerContactChange = vi.fn();
  const data = { member: { id: memberId }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] },
    peerContact: { available: true, canRequest: true, code: "UG-0123456789ABCDEF0123", incoming, outgoing: [], conversations } };
  render(<LanguageProvider lang="en"><MessagesView data={data} desktop onSendMessage={vi.fn()} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()}
    onOpenTopics={vi.fn()} peerContactApi={api} onPeerContactChange={onPeerContactChange} /></LanguageProvider>);
  fireEvent.click(screen.getByRole("button", { name: /^Contacts/ }));
  return { guard, raw, pending, onPeerContactChange };
}

const anotherAccountSignsIn = (guard) => { guard.beginSession(`another-member-${memberSeq}`); };

async function startReply() {
  fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
  const box = await screen.findByLabelText("Write a private message to a coworker…");
  fireEvent.change(box, { target: { value: "See you at the meeting." } });
  fireEvent.submit(box.closest("form"));
}
const replyAnswer = { message: { id: "m-late", sentByMe: true, body: "See you at the meeting.", createdAt: "2026-12-04T13:00:00Z" } };

async function startBlock() {
  fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
  await screen.findByLabelText("Write a private message to a coworker…");
  fireEvent.click(screen.getByRole("button", { name: "Block Alex Rivera" }));
  fireEvent.click(screen.getByRole("button", { name: "Block" }));
}

function startRequest() {
  const code = screen.getByLabelText("Another coworker's contact code");
  fireEvent.change(code, { target: { value: "UG-ABCDEF0123456789ABCD" } });
  fireEvent.submit(code.closest("form"));
}

const incoming = [{ id: "request-1", requesterName: "Jordan Lee", requesterInitials: "JL", createdAt: "2026-12-04T12:30:00Z" }];
const acceptAnswer = { accepted: true, conversation: { id: "peer-new", peerName: "Jordan Lee", peerInitials: "JL", state: "open", updatedAt: "2026-12-04T13:00:00Z", messages: [] } };

const writes = [
  ["a private reply", "send", {}, startReply, replyAnswer],
  ["a block", "setBlock", {}, startBlock, { id: "peer-tamarack", state: "blocked_by_viewer" }],
  ["a contact request", "request", {}, startRequest, { requested: true, id: "outgoing-late", createdAt: "2026-12-04T13:00:00Z" }],
  ["a request answer", "respond", { incoming }, () => fireEvent.click(screen.getByRole("button", { name: "Accept" })), acceptAnswer],
];

describe("a private two-person write answered after the account changed", () => {
  it.each(writes)("publishes nothing for %s", async (_label, name, options, start, answer) => {
    const { guard, raw, pending, onPeerContactChange } = openMessages(options);
    await start();
    await waitFor(() => expect(raw[name]).toHaveBeenCalledTimes(1));
    anotherAccountSignsIn(guard);
    await act(async () => { pending[name].settle(answer); });
    await act(async () => {});
    expect(onPeerContactChange).not.toHaveBeenCalled();
    expect(screen.queryByText("See you at the meeting.", { selector: ".inbox-msg p" })).not.toBeInTheDocument();
    expect(screen.queryByText("You blocked Alex Rivera. Neither of you can send messages here.")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Pending ·/)).not.toBeInTheDocument();
  });
});

describe("a private two-person write answered in the same session", () => {
  it.each(writes)("still publishes %s", async (_label, name, options, start, answer) => {
    const { raw, pending, onPeerContactChange } = openMessages(options);
    await start();
    await waitFor(() => expect(raw[name]).toHaveBeenCalledTimes(1));
    await act(async () => { pending[name].settle(answer); });
    await waitFor(() => expect(onPeerContactChange).toHaveBeenCalled());
  });

  it("shows the confirmed reply in the conversation", async () => {
    const { pending } = openMessages();
    await startReply();
    await waitFor(() => expect(pending.send).toBeDefined());
    await act(async () => { pending.send.settle(replyAnswer); });
    expect(await screen.findByText("See you at the meeting.", { selector: ".inbox-msg p" })).toBeInTheDocument();
  });
});

// #12253: after a new sign-in as the same person, the earlier
// session's late confirmed reply resolves to nothing, and its handler reads
// that as an unconfirmed send. It must not replace the new session's own
// failure for the same conversation: the new draft keeps its text and its
// error when its reader is reopened.
describe("a late reply from an earlier session of the same person", () => {
  it("leaves the new session's rejected reply showing its error when the reader is reopened", async () => {
    const memberId = `tamarack-member-${memberSeq}`;
    const data = { member: { id: memberId }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] },
      peerContact: { available: true, canRequest: true, code: "UG-0123456789ABCDEF0123", incoming: [], outgoing: [], conversations: [conversation] } };
    const guard = createSessionGuard();
    const show = (api) => {
      render(<LanguageProvider lang="en"><MessagesView data={data} desktop onSendMessage={vi.fn()} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()}
        onOpenTopics={vi.fn()} peerContactApi={api} onPeerContactChange={vi.fn()} /></LanguageProvider>);
      fireEvent.click(screen.getByRole("button", { name: /^Contacts/ }));
      fireEvent.click(screen.getByRole("button", { name: /Alex Rivera/ }));
      return screen.findByLabelText("Write a private message to a coworker…");
    };

    // The earlier session: a reply whose answer is still on its way.
    guard.beginSession(memberId);
    const late = deferred();
    const earlierSend = vi.fn(() => late.promise);
    const earlier = await show(guardPeerContactWrites({ send: earlierSend }, guard.captureOperation(memberId, guard.generation)));
    fireEvent.change(earlier, { target: { value: "See you at the meeting." } });
    fireEvent.submit(earlier.closest("form"));
    await waitFor(() => expect(earlierSend).toHaveBeenCalledTimes(1));

    // Sign out and sign in again as the same person, as App does.
    cleanup();
    guard.beginSession(null);
    endMessageDraftSession();
    guard.beginSession(memberId);
    const refused = Object.assign(new Error("message unavailable"), { code: "22023" });
    const api = guardPeerContactWrites({ send: vi.fn(async () => { throw refused; }) }, guard.captureOperation(memberId, guard.generation));
    const box = await show(api);
    fireEvent.change(box, { target: { value: "Running late, start without me." } });
    fireEvent.submit(box.closest("form"));
    const error = t("en", "inbox.peerMessageError");
    expect(await screen.findByText(error)).toBeInTheDocument();

    // The earlier session's reply was saved; its answer lands now.
    await act(async () => { late.settle({ message: { id: "m-late", sentByMe: true, body: "See you at the meeting.", createdAt: "2026-12-04T13:00:00Z" } }); });
    await act(async () => {});

    // The new draft's reader, reopened, still has its text and its error.
    cleanup();
    const reopened = await show(api);
    expect(reopened).toHaveValue("Running late, start without me.");
    expect(screen.getByText(error)).toBeInTheDocument();
  });
});

describe("the guard App puts on the peer contact api", () => {
  it("leaves reads and other members unchanged and refuses nothing in the same session", async () => {
    const guard = createSessionGuard();
    guard.beginSession("tamarack-member");
    const list = vi.fn();
    const send = vi.fn(async () => "answer");
    const api = guardPeerContactWrites({ list, send }, guard.captureOperation("tamarack-member", guard.generation));
    expect(api.list).toBe(list);
    await expect(api.send("peer", "hi", "key")).resolves.toBe("answer");
    expect(send).toHaveBeenCalledWith("peer", "hi", "key");
    expect(guardPeerContactWrites(null, guard.captureOperation())).toBeNull();
  });

  it("is what App hands Messages, under this session's member operation", () => {
    const app = readFileSync(resolve(process.cwd(), "src/App.jsx"), "utf8");
    expect(app).toContain('import { guardPeerContactWrites } from "./features/messaging/guardedPeerContactApi.js";');
    expect(app).toMatch(/const messagesPeerContactApi = useMemo\(\(\) => guardPeerContactWrites\(demoActive \? demoPeerContactApi : confirmPeerContactReadWrites\(practicePeerApi,/);
    expect(app).toMatch(/const peerReadRegistry = useMemo\([\s\S]*?reads: new Map\(\)[\s\S]*?\[memberOperation\]\)/);
    expect(app).toContain("reads: peerReadRegistry.reads");
    const messages = app.slice(app.indexOf("messages: <><MessagesView "));
    expect(messages.slice(0, messages.indexOf("/>"))).toContain("peerContactApi={messagesPeerContactApi}");
  });
});
