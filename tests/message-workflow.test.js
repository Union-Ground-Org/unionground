import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  MESSAGE_WORKFLOW_DEFAULT,
  MESSAGE_WORKFLOW_KEYS,
  findStewardConversation,
  groupMessageItems,
  normalizeMessageWorkflow,
  useMessageWorkflowPreference,
} from "../src/lib/messageWorkflow.js";

// REQ-UG-MESSAGES-HOME-SECTIONS-WITH-NEWEST-FIRST-SWITCH-20261209
// (#13571): the website's Messaging setting is the same two layouts as the
// phone, Sections (the default, the website's grouped page) and Newest first.
const items = [
  { key: "direct", type: "direct", unread: 0 },
  { key: "channel", type: "channel", unread: 2 },
  { key: "task", type: "task", unread: 0 },
  { key: "announcement", type: "announcement", unread: 0 },
  { key: "saved", type: "saved", unread: 0 },
  { key: "reminder", type: "reminder", unread: 0 },
];

describe("messaging layout model", () => {
  it("offers Sections and Newest first, and reads anything else, the retired workflows included, as Sections", () => {
    expect(MESSAGE_WORKFLOW_KEYS).toEqual(["sections", "newest"]);
    expect(MESSAGE_WORKFLOW_DEFAULT).toBe("sections");
    for (const stored of [null, undefined, "", "unknown", "attention", "people-spaces-work", "workstreams"]) {
      expect(normalizeMessageWorkflow(stored)).toBe("sections");
    }
    expect(normalizeMessageWorkflow("newest")).toBe("newest");
  });

  it.each(MESSAGE_WORKFLOW_KEYS)("keeps every authorized item exactly once in %s", (workflow) => {
    const grouped = groupMessageItems(items, workflow).flatMap((group) => group.items.map((item) => item.key));
    expect(grouped).toHaveLength(items.length);
    expect(new Set(grouped)).toEqual(new Set(items.map((item) => item.key)));
  });

  it("keeps the website's grouped page as Sections and one list in the inbox's order as Newest first", () => {
    expect(groupMessageItems(items, "sections").map((group) => [group.key, group.items.map((item) => item.key)])).toEqual([
      ["people", ["direct"]],
      ["spaces", ["channel", "announcement"]],
      ["work", ["task", "saved", "reminder"]],
    ]);
    expect(groupMessageItems(items, "newest")).toEqual([{ key: "newest", items }]);
  });

  it("does not let the steward action fall through to an unrelated first thread", () => {
    const conversations = [
      { id: "peer", sender: "Alex Rivera" },
      { id: "steward", counterpartRole: "steward", sender: "Maria Santos" },
    ];
    expect(findStewardConversation(conversations)?.id).toBe("steward");
    expect(findStewardConversation([{ id: "peer", sender: "Alex Rivera" }])).toBeNull();
  });
});

describe("messaging layout preference storage", () => {
  beforeEach(() => window.localStorage.clear());

  it("keeps one account's choice out of the next account on the same browser", () => {
    const first = renderHook(() => useMessageWorkflowPreference("member-a"));
    act(() => first.result.current[1]("newest"));
    expect(renderHook(() => useMessageWorkflowPreference("member-a")).result.current[0]).toBe("newest");
    expect(renderHook(() => useMessageWorkflowPreference("member-b")).result.current[0]).toBe(MESSAGE_WORKFLOW_DEFAULT);
  });

  it("delivers a layout change to every view mounted for the same account", () => {
    const first = renderHook(() => useMessageWorkflowPreference("member-a"));
    const mirror = renderHook(() => useMessageWorkflowPreference("member-a"));
    act(() => first.result.current[1]("newest"));
    expect(mirror.result.current[0]).toBe("newest");
  });

  it("ignores layout changes emitted for another mounted account", () => {
    const first = renderHook(() => useMessageWorkflowPreference("member-a"));
    const second = renderHook(() => useMessageWorkflowPreference("member-b"));
    act(() => first.result.current[1]("newest"));
    expect(second.result.current[0]).toBe(MESSAGE_WORKFLOW_DEFAULT);
  });

  it("re-reads the stored choice when the signed-in identity changes under a mounted view", () => {
    const seed = renderHook(() => useMessageWorkflowPreference("member-a"));
    act(() => seed.result.current[1]("newest"));
    seed.unmount();
    const view = renderHook(({ memberId }) => useMessageWorkflowPreference(memberId), {
      initialProps: { memberId: "member-a" },
    });
    expect(view.result.current[0]).toBe("newest");
    view.rerender({ memberId: "member-b" });
    expect(view.result.current[0]).toBe(MESSAGE_WORKFLOW_DEFAULT);
  });

  it("reads a stored retired workflow as Sections", () => {
    window.localStorage.setItem("union-ground:messaging-workflow:v1:member-a", "workstreams");
    expect(renderHook(() => useMessageWorkflowPreference("member-a")).result.current[0]).toBe("sections");
  });

  it("clears the pre-scoping unscoped choice and every retired first-visit marker", () => {
    window.localStorage.setItem("unionground:messaging-workflow:v1", "attention");
    window.localStorage.setItem("unionground:messaging-workflow-onboarded:v1", "complete");
    window.localStorage.setItem("union-ground:messaging-workflow-onboarded:v1:member-a", "complete");
    const { result } = renderHook(() => useMessageWorkflowPreference("member-a"));
    expect(result.current[0]).toBe(MESSAGE_WORKFLOW_DEFAULT);
    expect(window.localStorage.getItem("union-ground:messaging-workflow:v1")).toBeNull();
    expect(window.localStorage.getItem("unionground:messaging-workflow-onboarded:v1")).toBeNull();
    expect(window.localStorage.getItem("unionground:messaging-workflow-onboarded:v1:member-a")).toBeNull();
  });

  it("holds the choice and stores nothing until an identity is known", () => {
    const { result } = renderHook(() => useMessageWorkflowPreference(""));
    act(() => result.current[1]("newest"));
    expect(result.current[0]).toBe("newest");
    expect(window.localStorage.length).toBe(0);
  });
});
