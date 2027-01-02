import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";
import {
  beginMessageDraftSend, clearMessageDraftRevision, endMessageDraftSend, endMessageDraftSession, forgetOtherMembersDrafts, messageDraftKey,
  messageDraftOperations, messageDraftRevision, messageDraftSendFailure, messageDraftSendPending, readMessageDraft, recordMessageDraftSendFailure,
  restoreMessageDraftRevision, subscribeMessageDraft, writeMessageDraft,
} from "../src/lib/messageDrafts.js";

// BUG-UG-MESSAGES-UNSENT-REPLY-LOST-ON-LEAVING-CONVERSATION-20261201
// (#11150): an unsent steward or two-person reply survives leaving its
// conversation and coming back, belongs to one member, and a send clears only
// the draft revision it carried.

const data = {
  member: { id: "member-1" },
  conversations: [
    { id: "conv-1", sender: "campaign committee member", preview: "First thread", messages: [] },
    { id: "conv-2", sender: "Second steward", preview: "Second thread", messages: [] },
  ],
  broadcasts: [],
  peerContact: { available: true, incoming: [], conversations: [{ id: "peer-1", peerName: "Alex Rivera", peerInitials: "AR", messages: [], updatedAt: "2026-11-29T10:00:00.000Z" }] },
  product: { spaces: [] },
};

const steward = { name: /campaign committee member/, placeholder: "Write a message…" };
const peer = { name: /Alex Rivera/, placeholder: "Private message…" };

function page({ alt, memberData = data, peerContactApi } = {}) {
  return <LanguageProvider lang="en">
    <MessagesView alt={alt} desktop data={memberData} peerContactApi={peerContactApi} onReadConversation={vi.fn()} />
  </LanguageProvider>;
}

const open = ({ name }) => fireEvent.click(screen.getByRole("button", { name }));
const composer = ({ placeholder }) => screen.getByPlaceholderText(placeholder);
// Leave for a different conversation, which unmounts the reader.
const leave = (reader) => open(reader === steward ? peer : steward);

afterEach(() => {
  cleanup();
  forgetOtherMembersDrafts("no-member");
  window.localStorage.clear();
  window.history.replaceState({}, "", "/");
});

describe.each([false, true])("an unsent reply (alt=%s)", (alt) => {
  it.each([["steward", steward], ["two-person", peer]])("keeps a %s reply through leaving and returning, again and again", (_kind, reader) => {
    window.history.replaceState({}, "", "/m/messages");
    render(page({ alt }));
    open(reader);
    fireEvent.change(composer(reader), { target: { value: "Unsent reply" } });
    for (let round = 0; round < 3; round += 1) {
      leave(reader);
      open(reader);
      expect(composer(reader)).toHaveValue("Unsent reply");
    }
  });

  it("never shows one member's unsent reply to another member of the same thread", () => {
    window.history.replaceState({}, "", "/m/messages");
    const view = render(page({ alt }));
    open(peer);
    fireEvent.change(composer(peer), { target: { value: "Member one's unsent reply" } });
    view.rerender(page({ alt, memberData: { ...data, member: { id: "member-2" } } }));
    open(peer);
    expect(composer(peer)).toHaveValue("");
  });

  describe("a two-person send that settles after the reader closed", () => {
    function pendingSend({ fail = false } = {}) {
      let finish;
      const send = vi.fn(() => new Promise((resolve, reject) => { finish = fail ? reject : resolve; }));
      return {
        send,
        settle: (body) => act(async () => finish(fail ? new Error("Send failed")
          : { message: { id: "delivered", body, sentByMe: true, createdAt: "2026-12-01T05:00:00Z" } })),
      };
    }

    // #11156: the send in flight belongs to the draft revision,
    // not to the reader, so a reopened reader shows it pending, refuses an
    // edit and cannot start a second send of the same reply.
    it("shows a send still in flight as pending in a reopened reader, and sends it once", async () => {
      window.history.replaceState({}, "", "/m/messages");
      const { send, settle } = pendingSend();
      render(page({ alt, peerContactApi: { send } }));
      open(peer);
      fireEvent.change(composer(peer), { target: { value: "One intended delivery" } });
      fireEvent.submit(composer(peer).closest("form"));
      leave(peer);
      open(peer);
      expect(composer(peer)).toHaveValue("One intended delivery");
      expect(composer(peer)).toHaveAttribute("readonly");
      fireEvent.change(composer(peer), { target: { value: "An edit while it is sending" } });
      fireEvent.submit(composer(peer).closest("form"));
      expect(send).toHaveBeenCalledTimes(1);
      await settle("One intended delivery");
      expect(composer(peer)).toHaveValue("");
      expect(composer(peer)).not.toHaveAttribute("readonly");
    });

    it("keeps the reply, and lets it be sent again, when the send fails after the reader closed", async () => {
      window.history.replaceState({}, "", "/m/messages");
      const { send, settle } = pendingSend({ fail: true });
      render(page({ alt, peerContactApi: { send } }));
      open(peer);
      fireEvent.change(composer(peer), { target: { value: "Try this again" } });
      fireEvent.submit(composer(peer).closest("form"));
      leave(peer);
      await settle();
      open(peer);
      expect(composer(peer)).toHaveValue("Try this again");
      expect(composer(peer)).not.toHaveAttribute("readonly");
      send.mockImplementation(() => new Promise(() => {}));
      fireEvent.submit(composer(peer).closest("form"));
      expect(send).toHaveBeenCalledTimes(2);
    });

    it("clears the draft it carried when nothing changed", async () => {
      window.history.replaceState({}, "", "/m/messages");
      const { send, settle } = pendingSend();
      render(page({ alt, peerContactApi: { send } }));
      open(peer);
      fireEvent.change(composer(peer), { target: { value: "Reply now delivered" } });
      fireEvent.submit(composer(peer).closest("form"));
      leave(peer);
      await settle("Reply now delivered");
      open(peer);
      expect(composer(peer)).toHaveValue("");
    });
  });
});

describe("the message-draft store", () => {
  it("keeps every non-empty draft, however many there are", () => {
    const keys = Array.from({ length: 200 }, (_, index) => messageDraftKey("member-store", "peer", `conversation-${index}`));
    keys.forEach((key, index) => writeMessageDraft(key, `Draft ${index}`));
    keys.forEach((key, index) => expect(readMessageDraft(key)).toBe(`Draft ${index}`));
    forgetOtherMembersDrafts("someone-else");
    expect(readMessageDraft(keys[0])).toBe("");
  });

  it("clears only the revision a send captured", () => {
    const key = messageDraftKey("member-store", "peer", "revision");
    writeMessageDraft(key, "First reply");
    const sent = messageDraftRevision(key);
    writeMessageDraft(key, "");
    writeMessageDraft(key, "First reply");
    expect(clearMessageDraftRevision(key, sent)).toBe(false);
    expect(readMessageDraft(key)).toBe("First reply");
    expect(clearMessageDraftRevision(key, messageDraftRevision(key))).toBe(true);
    expect(readMessageDraft(key)).toBe("");
  });

  it("keeps a member's drafts apart from another member's", () => {
    writeMessageDraft(messageDraftKey("member-a", "steward", "shared"), "A's reply");
    expect(readMessageDraft(messageDraftKey("member-b", "steward", "shared"))).toBe("");
    forgetOtherMembersDrafts("member-b");
    expect(readMessageDraft(messageDraftKey("member-a", "steward", "shared"))).toBe("");
  });

  it("restores failed text only while the emptied revision is current", () => {
    const key = messageDraftKey("member-store", "steward", "restore");
    writeMessageDraft(key, "Sent reply");
    const cleared = writeMessageDraft(key, "");
    expect(restoreMessageDraftRevision(key, cleared, "Sent reply")).toBe(true);
    expect(readMessageDraft(key)).toBe("Sent reply");
    const clearedAgain = writeMessageDraft(key, "");
    writeMessageDraft(key, "Newer reply");
    expect(restoreMessageDraftRevision(key, clearedAgain, "Sent reply")).toBe(false);
    expect(readMessageDraft(key)).toBe("Newer reply");
  });

  it("starts one send per draft revision and publishes changes to its readers", () => {
    const key = messageDraftKey("member-store", "peer", "pending");
    const heard = vi.fn();
    const unsubscribe = subscribeMessageDraft(key, heard);
    writeMessageDraft(key, "Reply");
    const sending = beginMessageDraftSend(key);
    expect(sending).toBeGreaterThan(0);
    expect(messageDraftSendPending(key)).toBe(true);
    expect(beginMessageDraftSend(key)).toBe(0);
    expect(clearMessageDraftRevision(key, sending)).toBe(true);
    endMessageDraftSend(key, sending);
    expect(messageDraftSendPending(key)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(3);
    unsubscribe();
    writeMessageDraft(key, "Another");
    expect(clearMessageDraftRevision(key, messageDraftRevision(key))).toBe(true);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it("ends a session with no drafts, revisions, sends, operations or failures left", () => {
    const key = messageDraftKey("member-store", "peer", "session");
    writeMessageDraft(key, "Departing session's reply");
    const revision = beginMessageDraftSend(key);
    recordMessageDraftSendFailure(key, revision, "inbox.peerMessageUnconfirmed");
    const first = messageDraftOperations(key, () => ({ id: "first" }));
    endMessageDraftSession();
    expect(readMessageDraft(key)).toBe("");
    expect(messageDraftRevision(key)).toBe(0);
    expect(messageDraftSendPending(key)).toBe(false);
    expect(messageDraftSendFailure(key)).toBe("");
    expect(messageDraftOperations(key, () => ({ id: "second" }))).not.toBe(first);
  });
});

// #11156: an account change anywhere in the app ends the
// session's drafts, as it ends form drafts.
describe("the session that owns unsent replies", () => {
  it("is ended by the shell whenever the session guard reports an identity change", () => {
    const app = readFileSync(resolve(process.cwd(), "src/App.jsx"), "utf8");
    expect(app).toMatch(/import \{[^}]*\bendMessageDraftSession\b[^}]*\} from "\.\/lib\/messageDrafts\.js";/);
    const start = app.indexOf("const beginSessionGeneration = useCallback(");
    const branch = app.indexOf("if (guardRef.current.beginSession(nextUserId, options)) {", start);
    expect(branch).toBeGreaterThan(start);
    const firstStatements = app.slice(branch, app.indexOf("clearDeletionAuditPendingNoticeForSession(nextUserId);", branch));
    expect(firstStatements).toContain("endMessageDraftSession();");
  });

  it("does not bring back a steward draft after an account change made outside Messages", () => {
    const shell = (memberId, showMessages) => <LanguageProvider lang="en">
      {showMessages ? <MessagesView desktop data={{ ...data, member: { id: memberId } }} onReadConversation={vi.fn()} /> : <main>Home for {memberId}</main>}
    </LanguageProvider>;
    window.history.replaceState({}, "", "/m/messages");
    const { rerender } = render(shell("member-1", true));
    open(steward);
    fireEvent.change(composer(steward), { target: { value: "Previous login's draft" } });
    rerender(shell("member-1", false));
    // What App's beginSessionGeneration does when the session guard reports
    // member-2 signing in, and again when member-1 signs back in.
    endMessageDraftSession();
    rerender(shell("member-2", false));
    endMessageDraftSession();
    rerender(shell("member-1", false));
    rerender(shell("member-1", true));
    open(steward);
    expect(composer(steward)).toHaveValue("");
  });
});
