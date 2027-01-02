import { describe, expect, it } from "vitest";
import { findInMessages, olderMessagesNotLoaded } from "../src/features/messaging/loadedMessageSearch.js";

// #15727: the Messages page's own search reads the messages it has loaded.
const conversation = (messages, extra = {}) => ({ type: "direct", sourceType: "conversation", source: { messages, ...extra } });

describe("search inside loaded messages", () => {
  it("finds the newest message that holds the words, in any issue", () => {
    const item = conversation([{ id: "m-1", body: "The Schedule moved" }, { id: "m-2", body: "Which schedule?" }, { id: "m-3", body: "Thank you" }]);
    expect(findInMessages(item, "schedule")).toEqual({ id: "m-2", text: "Which schedule?" });
    expect(findInMessages(item, "grievance")).toBeNull();
    expect(findInMessages(item, "")).toBeNull();
  });

  it("finds words typed without their accents, or stored with the accent apart, and still shows the text as written", () => {
    const spanish = conversation([{ id: "m-1", body: "Nos vemos en la reunión del salón" }]);
    for (const typed of ["reunion", "reunión", "REUNIÓN", "salon"]) expect(findInMessages(spanish, typed)?.id).toBe("m-1");
    const apart = "Nos vemos en la reunión del salón grande".normalize("NFD");
    expect(findInMessages(conversation([{ id: "m-2", body: apart }]), "reunión")?.id).toBe("m-2");
    for (const text of [apart, apart.normalize("NFC")]) {
      expect(findInMessages(conversation([{ id: "m-3", body: text }]), "salon").text.normalize("NFC")).toMatch(/^…(?:en )?la reunión del salón grande$/);
    }
  });

  it("never finds a removed message's words", () => {
    expect(findInMessages(conversation([{ id: "m-1", body: "schedule", redacted_at: "2026-12-01T12:00:00Z" }]), "schedule")).toBeNull();
  });

  it("starts the shown line a few words before a match that sits far in", () => {
    const text = "Update: labor relations called this morning and the posted schedule is restored Monday.";
    expect(findInMessages(conversation([{ id: "m-1", body: text }]), "schedule").text).toBe("…and the posted schedule is restored Monday.");
    const joined = `${"a".repeat(60)}schedule`;
    expect(findInMessages(conversation([{ id: "m-1", body: joined }]), "schedule").text).toBe(joined);
  });

  it("reads tasks, two-person conversations and both languages of a channel post, and no other row", () => {
    const messages = [{ id: "m-1", body: "Bring the binder" }];
    for (const sourceType of ["peer", "task"]) expect(findInMessages({ sourceType, source: { messages } }, "binder")?.id).toBe("m-1");
    expect(findInMessages({ sourceType: "channel", source: { posts: [{ id: "p-1", body: "Meeting", body_es: "Reunión" }] } }, "reunión")?.id).toBe("p-1");
    expect(findInMessages({ sourceType: "broadcast", source: { messages } }, "binder")).toBeNull();
    expect(findInMessages({ sourceType: "channel", source: {} }, "binder")).toBeNull();
  });

  it("knows when a listed conversation has older messages that were not loaded", () => {
    const cut = conversation([], { earlierCursor: { createdAt: "2026-12-01T12:00:00Z", id: "m-1" } });
    expect(olderMessagesNotLoaded([cut], "all")).toBe(true);
    expect(olderMessagesNotLoaded([cut], "direct")).toBe(true);
    expect(olderMessagesNotLoaded([cut], "task")).toBe(false);
    expect(olderMessagesNotLoaded([conversation([])], "all")).toBe(false);
    const peer = (count) => ({ type: "direct", sourceType: "peer", source: { messages: Array.from({ length: count }, (_, index) => ({ id: `p-${index}`, body: "x" })) } });
    expect(olderMessagesNotLoaded([peer(99)], "all")).toBe(false);
    expect(olderMessagesNotLoaded([peer(100)], "all")).toBe(true);
  });
});
