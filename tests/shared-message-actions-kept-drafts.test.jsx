// #15831 (comment 8027099212 bullet 1): keep a half-typed Reply to, or Edit
// of, one message in SharedMessageActions across conversation and menu
// switches, keyed by conversation, message, and Reply or Edit, in page memory
// only (gone for another person, organization, chapter, hat, or after save).
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SharedMessageActions } from "../src/components/SharedMessageActions.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { CrossChapterPeersSection } from "../src/features/messaging/CrossChapterPeersSection.jsx";
import { ConnectedRecordActions } from "../src/features/connectedWorkflows/ConnectedRecordActions.jsx";
import { connectedWorkflowsT } from "../src/lib/i18n/connectedWorkflows.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { agreeToNavigation, agreeToSignOut, allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear(); window.sessionStorage.clear(); window.history.replaceState({}, "", "/"); });

const CAPABILITIES = { canEdit: true, saved: false, reminders: [], reactions: [] };

function AppShell({ scope = "person-1:org-1:chapter-1:member", lang = "en", onNotice = vi.fn(), children }) {
  const keeper = useKeeper(scope);
  return (
    <LanguageProvider lang={lang}>
      <KeptDraftsProvider keeper={keeper} onNotice={onNotice}>
        {children}
      </KeptDraftsProvider>
    </LanguageProvider>
  );
}

const leaveDialog = (lang) => screen.queryByRole("dialog", {
  name: translate(lang, "leave.title", { list: translate(lang, "leave.message") }),
});
const move = (path, options = {}) => {
  let allowed;
  act(() => { allowed = allowWorkspaceNavigation(path, options); });
  return allowed;
};

function makeMessagesData() {
  return {
    member: { id: "member-1", name: "Example Member", chapterId: "chapter-1" },
    conversations: [
      {
        id: "conv-1",
        sender: "Alex Steward",
        preview: "Conversation one preview",
        updatedAt: "2026-12-20T15:00:00Z",
        messages: [
          { id: "m1", conversation_id: "conv-1", sender_kind: "member", sender_name: "Example Member", body: "Hall opens at six.", created_at: "2026-12-20T15:00:00Z", reactions: [] },
          { id: "m2", conversation_id: "conv-1", sender_kind: "steward", sender_name: "Alex Steward", body: "Bring the agenda.", created_at: "2026-12-20T15:01:00Z", reactions: [] },
        ],
      },
      {
        id: "conv-2",
        sender: "Sam Steward",
        preview: "Conversation two preview",
        updatedAt: "2026-12-20T14:00:00Z",
        messages: [
          { id: "m1", conversation_id: "conv-2", sender_kind: "member", sender_name: "Example Member", body: "Parking is behind the annex.", created_at: "2026-12-20T14:00:00Z", reactions: [] },
        ],
      },
    ],
    broadcasts: [],
    product: { spaces: [], documents: [] },
  };
}

function makeMessagingApi(overrides = {}) {
  return {
    toggleReaction: vi.fn(async () => ({ reacted: true })),
    toggleSaved: vi.fn(async () => ({ saved: true })),
    remind: vi.fn(async () => ({ id: "rem-1" })),
    messageAction: vi.fn(async (_kind, id, action, value) => {
      if (action === "state") return CAPABILITIES;
      if (action === "reply") return { id: `${id}-reply`, parent_message_id: id, body: value, sender_kind: "member", sender_name: "Example Member", created_at: "2026-12-20T15:05:00Z", reactions: [] };
      if (action === "edit") return { id, body: value, edited_at: "2026-12-20T15:05:00Z" };
      return { state: CAPABILITIES };
    }),
    ...overrides,
  };
}

describe.each([
  ["classic shell", false, "en"],
  ["classic shell", false, "es"],
  ["alt shell", true, "en"],
  ["alt shell", true, "es"],
])("Messages wide layout (%s, %s)", (_shell, alt, lang) => {
  it("keeps half-typed Reply and Edit across conversation and menu switches, keyed by conversation, message and mode, without asking", async () => {
    const api = makeMessagingApi();
    const data = makeMessagesData();
    const logs = ["log", "info", "warn", "error", "debug"].map((level) => vi.spyOn(console, level));
    const setItem = vi.spyOn(Storage.prototype, "setItem");

    const view = (page = "messages", scope = "person-1:org-1:chapter-1:member") => (
      <AppShell scope={scope} lang={lang}>
        {page === "messages" ? (
          <MessagesView
            alt={alt}
            desktop
            data={data}
            messagingApi={api}
            onReadConversation={vi.fn()}
            onReadBroadcast={vi.fn()}
            onOpenTopics={vi.fn()}
            onSendMessage={vi.fn(async () => ({}))}
          />
        ) : <p>Other workspace page</p>}
      </AppShell>
    );

    const { rerender } = render(view());
    // Open conv-1 (classic opens the first conversation or clicks its row; alt clicks row).
    if (!screen.queryByText("Hall opens at six.")) {
      fireEvent.click(screen.getAllByText(/Alex Steward/)[0]);
    }
    expect(await screen.findByText("Hall opens at six.")).toBeVisible();

    const firstRow = screen.getByText("Hall opens at six.").closest("article");
    const secondRow = screen.getByText("Bring the agenda.").closest("article");

    // Start a Reply on conv-1 / m1 and an Edit on conv-1 / m2.
    fireEvent.click(await within(firstRow).findByRole("button", { name: translate(lang, "inbox.reply") }));
    fireEvent.change(within(firstRow).getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") }), {
      target: { value: "Private reply for conv-1 m1" },
    });
    fireEvent.click(await within(secondRow).findByRole("button", { name: translate(lang, "inbox.editMessage") }));
    fireEvent.change(within(secondRow).getByRole("textbox", { name: translate(lang, "inbox.editMessage") }), {
      target: { value: "Edited agenda line" },
    });

    // Switch to conv-2 (same message id "m1"!): asks nothing, conv-2 / m1 stays closed and clean.
    expect(move("/m/messages?conversation=conv-2", { scopeChange: false })).toBe(true);
    expect(leaveDialog(lang)).toBeNull();
    fireEvent.click(screen.getAllByText(/Sam Steward/)[0]);
    expect(await screen.findByText("Parking is behind the annex.")).toBeVisible();
    const conv2Row = screen.getByText("Parking is behind the annex.").closest("article");
    expect(await within(conv2Row).findByRole("button", { name: translate(lang, "inbox.reply") })).toBeEnabled();
    expect(within(conv2Row).queryByRole("textbox")).toBeNull();

    // Type a different Reply on conv-2 / m1 so same message id in another conversation is proven isolated.
    fireEvent.click(within(conv2Row).getByRole("button", { name: translate(lang, "inbox.reply") }));
    fireEvent.change(within(conv2Row).getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") }), {
      target: { value: "Different reply for conv-2 m1" },
    });

    // Leave Messages via menu press (asks nothing) and come back.
    expect(move("/m/cases", { scopeChange: false })).toBe(true);
    expect(leaveDialog(lang)).toBeNull();
    rerender(view("other"));
    expect(screen.getByText("Other workspace page")).toBeVisible();
    rerender(view("messages"));

    // Open conv-1: both Reply on m1 and Edit on m2 reopen with their exact drafts.
    if (!screen.queryByText("Hall opens at six.")) {
      fireEvent.click(screen.getAllByText(/Alex Steward/)[0]);
    }
    const firstBack = (await screen.findByText("Hall opens at six.")).closest("article");
    const secondBack = screen.getByText("Bring the agenda.").closest("article");
    expect(within(firstBack).getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") })).toHaveValue("Private reply for conv-1 m1");
    expect(within(secondBack).getByRole("textbox", { name: translate(lang, "inbox.editMessage") })).toHaveValue("Edited agenda line");

    // Switching back to conv-2 restores conv-2's own m1 draft, not conv-1's.
    fireEvent.click(screen.getAllByText(/Sam Steward/)[0]);
    const conv2Back = (await screen.findByText("Parking is behind the annex.")).closest("article");
    expect(within(conv2Back).getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") })).toHaveValue("Different reply for conv-2 m1");

    // Page memory only: typed text is never written to storage, URL, history state, or console.
    expect(JSON.stringify(setItem.mock.calls)).not.toContain("Private reply");
    expect(JSON.stringify(setItem.mock.calls)).not.toContain("Edited agenda");
    expect(JSON.stringify(setItem.mock.calls)).not.toContain("Different reply");
    expect(window.location.href + JSON.stringify(window.history.state)).not.toContain("Private reply");
    expect(JSON.stringify(logs.map((spy) => spy.mock.calls))).not.toContain("Private reply");
  });
});

describe.each([["normal", false], ["StrictMode", true]])("SharedMessageActions kept drafts (%s)", (_label, strict) => {
  const wrap = (node) => (strict ? <StrictMode>{node}</StrictMode> : node);

  it("keeps Reply and Edit separately on the same message and does not drop text on a repeat press", async () => {
    const api = makeMessagingApi();
    const msg = { id: "m1", conversation_id: "conv-1", body: "Original text", reactions: [] };
    const row = (shown = true) => wrap(
      <AppShell>
        {shown ? <SharedMessageActions sourceKind="private" conversationId="conv-1" message={msg} actorId="member-1" api={api} onNotice={vi.fn()} onMessageChange={vi.fn()} /> : <p>Away</p>}
      </AppShell>,
    );

    const { rerender } = render(row(true));
    fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Reply to message" }), { target: { value: "My half reply" } });

    // Clicking Reply again while Reply is open keeps the text and focuses the field.
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getByRole("textbox", { name: "Reply to message" })).toHaveValue("My half reply");
    expect(screen.getByRole("textbox", { name: "Reply to message" })).toHaveFocus();

    // Switching to Edit keeps Reply separate and starts Edit with Original text.
    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    expect(screen.getByRole("textbox", { name: "Edit message" })).toHaveValue("Original text");
    fireEvent.change(screen.getByRole("textbox", { name: "Edit message" }), { target: { value: "My half edit" } });

    // Switching back to Reply brings back "My half reply", and back to Edit brings back "My half edit".
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getByRole("textbox", { name: "Reply to message" })).toHaveValue("My half reply");
    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    expect(screen.getByRole("textbox", { name: "Edit message" })).toHaveValue("My half edit");

    // Unmounting and remounting brings back the active Edit composer with its text (also under StrictMode).
    rerender(row(false));
    rerender(row(true));
    expect(screen.getByRole("textbox", { name: "Edit message" })).toHaveValue("My half edit");
  });

  it.each([
    ["another person", "person-2:org-1:chapter-1:member"],
    ["another organization", "person-1:org-2:chapter-1:member"],
    ["another chapter", "person-1:org-1:chapter-2:member"],
    ["another hat", "person-1:org-1:chapter-1:steward"],
  ])("clears drafts on scope change (%s), both on screen and off screen", async (_why, nextScope) => {
    const api = makeMessagingApi();
    const msg = { id: "m1", conversation_id: "conv-1", body: "Sensitive note", reactions: [] };
    const screenAt = (scope, shown = true) => wrap(
      <AppShell scope={scope}>
        {shown ? <SharedMessageActions sourceKind="private" conversationId="conv-1" message={msg} actorId="member-1" api={api} onNotice={vi.fn()} onMessageChange={vi.fn()} /> : <p>Away</p>}
      </AppShell>,
    );

    const { rerender } = render(screenAt("person-1:org-1:chapter-1:member", true));
    fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Confidential reply" } });

    // Scope changes while on screen: composer closes and text is gone.
    rerender(screenAt(nextScope, true));
    expect(screen.queryByRole("textbox")).toBeNull();
    // Returning to original scope: text is still gone.
    rerender(screenAt("person-1:org-1:chapter-1:member", true));
    expect(screen.queryByRole("textbox")).toBeNull();

    // Type again, unmount (leave conversation), then change scope: gone for new scope and first scope.
    fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Confidential offscreen reply" } });
    rerender(screenAt("person-1:org-1:chapter-1:member", false));
    rerender(screenAt(nextScope, true));
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(screenAt("person-1:org-1:chapter-1:member", true));
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe.each(["en", "es"])("ask-guard, empty/saved/cancel rules, clashes, and in-flight saves (%s)", (lang) => {
  it("asks once on hat/chapter switch, Sign out, and tab close, and asks nothing when empty, typed back, cancelled, or saved", async () => {
    const api = makeMessagingApi();
    const msg = { id: "m1", conversation_id: "conv-1", body: "Original body", reactions: [] };
    const show = (shown = true) => (
      <AppShell lang={lang}>
        {shown ? <SharedMessageActions sourceKind="private" conversationId="conv-1" message={msg} actorId="member-1" api={api} onNotice={vi.fn()} onMessageChange={vi.fn()} /> : <p>Other conversation</p>}
      </AppShell>
    );

    const { rerender } = render(show(true));
    // Nothing typed: nothing asked.
    expect(move("/m/messages", { scopeChange: true })).toBe(true);
    expect(await agreeToSignOut()).toBe(true);
    expect(fireEvent(window, new Event("beforeunload", { cancelable: true }))).toBe(true);

    // Open Edit without changing text (or type and revert to original): nothing asked or kept.
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.editMessage") }));
    const editBox = screen.getByRole("textbox", { name: translate(lang, "inbox.editMessage") });
    fireEvent.change(editBox, { target: { value: "Changed then reverted" } });
    fireEvent.change(editBox, { target: { value: "Original body" } });
    expect(move("/m/messages", { scopeChange: true })).toBe(true);
    rerender(show(false));
    rerender(show(true));
    expect(screen.queryByRole("textbox")).toBeNull();

    // Type an Edit and switch away: offscreen draft still asks once on scopeChange, Sign out, and beforeunload.
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.editMessage") }));
    fireEvent.change(screen.getByRole("textbox", { name: translate(lang, "inbox.editMessage") }), { target: { value: "Unsaved edit" } });
    rerender(show(false));

    expect(fireEvent(window, new Event("beforeunload", { cancelable: true }))).toBe(false);
    let navDecision;
    act(() => { navDecision = agreeToNavigation("/m/messages", { scopeChange: true }); });
    expect(leaveDialog(lang)).toBeVisible();
    fireEvent.click(within(leaveDialog(lang)).getByRole("button", { name: translate(lang, "confirmAction.cancel") }));
    expect(await navDecision).toBe(false);

    let signOutDecision;
    act(() => { signOutDecision = agreeToSignOut(); });
    expect(leaveDialog(lang)).toBeVisible();
    fireEvent.click(within(leaveDialog(lang)).getByRole("button", { name: translate(lang, "confirmAction.cancel") }));
    expect(await signOutDecision).toBe(false);

    // Return to conversation: Edit is back; Cancel discards it and restores focus to Edit button.
    rerender(show(true));
    expect(await screen.findByRole("button", { name: translate(lang, "inbox.editMessage") })).toBeEnabled();
    expect(screen.getByRole("textbox", { name: translate(lang, "inbox.editMessage") })).toHaveValue("Unsaved edit");
    const cancelBtn = screen.getByRole("button", { name: translate(lang, "inbox.cancel") });
    cancelBtn.focus();
    fireEvent.click(cancelBtn);
    await waitFor(() => expect(screen.getByRole("button", { name: translate(lang, "inbox.editMessage") })).toHaveFocus());
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(move("/m/messages", { scopeChange: true })).toBe(true);

    // Type a Reply and send it: after save, nothing is asked or reopened.
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "inbox.reply") }));
    fireEvent.change(screen.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") }), { target: { value: "Final reply" } });
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "inbox.sendReply") }));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(move("/m/messages", { scopeChange: true })).toBe(true);
    rerender(show(false));
    rerender(show(true));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("handles in-flight send when switching away and back, clears on success, and keeps text on failure", async () => {
    const pending = Promise.withResolvers();
    const notices = [];
    const onReply = vi.fn();
    const api = makeMessagingApi({
      messageAction: vi.fn((_kind, _id, action) => (action === "state" ? Promise.resolve(CAPABILITIES) : pending.promise)),
    });
    const msg = { id: "m1", conversation_id: "conv-1", body: "Original", reactions: [] };
    const show = (shown = true) => (
      <AppShell lang={lang} onNotice={(text, opts) => notices.push({ text, opts })}>
        {shown ? <SharedMessageActions sourceKind="private" conversationId="conv-1" message={msg} actorId="member-1" api={api} onNotice={vi.fn()} onMessageChange={vi.fn()} onReply={onReply} /> : <p>Other</p>}
      </AppShell>
    );

    const { rerender } = render(show(true));
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.reply") }));
    fireEvent.change(screen.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") }), { target: { value: "In-flight reply" } });
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "inbox.sendReply") }));

    // Switch away and back while still in flight: Send reply stays busy (no duplicate send).
    rerender(show(false));
    rerender(show(true));
    expect(screen.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") })).toHaveValue("In-flight reply");
    const sendBtn = screen.getByRole("button", { name: translate(lang, "inbox.sendReply") });
    expect(sendBtn).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(sendBtn);
    expect(api.messageAction.mock.calls.filter(([, , action]) => action === "reply")).toHaveLength(1);

    // When the earlier visit's send succeeds: composer closes, reply callback fires, saved-away notice fires.
    await act(async () => {
      pending.resolve({ id: "r1", parent_message_id: "m1", body: "In-flight reply", created_at: "2026-12-20T15:06:00Z" });
    });
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(onReply).toHaveBeenCalledWith(expect.objectContaining({ id: "r1", body: "In-flight reply" }));
    expect(notices.some((entry) => entry.text === translate(lang, "leave.savedAway", { name: translate(lang, "leave.message") }))).toBe(true);

    // Failed send keeps text and its warning across switching away and back.
    api.messageAction.mockImplementation(async (_kind, _id, action) => {
      if (action === "state") return CAPABILITIES;
      throw new Error("offline");
    });
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.reply") }));
    fireEvent.change(screen.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") }), { target: { value: "Retry me" } });
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "inbox.sendReply") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(translate(lang, "inbox.actionNotConfirmed"));
    rerender(show(false));
    rerender(show(true));
    expect(screen.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") })).toHaveValue("Retry me");
    expect(screen.getByRole("alert")).toHaveTextContent(translate(lang, "inbox.actionNotConfirmed"));
  });

  it("reports a send that fails after leaving once, without a second KeptDraftsProvider failure notice", async () => {
    const pending = Promise.withResolvers();
    const providerNotices = [];
    const rowNotices = [];
    const api = makeMessagingApi({
      messageAction: vi.fn((_kind, _id, action) => (action === "state" ? Promise.resolve(CAPABILITIES) : pending.promise)),
    });
    const msg = { id: "m1", conversation_id: "conv-1", body: "Original", reactions: [] };
    const show = (shown = true) => (
      <AppShell lang={lang} onNotice={(text, opts) => providerNotices.push({ text, opts })}>
        {shown ? <SharedMessageActions sourceKind="private" conversationId="conv-1" message={msg} actorId="member-1" api={api} onNotice={(text) => rowNotices.push(text)} onMessageChange={vi.fn()} /> : <p>Other</p>}
      </AppShell>
    );

    const { rerender } = render(show(true));
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.reply") }));
    fireEvent.change(screen.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") }), { target: { value: "Leaves before failure" } });
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "inbox.sendReply") }));
    rerender(show(false));

    await act(async () => {
      pending.reject(new Error("offline"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(rowNotices).toEqual([translate(lang, "inbox.actionNotConfirmed")]);
    expect(providerNotices).toEqual([]);
  });

  it("warns when an edited message changed while away, and drops drafts when edit access ends or message is redacted", async () => {
    const api = makeMessagingApi();
    const show = (message, shown = true) => (
      <AppShell lang={lang}>
        {shown ? <SharedMessageActions sourceKind="private" conversationId="conv-1" message={message} actorId="member-1" api={api} onNotice={vi.fn()} onMessageChange={vi.fn()} /> : <p>Other</p>}
      </AppShell>
    );

    const { rerender } = render(show({ id: "m1", conversation_id: "conv-1", body: "First version", reactions: [] }, true));
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.editMessage") }));
    fireEvent.change(screen.getByRole("textbox", { name: translate(lang, "inbox.editMessage") }), { target: { value: "My edit over first" } });
    rerender(show({ id: "m1", conversation_id: "conv-1", body: "First version", reactions: [] }, false));

    // Return with a newer saved body: keeps typed edit and announces changedSince.
    rerender(show({ id: "m1", conversation_id: "conv-1", body: "Edited on phone", reactions: [] }, true));
    expect(screen.getByRole("textbox", { name: translate(lang, "inbox.editMessage") })).toHaveValue("My edit over first");
    expect(screen.getByRole("status")).toHaveTextContent(translate(lang, "leave.changedSince"));

    // If message was redacted while away, draft is dropped and nothing is asked.
    rerender(show({ id: "m1", conversation_id: "conv-1", body: "Edited on phone", reactions: [] }, false));
    rerender(show({ id: "m1", conversation_id: "conv-1", body: "", redacted_at: "2026-12-20T16:00:00Z", reactions: [] }, true));
    await waitFor(() => expect(move("/m/messages", { scopeChange: true })).toBe(true));

    // If message is redacted while its inline reply box is open on screen, the
    // kept draft is dropped immediately so closing the page asks nothing.
    rerender(show({ id: "m1b", conversation_id: "conv-1", body: "Live message", reactions: [] }, true));
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.reply") }));
    fireEvent.change(screen.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") }), { target: { value: "Open when deleted" } });
    rerender(show({ id: "m1b", conversation_id: "conv-1", body: "", redacted_at: "2026-12-20T16:05:00Z", reactions: [] }, true));
    await waitFor(() => {
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(fireEvent(window, new Event("beforeunload", { cancelable: true }))).toBe(true);
      expect(move("/m/messages", { scopeChange: true })).toBe(true);
    });

    // If edit permission expires (canEdit: false), draft is closed and dropped.
    api.messageAction.mockImplementation(async (_kind, _id, action) => (action === "state" ? { ...CAPABILITIES, canEdit: true } : {}));
    rerender(show({ id: "m2", conversation_id: "conv-1", body: "Second message", reactions: [] }, true));
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.editMessage") }));
    fireEvent.change(screen.getByRole("textbox", { name: translate(lang, "inbox.editMessage") }), { target: { value: "Late edit" } });
    rerender(show({ id: "m2", conversation_id: "conv-1", body: "Second message", reactions: [] }, false));
    api.messageAction.mockImplementation(async (_kind, _id, action) => (action === "state" ? { ...CAPABILITIES, canEdit: false } : {}));
    rerender(show({ id: "m2", conversation_id: "conv-1", body: "Second message", reactions: [] }, true));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(move("/m/messages", { scopeChange: true })).toBe(true);
  });

  it("restores cross-chapter words without choosing recipients, reusing the key for the same send", async () => {
    const api = {
      load: async () => ({ peers: [{ id: "east", name: "Dana East", role: "steward", chapters: ["East"] }], muted: false, nextOffset: null }),
      send: vi.fn().mockRejectedValueOnce(new Error("lost response")).mockResolvedValueOnce({ conversations: [] }),
    };
    const page = <AppShell lang={lang}><CrossChapterPeersSection api={api} /></AppShell>;
    const { rerender } = render(page);
    fireEvent.click(await screen.findByRole("checkbox", { name: /Dana East/ }));
    const box = screen.getByRole("textbox", { name: translate(lang, "crossChapter.message") });
    fireEvent.change(box, { target: { value: "Meeting after work" } });
    await act(async () => { fireEvent.submit(box.form); });
    rerender(<AppShell lang={lang}>Other page</AppShell>);
    rerender(page);
    const restored = await screen.findByDisplayValue("Meeting after work");
    const person = screen.getByRole("checkbox", { name: /Dana East/ });
    expect(person).not.toBeChecked();
    fireEvent.click(person);
    await act(async () => { fireEvent.submit(restored.form); });
    expect(api.send).toHaveBeenCalledTimes(2);
    expect(api.send.mock.calls[1]).toEqual(api.send.mock.calls[0]);
    expect(restored).toHaveValue("");
  });

  it.each(["private_message", "task_message"])("rechecks recipients before restoring a %s action", async (kind) => {
    const reference = { kind, id: "message-1" };
    const api = {
      context: async () => ({ available: true, reference, canMessage: true }),
      recipients: vi.fn().mockResolvedValueOnce({ items: [{ id: "alex", label: "Alex" }] })
        .mockResolvedValue({ items: [{ id: "sam", label: "Sam" }] }),
      send: vi.fn().mockRejectedValueOnce(new Error("lost reply")).mockResolvedValue({}),
    };
    const view = <AppShell lang={lang}><ConnectedRecordActions reference={reference} api={api} /></AppShell>;
    const { rerender } = render(view);
    const open = async () => {
      for (const action of ["actions", "message"]) {
        const name = connectedWorkflowsT(lang, "connectedWorkflows.actions." + action);
        const button = await screen.findByRole("button", { name });
        await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled", "true"));
        await act(async () => { fireEvent.click(button); });
      }
      return screen.findByRole("textbox");
    };
    const box = await open();
    fireEvent.click(screen.getByRole("checkbox", { name: "Alex" }));
    fireEvent.change(box, { target: { value: "Please review" } });
    await act(async () => { fireEvent.submit(box.form); });
    rerender(<AppShell lang={lang}>Elsewhere</AppShell>);
    rerender(view);
    const restored = await open();
    expect(restored).toHaveValue("Please review");
    expect(screen.queryByRole("checkbox", { name: "Alex" })).toBeNull();
    const sam = screen.getByRole("checkbox", { name: "Sam" });
    expect(sam).not.toBeChecked();
    fireEvent.click(sam);
    await act(async () => { fireEvent.submit(restored.form); });
    expect(api.send.mock.calls[1]).toEqual([reference, ["sam"], "Please review", expect.any(String)]);
    expect(api.send.mock.calls[1][3]).not.toBe(api.send.mock.calls[0][3]);
    expect(move("/m/messages", { scopeChange: true })).toBe(true);
  });

  it("keeps an unanswered task message and its retry key across a menu press", async () => {
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    const data = { ...makeMessagesData(), tasks: [{ id: "task-1", title: "Meet at five", status: "open" }], taskMessages: [] };
    const send = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({ id: "saved" });
    const page = <AppShell lang={lang}><MessagesView data={data} desktop onReadConversation={vi.fn()} onReadBroadcast={vi.fn()}
      onOpenTopics={vi.fn()} onSendMessage={vi.fn()} onSendTaskMessage={send} /></AppShell>;
    const { rerender } = render(page);
    const dialog = await screen.findByRole("dialog", { name: "Meet at five" });
    const box = within(dialog).getByRole("textbox");
    fireEvent.change(box, { target: { value: "After work" } });
    await act(async () => { fireEvent.submit(box.form); });
    expect(send).toHaveBeenCalledOnce();
    expect(move("/m/cases")).toBe(true);
    rerender(<AppShell lang={lang}>Other page</AppShell>);
    rerender(page);
    const restored = await screen.findByDisplayValue("After work");
    await act(async () => { fireEvent.submit(restored.form); });
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    expect(restored).toHaveValue("");
    expect(await agreeToSignOut()).toBe(true);
  });

  it("asks once inside a useTypedTextGuard dialog and drops the kept draft when discarded", async () => {
    const api = makeMessagingApi();
    const thread = {
      id: "conv-1", memberName: "Example Person", memberInitials: "EP", preview: "Newest",
      updatedAt: "2026-12-01T09:00:00Z", awaitingReply: true,
      messages: [{ id: "m-1", conversation_id: "conv-1", sender_kind: "member", sender_name: "Example Person", body: "Newest", created_at: "2026-12-01T09:00:00Z", reactions: [] }],
    };
    const desk = (
        <StewardView
          canCreateMessageEvent
          data={{ member: { id: "steward-1", initials: "ES" } }}
          onNotice={vi.fn()}
          api={{
            ...api,
            loadDesk: async () => ({ queue: [], threads: [thread], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 } }),
            listContactNotes: async () => [],
            createContactNote: vi.fn(async () => ({})),
            reply: vi.fn(async () => ({ practice: true })),
          }}
        />
    );
    const section = (name) => {
      const path = `/m/steward/${name}`;
      window.history.replaceState({}, "", path);
      return <AppShell lang={lang}><WorkspacePages view="steward" hat="steward" location={path}
        navigate={vi.fn()} menu={false} explainer={false}>{desk}</WorkspacePages></AppShell>;
    };
    const { rerender } = render(section("messages"));

    fireEvent.click(await screen.findByText("Newest"));
    const dialog = await screen.findByRole("dialog", { name: "Example Person" });
    fireEvent.click(await within(dialog).findByRole("button", { name: translate(lang, "inbox.reply") }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") }), { target: { value: "Steward inline reply" } });

    // Sign out asks ONCE with one "your message" label (no duplicate).
    let out;
    act(() => { out = agreeToSignOut(); });
    await waitFor(() => expect(leaveDialog(lang)).toBeVisible());
    fireEvent.click(within(leaveDialog(lang)).getByRole("button", { name: translate(lang, "confirmAction.cancel") }));
    expect(await out).toBe(false);

    // Closing the dialog and choosing Discard and close drops the inline draft from keptDrafts.
    fireEvent.click(within(dialog).getByRole("button", { name: /^(Close|Cerrar)/ }));
    const discardBtn = await screen.findByRole("button", { name: translate(lang, "casework.workspace.discardAndClose") });
    fireEvent.click(discardBtn);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Example Person" })).toBeNull());
    expect(await agreeToSignOut()).toBe(true);

    // A menu press keeps the inline reply and the window's own reply and private note.
    fireEvent.click(await screen.findByText("Newest"));
    const reopened = await screen.findByRole("dialog", { name: "Example Person" });
    fireEvent.click(await within(reopened).findByRole("button", { name: translate(lang, "inbox.reply") }));
    fireEvent.change(within(reopened).getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") }), { target: { value: "Inline words" } });
    fireEvent.change(within(reopened).getByPlaceholderText(translate(lang, "steward.threadPlaceholder")), { target: { value: "Reply words" } });
    fireEvent.change(within(reopened).getByPlaceholderText(translate(lang, "steward.contactNotePlaceholder")), { target: { value: "Note words" } });
    const eventButton = { name: translate(lang, "steward.messageToEvent") };
    fireEvent.click(within(reopened).getByRole("button", eventButton));
    fireEvent.change(reopened.querySelector('.cwk-event-from-message [name="title"]'), { target: { value: "Meeting title" } });
    expect(move("/m/steward/requests")).toBe(true);
    // The desk stays mounted on Back; only its section changes.
    rerender(section("requests"));
    expect(document.getElementById("steward-requests")).not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "Example Person" })).toBeNull();
    rerender(section("messages"));
    fireEvent.click(await screen.findByText("Newest"));
    expect(await screen.findByDisplayValue("Reply words")).toBeVisible();
    expect(screen.getByDisplayValue("Note words")).toBeVisible();
    expect(await screen.findByDisplayValue("Inline words")).toBeVisible();
    fireEvent.click(screen.getByRole("button", eventButton));
    expect(screen.getByDisplayValue("Meeting title")).toBeVisible();
    expect(move("/m/steward/requests", { scopeChange: true })).toBe(false);
    const list = ["leave.privateNote", "leave.newEvent", "leave.message"].map((key) => translate(lang, key)).join(translate(lang, "leave.and"));
    const prompt = screen.getByRole("dialog", { name: translate(lang, "leave.title", { list }) });
    fireEvent.click(within(prompt).getByRole("button", { name: translate(lang, "confirmAction.cancel") }));
    expect(screen.getByDisplayValue("Reply words")).toBeVisible();
  });

  it("keeps channel post inline Reply and Edit separately per thread and message", async () => {
    const api = makeMessagingApi();
    const show = (threadId) => (
      <AppShell lang={lang}>
        <SharedMessageActions
          sourceKind="channel"
          conversationId={threadId}
          message={{ id: "post-1", body: "Channel post body", reactions: [] }}
          actorId="member-1"
          api={api}
          onNotice={vi.fn()}
          onMessageChange={vi.fn()}
        />
      </AppShell>
    );

    const { rerender } = render(show("thread-1"));
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.reply") }));
    fireEvent.change(screen.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") }), { target: { value: "Channel thread 1 reply" } });
    rerender(show("thread-2"));
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(show("thread-1"));
    expect(screen.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") })).toHaveValue("Channel thread 1 reply");
  });
});

describe.each(["en", "es"])("message draft settlement (%s)", (lang) => {
  const type = (field, value) => fireEvent.change(field, { target: { value } });
  const send = (field) => act(async () => { fireEvent.submit(field.form); });

  it.each(["confirmed", "edited", "failed", "retyped"])("record send outlives its composer: %s", async (mode) => {
    const reference = { kind: "private_message", id: "message-1" };
    const receipt = Promise.withResolvers();
    const api = {
      context: async () => ({ available: true, reference, canMessage: true }),
      recipients: async () => ({ items: [{ id: "alex", label: "Alex" }] }),
      send: vi.fn().mockReturnValueOnce(receipt.promise).mockResolvedValue({}),
    };
    const page = <AppShell lang={lang}><ConnectedRecordActions reference={reference} api={api} /></AppShell>;
    const { rerender } = render(page);
    const open = async () => {
      for (const action of ["actions", "message"]) {
        const name = connectedWorkflowsT(lang, "connectedWorkflows.actions." + action);
        const button = await screen.findByRole("button", { name });
        await act(async () => { fireEvent.click(button); });
      }
      return screen.findByRole("textbox");
    };
    const box = await open();
    fireEvent.click(screen.getByRole("checkbox", { name: "Alex" }));
    type(box, "Check with me");
    await send(box);
    expect(api.send).toHaveBeenCalledOnce();
    expect(move("/m/cases")).toBe(true);
    rerender(<AppShell lang={lang}>Elsewhere</AppShell>);
    const reopen = async () => { rerender(page); return open(); };
    let next;
    if (mode === "edited" || mode === "retyped") {
      next = await reopen();
      type(next, "New draft");
      if (mode === "retyped") type(next, "Check with me");
    }
    await act(async () => {
      if (mode === "failed") receipt.reject(new TypeError("Failed to fetch"));
      else receipt.resolve({ id: "sent" });
    });
    next ??= await reopen();
    expect(next).toHaveValue(mode === "confirmed" ? "" : mode === "edited" ? "New draft" : "Check with me");
    const person = screen.getByRole("checkbox", { name: "Alex" });
    expect(person).not.toBeChecked();
    if (mode === "failed" || mode === "retyped") {
      fireEvent.click(person);
      await send(next);
      if (mode === "failed") expect(api.send.mock.calls[1]).toEqual(api.send.mock.calls[0]);
      else expect(api.send.mock.calls[1][3]).not.toBe(api.send.mock.calls[0][3]);
    }
  });

  it("reports a confirmed cross-chapter message while preserving the next edit", async () => {
    const receipt = Promise.withResolvers();
    const onSent = vi.fn();
    const api = {
      load: async () => ({ peers: [{ id: "east", name: "Dana East", role: "steward", chapters: ["East"] }], muted: false, nextOffset: null }),
      send: vi.fn().mockReturnValueOnce(receipt.promise),
    };
    render(<AppShell lang={lang}><CrossChapterPeersSection api={api} onSent={onSent} /></AppShell>);
    fireEvent.click(await screen.findByRole("checkbox", { name: /Dana East/ }));
    const box = screen.getByRole("textbox", { name: translate(lang, "crossChapter.message") });
    type(box, "Sending A");
    await send(box);
    expect(api.send).toHaveBeenCalledOnce();
    type(box, "Writing B");
    const result = { conversations: [{ id: "east-1" }] };
    await act(async () => receipt.resolve(result));
    expect(box).toHaveValue("Writing B");
    expect(onSent).toHaveBeenCalledExactlyOnceWith(result);
  });

  describe("cross-chapter words and people changed during the send", () => {
    const people = [{ id: "east", name: "Dana East" }, { id: "west", name: "Rio West" }].map((one) => ({ ...one, role: "steward", chapters: ["Other"] }));
    const start = async (...answers) => {
      const receipt = Promise.withResolvers();
      const api = { load: async () => ({ peers: people, muted: false, nextOffset: null }), send: vi.fn() };
      for (const answer of answers) api.send.mockRejectedValueOnce(answer);
      api.send.mockReturnValueOnce(receipt.promise).mockResolvedValue({ conversations: [{ id: "c" }] });
      const page = (shown = true) => <AppShell lang={lang}>{shown ? <CrossChapterPeersSection api={api} /> : "Other page"}</AppShell>;
      const { rerender } = render(page());
      const box = () => screen.findByRole("textbox", { name: translate(lang, "crossChapter.message") });
      const person = (name) => screen.getByRole("checkbox", { name: new RegExp(name) });
      await box().catch(() => null);
      fireEvent.click(await screen.findByRole("checkbox", { name: /Dana East/ }));
      return { api, box, person, leave: () => rerender(page(false)), back: () => rerender(page()), confirm: () => act(async () => receipt.resolve({ conversations: [{ id: "c" }] })) };
    };

    it.each(["here", "away", "back"])("empties the words and the people that were sent, also when typed or chosen back (%s)", async (where) => {
      const { api, box, person, leave, back, confirm } = await start();
      type(await box(), "Ready");
      await send(await box());
      type(await box(), "Ready tomorrow");
      fireEvent.click(person("Rio West"));
      fireEvent.click(person("Rio West"));
      type(await box(), "Ready ");
      if (where !== "here") leave();
      if (where === "back") { back(); type(await box(), "Ready"); }
      await confirm();
      if (where === "away") back();
      const now = await box().catch(() => null);
      expect(now).toHaveValue("");
      expect(await screen.findByRole("checkbox", { name: /Dana East/ })).not.toBeChecked();
      await send(now);
      expect(api.send).toHaveBeenCalledOnce();
    });

    it.each(["words", "more people", "other people", "nobody"])("keeps what was changed since the send (%s)", async (what) => {
      const { api, box, person, confirm } = await start();
      type(await box(), "Ready");
      await send(await box());
      if (what === "words") type(await box(), "Ready tomorrow");
      else if (what === "more people") fireEvent.click(person("Rio West"));
      else {
        fireEvent.click(person("Dana East"));
        if (what === "other people") fireEvent.click(person("Rio West"));
      }
      const chosen = () => people.filter(({ name }) => person(name).checked).map(({ id }) => id);
      // New words may go to the same people; the same words only to those who do not have them.
      const left = what === "words" ? ["east"] : chosen().filter((id) => id !== "east");
      await confirm();
      expect(await box()).toHaveValue(what === "words" ? "Ready tomorrow" : "Ready");
      expect(chosen()).toEqual(left);
      const line = screen.queryByText(translate(lang, "crossChapter.addedStay"));
      if (what === "more people" || what === "other people") expect(line).toBeInTheDocument();
      else expect(line).not.toBeInTheDocument();
      if (!left.length) return;
      await send(await box());
      expect(api.send).toHaveBeenLastCalledWith(left, what === "words" ? "Ready tomorrow" : "Ready", expect.any(String));
      expect(api.send.mock.calls[1][2]).not.toBe(api.send.mock.calls[0][2]);
    });

    it.each(["away", "back"])("keeps the words when other people were chosen before leaving the page (%s)", async (where) => {
      const { api, box, person, leave, back, confirm } = await start();
      type(await box(), "Ready");
      await send(await box());
      fireEvent.click(person("Dana East"));
      fireEvent.click(person("Rio West"));
      leave();
      if (where === "back") { back(); await box(); }
      await confirm();
      if (where === "away") back();
      expect(await box()).toHaveValue("Ready");
      expect(api.send).toHaveBeenCalledOnce();
    });

    // #16126: nobody is chosen after coming back, so the form says who has these words.
    it.each(["away", "back"])("says who already has the message when more people were added before leaving the page (%s)", async (where) => {
      const { api, box, person, leave, back, confirm } = await start();
      const line = () => screen.queryByText(translate(lang, "crossChapter.alreadySent", { names: "Dana East" }));
      type(await box(), "Ready");
      await send(await box());
      fireEvent.click(person("Rio West"));
      leave();
      if (where === "back") { back(); await box(); expect(line()).not.toBeInTheDocument(); }
      await confirm();
      if (where === "away") back();
      const field = await box();
      expect(field).toHaveValue("Ready");
      await waitFor(() => expect(line()).toBeInTheDocument());
      // It stays while people are chosen, and speaks only of these words.
      fireEvent.click(person("Rio West"));
      expect(line()).toBeInTheDocument();
      type(field, "Ready tomorrow");
      expect(line()).not.toBeInTheDocument();
      type(field, "Ready");
      expect(line()).toBeInTheDocument();
      leave();
      back();
      expect(await box()).toHaveValue("Ready");
      expect(line()).toBeInTheDocument();
      fireEvent.click(person("Rio West"));
      await send(await box());
      expect(api.send).toHaveBeenLastCalledWith(["west"], "Ready", expect.any(String));
      expect(await box().catch(() => null)).toHaveValue("");
      // The same words in an emptied box are a new message, for anybody.
      type(await box(), "Ready");
      expect(line()).not.toBeInTheDocument();
      leave();
      back();
      expect(await box()).toHaveValue("Ready");
      expect(line()).not.toBeInTheDocument();
    });

    it.each(["here", "away"])("a late send cannot put names back on a new draft (%s)", async (where) => {
      const { api, box, leave, back, confirm } = await start();
      type(await box(), "Ready");
      await send(await box());
      type(await box(), "");
      type(await box(), "Ready tomorrow");
      if (where === "away") leave();
      await confirm();
      if (where === "away") back();
      expect(await box()).toHaveValue("Ready tomorrow");
      type(await box(), "Ready");
      expect(screen.queryByText(translate(lang, "crossChapter.alreadySent", { names: "Dana East" }))).not.toBeInTheDocument();
      expect(api.send).toHaveBeenCalledOnce();
    });

    it("says of nobody that they have a message that was refused or only practised", async () => {
      const { api, box, person, leave, back } = await start(new Error("lost"));
      const line = () => screen.queryByText(translate(lang, "crossChapter.alreadySent", { names: "Dana East" }));
      type(await box(), "Ready");
      await send(await box());
      expect(line()).not.toBeInTheDocument();
      api.send.mockReset().mockResolvedValue({ practice: true, message: { body: "Ready" } });
      fireEvent.click(person("Rio West"));
      const receipt = Promise.withResolvers();
      api.send.mockReturnValueOnce(receipt.promise);
      await send(await box());
      fireEvent.click(person("Dana East"));
      leave();
      await act(async () => receipt.resolve({ practice: true, message: { body: "Ready" } }));
      back();
      expect(await box()).toHaveValue("Ready");
      expect(screen.queryByText(/^(This message already went to|Este mensaje ya se envió a)/)).not.toBeInTheDocument();
    });

    it("waits for a send of an earlier visit, then keeps the words only for the people added", async () => {
      const { api, box, person, leave, back, confirm } = await start();
      type(await box(), "Ready");
      await send(await box());
      leave();
      back();
      const field = await box();
      fireEvent.click(await screen.findByRole("checkbox", { name: /Dana East/ }));
      fireEvent.click(person("Rio West"));
      expect(field.form.querySelector("button[type=submit]")).toHaveAttribute("aria-busy", "true");
      await send(field);
      expect(api.send).toHaveBeenCalledOnce();
      await confirm();
      expect(await box()).toHaveValue("Ready");
      expect([person("Dana East").checked, person("Rio West").checked]).toEqual([false, true]);
      expect(screen.getByText(translate(lang, "crossChapter.addedStay"))).toBeInTheDocument();
      await waitFor(() => expect(field.form.querySelector("button[type=submit]")).not.toHaveAttribute("aria-busy", "true"));
      await send(await box());
      expect(api.send).toHaveBeenLastCalledWith(["west"], "Ready", expect.any(String));
    });

    it("never empties a new draft with the same words when a second press came before the first answer", async () => {
      const receipts = [Promise.withResolvers(), Promise.withResolvers()];
      const { api, box, person, leave, back } = await start();
      api.send.mockReset();
      for (const { promise } of receipts) api.send.mockReturnValueOnce(promise);
      type(await box(), "Ready");
      await send(await box());
      leave();
      back();
      const field = await box();
      fireEvent.click(await screen.findByRole("checkbox", { name: /Dana East/ }));
      await send(field);
      await act(async () => receipts[0].resolve({ conversations: [{ id: "c" }] }));
      expect(field).toHaveValue("");
      type(field, "Ready");
      fireEvent.click(person("Dana East"));
      await act(async () => receipts[1].resolve({ conversations: [{ id: "c" }] }));
      expect(field).toHaveValue("Ready");
      expect(person("Dana East")).toBeChecked();
      expect(api.send).toHaveBeenCalledOnce();
    });

    it("never empties the same words of the next account when the answer belongs to the one before", async () => {
      const receipt = Promise.withResolvers();
      const load = async () => ({ peers: people, muted: false, nextOffset: null });
      const [first, second] = ["one", "two"].map((sendScope) => ({ sendScope, load, send: vi.fn(() => receipt.promise) }));
      const page = (api) => <AppShell lang={lang}><CrossChapterPeersSection api={api} /></AppShell>;
      const { rerender } = render(page(first));
      const write = async () => {
        fireEvent.click(await screen.findByRole("checkbox", { name: /Dana East/ }));
        const field = screen.getByRole("textbox", { name: translate(lang, "crossChapter.message") });
        type(field, "Ready");
        return field;
      };
      await send(await write());
      rerender(page(second));
      await act(async () => {});
      const field = await write();
      await act(async () => receipt.resolve({ conversations: [{ id: "c" }] }));
      expect(field).toHaveValue("Ready");
      expect(screen.getByRole("checkbox", { name: /Dana East/ })).toBeChecked();
    });

    it("keeps the key of an unanswered message through other words, another message and its answer", async () => {
      const { api, box, person, confirm } = await start(new Error("lost"));
      type(await box(), "Friday works");
      await send(await box());
      type(await box(), "Ready");
      await send(await box());
      await confirm();
      expect(await box()).toHaveValue("");
      type(await box(), "Friday works");
      fireEvent.click(person("Dana East"));
      await send(await box());
      expect(api.send.mock.calls[2]).toEqual(api.send.mock.calls[0]);
      expect(api.send.mock.calls[1][2]).not.toBe(api.send.mock.calls[0][2]);
      // Answered now: the same words to the same person are a new message.
      type(await box(), "Friday works");
      fireEvent.click(person("Dana East"));
      await send(await box());
      expect(api.send).toHaveBeenCalledTimes(4);
      expect(api.send.mock.calls[3][2]).not.toBe(api.send.mock.calls[0][2]);
    });
  });

  it.each([["Ready", "closed"], ["Ready ", "closed"], ["Ready tomorrow", "Ready tomorrow"]])("closes a Reply that holds what was sent when the answer comes (%j)", async (typed, left) => {
    const receipt = Promise.withResolvers();
    const messageAction = vi.fn(async (_kind, _id, action) => (action === "state" ? CAPABILITIES : receipt.promise));
    render(<AppShell lang={lang}><SharedMessageActions sourceKind="private" conversationId="conv-1" message={{ id: "m1", conversation_id: "conv-1", body: "Hall at six", reactions: [] }} actorId="member-1" api={{ messageAction }} onNotice={vi.fn()} onReply={vi.fn()} onMessageChange={vi.fn()} /></AppShell>);
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "inbox.reply") }));
    const box = screen.getByRole("textbox", { name: translate(lang, "inbox.replyToMessage") });
    type(box, "Ready");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: translate(lang, "inbox.sendReply") })); });
    type(box, "Ready x");
    type(box, typed);
    await act(async () => receipt.resolve({ id: "m1-reply", body: "Ready" }));
    expect(screen.queryByRole("textbox")?.value ?? "closed").toBe(left);
  });

  it.each(["confirmed", "retyped", "failed", "newer retry", "reopened"])("task landing unmounts during send: %s", async (mode) => {
    const path = "/m/messages?taskThread=task-1";
    window.history.replaceState({}, "", path + "&message=outside-window");
    const landing = Promise.withResolvers();
    const receipt = Promise.withResolvers();
    const api = { loadTaskLanding: vi.fn().mockReturnValueOnce(landing.promise) };
    const data = { ...makeMessagesData(), tasks: [{ id: "task-1", title: "Meet at five", status: "open" }], taskMessages: [] };
    const post = vi.fn().mockReturnValueOnce(receipt.promise).mockResolvedValueOnce({ id: "second" });
    const page = () => <AppShell lang={lang}><MessagesView data={data} desktop messagingApi={api} onReadConversation={vi.fn()}
      onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()} onSendMessage={vi.fn()} onSendTaskMessage={post} /></AppShell>;
    const { rerender } = render(page());
    const composer = async () => within(await screen.findByRole("dialog", { name: "Meet at five" })).getByRole("textbox");
    const box = await composer();
    expect(api.loadTaskLanding).toHaveBeenCalledOnce();
    type(box, "After work");
    await send(box);
    expect(post).toHaveBeenCalledOnce();
    expect(move("/m/cases")).toBe(false);
    await act(async () => landing.resolve(null));
    await waitFor(() => expect(box).not.toBeInTheDocument());
    const reopen = async () => {
      window.history.replaceState({}, "", path);
      rerender(page());
      return composer();
    };
    let next;
    if (mode === "reopened") {
      next = await reopen();
      await send(next);
      expect(post).toHaveBeenCalledOnce();
    }
    if (mode === "newer retry") {
      next = await reopen();
      type(next, "Newer B");
      post.mockReset().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({ id: "sent B" });
      await send(next);
      expect(post).toHaveBeenCalledOnce();
    }
    if (mode === "retyped") {
      next = await reopen();
      type(next, "Different");
      type(next, "After work");
    }
    await act(async () => {
      if (mode === "failed") receipt.reject(new TypeError("Failed to fetch"));
      else receipt.resolve({ id: "saved" });
    });
    next ??= await reopen();
    if (mode === "newer retry") {
      expect(next).toHaveValue("Newer B");
      await send(next);
      expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
      return;
    }
    expect(next).toHaveValue(mode === "confirmed" || mode === "reopened" ? "" : "After work");
    await send(next);
    if (mode === "confirmed" || mode === "reopened") {
      expect(post).toHaveBeenCalledOnce();
    } else if (mode === "failed") {
      expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    } else {
      expect(post.mock.calls[1][2]).not.toBe(post.mock.calls[0][2]);
    }
  });

  it.each([true, false])("discards hidden event A with the thread, second event edited: %s", async (editB) => {
    const thread = {
      id: "conv-1", memberName: "Example Person", memberInitials: "EP", preview: "Newest",
      updatedAt: "2026-12-01T09:00:00Z", awaitingReply: true,
      messages: ["A", "B"].map((body) => ({ id: body, conversation_id: "conv-1", sender_kind: "member", sender_name: "Example Person", body, created_at: "2026-12-01T09:00:00Z", reactions: [] })),
    };
    const api = { ...makeMessagingApi(), loadDesk: async () => ({ queue: [], threads: [thread], broadcasts: [], formsInbox: [],
      kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 } }) };
    render(<AppShell lang={lang}><StewardView canCreateMessageEvent data={{ member: { id: "steward-1", initials: "ES" } }} api={api} onNotice={vi.fn()} /></AppShell>);
    const open = async () => {
      fireEvent.click(await screen.findByText("Newest"));
      return screen.findByRole("dialog", { name: "Example Person" });
    };
    const event = (dialog, n) => {
      fireEvent.click(within(dialog).getAllByRole("button", { name: translate(lang, "steward.messageToEvent") })[n]);
      return dialog.querySelector('.cwk-event-from-message [name="title"]');
    };
    const dialog = await open();
    type(event(dialog, 0), "Hidden A");
    const second = event(dialog, 1);
    if (editB) type(second, "Visible B");
    fireEvent.click(within(dialog).getByRole("button", { name: /^(Close|Cerrar)$/ }));
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "casework.workspace.keepEditing") }));
    expect(event(dialog, 0)).toHaveValue("Hidden A");
    event(dialog, 1);
    fireEvent.click(within(dialog).getByRole("button", { name: /^(Close|Cerrar)$/ }));
    fireEvent.click(await screen.findByRole("button", { name: translate(lang, "casework.workspace.discardAndClose") }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const again = await open();
    expect(event(again, 0)).not.toHaveValue("Hidden A");
    expect(event(again, 1)).not.toHaveValue("Visible B");
    expect(move("/m/messages", { scopeChange: true })).toBe(true);
  });
});
