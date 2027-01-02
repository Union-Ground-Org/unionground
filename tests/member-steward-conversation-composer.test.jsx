import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";

// REQ-UG-MEMBER-FIND-MY-STEWARD-HOME-ENTRY-20260922, inbox half.
//
// Contact on a steward card that has no thread yet has to land somewhere. It
// cannot mint an empty conversation — start_member_conversation's whole point
// was that a shell can never be stranded — so the inbox opens a composer
// addressed to that steward, and the send creates the bound conversation and
// its first message in one transaction.

function makeData(conversations = []) {
  return {
    member: { id: "member-1" },
    conversations,
    broadcasts: [],
    product: { spaces: [], documents: [] },
  };
}

function show({ focus = null, conversations = [], onStartStewardConversation = vi.fn() } = {}) {
  render(
    <LanguageProvider lang="en">
      <MessagesView
        data={makeData(conversations)}
        focus={focus}
        onSendMessage={vi.fn().mockResolvedValue({})}
        onReadConversation={vi.fn().mockResolvedValue(null)}
        onReadBroadcast={vi.fn().mockResolvedValue(null)}
        onOpenTopics={vi.fn()}
        onStartStewardConversation={onStartStewardConversation}
      />
    </LanguageProvider>,
  );
  return onStartStewardConversation;
}

const PRIYA = {
  id: "conv-priya", counterpartRole: "steward", stewardUserId: "steward-priya",
  sender: "Priya Chandran", initials: "PC", preview: "Hello", dateLabel: "Sep 22", unread: 0,
  messages: [{ id: "m-1", conversation_id: "conv-priya", user_id: "member-1", sender_kind: "steward", sender_name: "Priya Chandran", body: "How did it go?", created_at: "2026-09-22T15:00:00Z", read_at: "2026-09-22T15:00:00Z" }],
};
const composer = () => document.querySelector('.inbox-composer [name="message"]');
function page({ focus = stewardFocus, conversations = [], desktop = false, alt = false, onReadConversation = vi.fn().mockResolvedValue(null), onStartStewardConversation = vi.fn(), ...more } = {}) {
  return <LanguageProvider lang="en">
    <MessagesView data={makeData(conversations)} focus={focus} desktop={desktop} alt={alt}
      onSendMessage={vi.fn().mockResolvedValue({})} onReadConversation={onReadConversation}
      onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()}
      onStartStewardConversation={onStartStewardConversation} {...more} />
  </LanguageProvider>;
}

const stewardFocus = { view: "messages", startStewardUserId: "steward-priya", stewardName: "Priya Chandran" };

describe("steward-addressed first message", () => {
  beforeEach(() => window.localStorage.clear());

  it("opens a composer naming the steward the member pressed Contact on", () => {
    show({ focus: stewardFocus });
    expect(screen.getByRole("heading", { name: "Start a conversation with Priya Chandran" })).toBeInTheDocument();
    expect(screen.getByLabelText("First message to your committee contact")).toBeInTheDocument();
  });

  it("falls back to the localized counterpart name when the card carried none", () => {
    show({ focus: { view: "messages", startStewardUserId: "steward-priya" } });
    expect(screen.getByRole("heading", { name: "Start a conversation with Campaign committee member" })).toBeInTheDocument();
  });

  it("sends the first message against that steward's id and opens the new thread", async () => {
    const onStart = vi.fn(async () => { view.rerender(page({ onStartStewardConversation: onStart, conversations: [PRIYA] })); return { conversationId: "conv-priya" }; });
    const view = render(page({ onStartStewardConversation: onStart }));
    fireEvent.change(screen.getByLabelText("First message to your committee contact"), { target: { value: "Can we talk about my schedule?" } });
    fireEvent.click(screen.getByRole("button", { name: "Start conversation" }));
    await waitFor(() => expect(onStart).toHaveBeenCalledWith("steward-priya", "Can we talk about my schedule?", expect.any(String)));
    // The composer closes once the bound conversation exists.
    await waitFor(() => expect(screen.queryByRole("heading", { name: /Start a conversation with/ })).toBeNull());
    expect(composer()).toHaveValue("");
  });

  it("keeps the composer and shows an error when the send fails", async () => {
    const onStart = vi.fn().mockRejectedValue(new Error("offline"));
    show({ focus: stewardFocus, onStartStewardConversation: onStart });
    fireEvent.change(screen.getByLabelText("First message to your committee contact"), { target: { value: "Help" } });
    fireEvent.click(screen.getByRole("button", { name: "Start conversation" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Start a conversation with Priya Chandran" })).toBeInTheDocument();
  });

  it("lets the member back out without writing anything", () => {
    show({ focus: stewardFocus });
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("heading", { name: /Start a conversation with/ })).toBeNull();
  });

  it("stays out of the way for an ordinary inbox visit", () => {
    show({ focus: null });
    expect(screen.queryByRole("heading", { name: /Start a conversation with/ })).toBeNull();
  });

  it("is not offered when the app passed no steward-scoped starter", () => {
    // App only supplies onStartStewardConversation for a real session; without
    // it the focus must not render a composer that cannot send.
    render(
      <LanguageProvider lang="en">
        <MessagesView
          data={makeData()}
          focus={stewardFocus}
          onSendMessage={vi.fn()}
          onReadConversation={vi.fn().mockResolvedValue(null)}
          onReadBroadcast={vi.fn().mockResolvedValue(null)}
          onOpenTopics={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect(screen.queryByRole("heading", { name: /Start a conversation with/ })).toBeNull();
  });

  it("still honours a plain conversation deep link", async () => {
    const onRead = vi.fn().mockResolvedValue(null);
    render(
      <LanguageProvider lang="en">
        <MessagesView
          data={makeData([{
            id: "conv-1", counterpartRole: "steward", stewardUserId: null, sender: "Chapter steward",
            initials: "CS", preview: "Hi", dateLabel: "Sep 22", unread: 0, messages: [],
          }])}
          focus={{ view: "messages", conversationId: "conv-1" }}
          onSendMessage={vi.fn()}
          onReadConversation={onRead}
          onReadBroadcast={vi.fn().mockResolvedValue(null)}
          onOpenTopics={vi.fn()}
          onStartStewardConversation={vi.fn()}
        />
      </LanguageProvider>,
    );
    await waitFor(() => expect(onRead).toHaveBeenCalledWith("conv-1"));
    expect(screen.queryByRole("heading", { name: /Start a conversation with/ })).toBeNull();
  });

  it("projects the steward id the inbox needs to tell two threads apart", () => {
    show({
      conversations: [
        { id: "a", counterpartRole: "steward", stewardUserId: "steward-sam", sender: "Sam Okafor", initials: "SO", preview: "One", dateLabel: "Sep 21", unread: 0, messages: [] },
        { id: "b", counterpartRole: "steward", stewardUserId: "steward-priya", sender: "Priya Chandran", initials: "PC", preview: "Two", dateLabel: "Sep 22", unread: 0, messages: [] },
      ],
    });
    const feed = document.querySelector(".inbox-feed") ?? document.body;
    expect(within(feed).getByText("Sam Okafor")).toBeInTheDocument();
    expect(within(feed).getByText("Priya Chandran")).toBeInTheDocument();
  });
});

// Fault 5 of the member grade of December 24, 2026: Contact asked for a "first
// message" to a Steward the member already writes to, in the narrow list
// column, with the box below the window and the focus at the top of the page.
describe("Contact on a Steward", () => {
  afterEach(() => endMessageDraftSession());

  it.each([[true, false], [true, true]])("opens the first message in the reading pane with the box focused (desktop=%s, alt=%s)", (desktop, alt) => {
    render(page({ desktop, alt }));
    const heading = screen.getByRole("heading", { name: "Start a conversation with Priya Chandran" });
    expect(heading.closest(".inbox-detail, .ug-msg-thread")).not.toBeNull();
    expect(heading.closest(".inbox-panel, .ug-msg-list")).toBeNull();
    expect(screen.getByLabelText("First message to your committee contact")).toHaveFocus();
    expect(document.querySelector(".message-panes")).toHaveAttribute("data-view", "thread");
    expect(document.querySelector(".inbox-detail__empty, .ug-msg-empty")).toBeNull();
  });

  it("keeps it in the page, with the box focused, at phone width", () => {
    render(page());
    expect(screen.getByLabelText("First message to your committee contact")).toHaveFocus();
  });

  it.each([[false, false], [true, false], [true, true]])("opens the conversation they already have, ready to write (desktop=%s, alt=%s)", async (desktop, alt) => {
    const onReadConversation = vi.fn().mockResolvedValue(null);
    render(page({ desktop, alt, conversations: [PRIYA], onReadConversation }));
    expect(screen.queryByRole("heading", { name: /Start a conversation with/ })).toBeNull();
    expect(screen.getAllByText("How did it go?").length).toBeGreaterThan(0);
    if (desktop) expect(composer()).toHaveFocus();
    await waitFor(() => expect(onReadConversation).toHaveBeenCalledExactlyOnceWith("conv-priya"));
  });

  it("opens it when the conversations are read only after the page, and moves what was typed into the reply", () => {
    const view = render(page({ desktop: true }));
    fireEvent.change(screen.getByLabelText("First message to your committee contact"), { target: { value: "My schedule changed" } });
    view.rerender(page({ desktop: true, conversations: [PRIYA] }));
    expect(screen.queryByRole("heading", { name: /Start a conversation with/ })).toBeNull();
    expect(composer()).toHaveValue("My schedule changed");
    expect(composer()).toHaveFocus();
  });

  it("keeps a first message with no answer on show when its conversation turns up", async () => {
    const onStart = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const view = render(page({ desktop: true, onStartStewardConversation: onStart }));
    fireEvent.change(screen.getByLabelText("First message to your committee contact"), { target: { value: "Help" } });
    fireEvent.click(screen.getByRole("button", { name: "Start conversation" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    view.rerender(page({ desktop: true, onStartStewardConversation: onStart, conversations: [PRIYA] }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("First message to your committee contact")).toHaveValue("Help");
  });

  it("sends those words from the conversation as the first message whose answer was lost, never a second one", async () => {
    const onStart = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const onSendMessage = vi.fn().mockResolvedValue({ messageId: "m-2" });
    const view = render(page({ onStartStewardConversation: onStart, onSendMessage }));
    fireEvent.change(screen.getByLabelText("First message to your committee contact"), { target: { value: "Can we talk?" } });
    fireEvent.click(screen.getByRole("button", { name: "Start conversation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("If it already arrived, it is not sent twice.");
    // Contact is pressed again once the list holds the conversation it started.
    view.rerender(page({ onStartStewardConversation: onStart, onSendMessage, conversations: [PRIYA], focus: { ...stewardFocus, nonce: 2 } }));
    await waitFor(() => expect(composer()).toHaveValue("Can we talk?"));
    fireEvent.submit(composer().form);
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(1));
    expect(onSendMessage).toHaveBeenCalledWith("conv-priya", "Can we talk?", false, null, onStart.mock.calls[0][2]);
    await waitFor(() => expect(composer()).toHaveValue(""));
  });

  it("waits in the list while another conversation is open, with its text", () => {
    const other = { ...PRIYA, id: "conv-general", stewardUserId: null, sender: "Campaign committee member", messages: [] };
    render(page({ desktop: true, conversations: [other] }));
    fireEvent.change(screen.getByLabelText("First message to your committee contact"), { target: { value: "Later today" } });
    fireEvent.click(document.querySelector('[data-inbox-row="direct-conv-general"]'));
    const box = screen.getByLabelText("First message to your committee contact");
    expect(box).toHaveValue("Later today");
    expect(box.closest(".inbox-panel")).not.toBeNull();
    expect(box).not.toHaveFocus();
  });
});
