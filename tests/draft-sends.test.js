// #15782: one place holds the key of a send and whether its answer was lost.
import { describe, expect, it } from "vitest";
import { createDraftSends, endedScheduleKey, failSend, messageSendIntent, rowSendIntent } from "../src/features/messaging/draftSends.js";

describe("the sends of one draft", () => {
  it("keeps one key through a lost answer, and promises only while it holds that key", () => {
    const sends = createDraftSends();
    const key = sends.begin("Yes");
    expect(sends.canRepeat("Yes")).toBe(false);
    sends.lose("Yes");
    expect(sends.canRepeat("Yes")).toBe(true);
    expect(sends.canRepeat("No")).toBe(false);
    expect(sends.begin("Yes")).toBe(key);
    sends.refuse("Yes");
    expect(sends.canRepeat("Yes")).toBe(true);
    sends.clear();
    expect(sends.canRepeat("Yes")).toBe(false);
    expect(sends.begin("Yes")).not.toBe(key);
  });

  it("ends every key once a message is stored, but not the key of one still on its way", () => {
    const sends = createDraftSends();
    sends.begin("Old"); sends.lose("Old");
    sends.begin("A");
    const second = sends.begin("B");
    sends.confirm("A");
    expect(sends.holds("Old")).toBe(false);
    sends.lose("B");
    expect(sends.canRepeat("B")).toBe(true);
    expect(sends.begin("B")).toBe(second);
  });

  it("keeps the key of a send on its way when the box is emptied meanwhile", () => {
    const sends = createDraftSends();
    const key = sends.begin("A");
    sends.clear();
    sends.lose("A");
    expect(sends.canRepeat("A")).toBe(true);
    expect(sends.begin("A")).toBe(key);
  });

  // #16467, a database from before the file: a try whose key was refused goes out
  // without it and may be stored, so no later try is safe to call a repeat.
  const lostKeyed = () => new TypeError("Failed to fetch");
  const lostKeyless = () => Object.assign(new TypeError("Failed to fetch"), { keyless: true });
  it.each([
    ["A, without its key and then with it", [lostKeyless, lostKeyed]],
    ["B, with its key and then without it", [lostKeyed, lostKeyless]],
    ["B, and then with its key once more", [lostKeyed, lostKeyless, lostKeyed]],
  ])("never promises again after a try without its key: %s", (_name, tries) => {
    const sends = createDraftSends();
    let promised;
    for (const failure of tries) { sends.begin("Yes"); promised = failSend(sends, "Yes", failure()); }
    expect([promised, sends.canRepeat("Yes")]).toEqual([false, false]);
    // The whole draft: other words were typed over the ones that may be stored.
    sends.begin("Yes, all"); failSend(sends, "Yes, all", lostKeyed());
    expect(sends.canRepeat("Yes, all")).toBe(false);
    // The next draft starts clean.
    sends.clear();
    sends.begin("Yes"); expect(failSend(sends, "Yes", lostKeyed())).toBe(true);
    failSend(sends, "Yes", lostKeyless()); sends.begin("Yes"); sends.confirm("Yes");
    sends.begin("Yes"); expect(failSend(sends, "Yes", lostKeyed())).toBe(true);
  });

  it("does not call a clear refusal a lost answer, whatever happened before", () => {
    const sends = createDraftSends();
    sends.begin("Yes"); failSend(sends, "Yes", lostKeyed());
    sends.begin("Yes");
    expect(failSend(sends, "Yes", Object.assign(new Error("closed"), { code: "42501" }))).toBe(false);
    expect(sends.canRepeat("Yes")).toBe(true);
  });

  it("knows the send a stored row came from", () => {
    expect(rowSendIntent({ body: " Yes " })).toBe(messageSendIntent("Yes", "", null));
    expect(rowSendIntent({ body: "Yes", scheduled_for: "2099-11-10T14:00:00+00:00" })).toBe(messageSendIntent("Yes", "", "2099-11-10T14:00:00.000Z"));
    expect(rowSendIntent({ body: "Shared resource", resource: { documentId: "d-1" } })).toBe(messageSendIntent("", "d-1", null));
    expect(endedScheduleKey({ status: "pending" })).toBe("");
    expect(endedScheduleKey({ practice: true })).toBe("");
    expect(endedScheduleKey({ status: "cancelled" })).toBe("inbox.scheduleAlreadyCancelled");
  });
});
