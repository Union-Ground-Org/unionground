// #16000: a notice of a message between a member and a Steward opens that
// conversation on the website, and its arrival or opening re-reads the
// member's conversations. A notice without a well-formed id stays plain text.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { notificationDestination } from "../src/lib/notificationDestinations.js";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { notificationRefreshResources } from "../src/lib/memberSessionLoader.js";

const CONVERSATION = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const OTHER = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const notice = (copyKey) => ({
  id: "n1",
  kind: "messages",
  copy_key: copyKey,
  title: "New message",
  body: "Open Messages to read it.",
  member_conversation_id: CONVERSATION,
});

function view(conversations) {
  return (
    <LanguageProvider lang="en">
      <MessagesView
        data={{ member: { id: "member-16000" }, conversations, broadcasts: [], product: { spaces: [], documents: [] } }}
        onSendMessage={vi.fn().mockResolvedValue({})}
        onReadConversation={vi.fn().mockResolvedValue(null)}
        onReadBroadcast={vi.fn().mockResolvedValue(null)}
        onOpenTopics={vi.fn()}
        desktop
      />
    </LanguageProvider>
  );
}

const conversation = (id, sender) => ({
  id,
  sender,
  initials: sender.slice(0, 2).toUpperCase(),
  messages: [{ id: `${id}-m`, body: "Note", createdAt: "2026-12-25T07:00:00Z" }],
});

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/m");
});

describe("a member and Steward message notice", () => {
  it("opens the member's own conversation in Messages", () => {
    expect(notificationDestination(notice("steward.message"))).toEqual({
      view: "messages",
      path: `/m/messages?conversation=${CONVERSATION}`,
    });
  });

  it("opens the Steward's notice on the Steward desk, which lists conversations the Steward does not own", () => {
    expect(notificationDestination(notice("member.message"))).toEqual({
      view: "steward",
      path: `/m/steward?thread=${CONVERSATION}`,
    });
  });

  it("stays plain text without a well-formed conversation id", () => {
    for (const value of [null, undefined, "", "not-a-uuid", `${CONVERSATION}&filter=all`, 42]) {
      expect(notificationDestination({ ...notice("steward.message"), member_conversation_id: value })).toBeNull();
    }
    expect(notificationDestination({ ...notice("steward.message"), kind: "general" })).toBeNull();
    expect(notificationDestination({ ...notice("channel.mention") })).toBeNull();
  });

  it("follows the language on screen, in both directions", () => {
    const stored = (copyKey, title, body) => ({ kind: "messages", copy_key: copyKey, title, body });
    const memberEn = stored("member.message", "New message from a worker", "Open Messages to read it.");
    const stewardEs = stored("steward.message", "Nuevo mensaje de tu miembro del comité", "Abre Mensajes para leerlo.");
    const shown = (item, lang) => notificationPresentation(item, { lang });
    expect(shown(memberEn, "es")).toMatchObject({ title: "Nuevo mensaje de un trabajador", body: "Abre Mensajes para leerlo." });
    expect(shown(stewardEs, "en")).toMatchObject({ title: "New message from your committee member", body: "Open Messages to read it." });
    expect(shown({ ...memberEn, copy_key: null }, "es")).toMatchObject({ title: memberEn.title, body: memberEn.body });
  });

  it("re-reads the member conversations when the notice arrives or is opened", () => {
    expect(notificationRefreshResources(notice("steward.message"))).toEqual([
      "table:member_conversations",
      "table:member_messages",
      "table:member_conversation_summaries",
    ]);
    expect(notificationRefreshResources(notice("member.message"))).toEqual(notificationRefreshResources(notice("steward.message")));
    expect(notificationRefreshResources({ kind: "general", copy_key: "steward.message" })).toEqual([]);
  });
});

describe("Messages opened from a member and Steward message notice", () => {
  it("opens that conversation", async () => {
    window.history.replaceState({}, "", `/m/messages?conversation=${CONVERSATION}`);
    render(view([conversation(OTHER, "other committee member"), conversation(CONVERSATION, "Assigned committee member")]));
    await waitFor(() => expect(document.querySelector(".inbox-detail__head-name")?.textContent).toBe("Assigned committee member"));
  });

  it("leaves the ordinary inbox for a conversation the member does not have", async () => {
    window.history.replaceState({}, "", `/m/messages?conversation=${CONVERSATION}`);
    render(view([conversation(OTHER, "other committee member")]));
    await waitFor(() => expect(screen.getAllByText("other committee member").length).toBeGreaterThan(0));
    expect(document.querySelector(".inbox-detail__head-name")).toBeNull();
  });
});
