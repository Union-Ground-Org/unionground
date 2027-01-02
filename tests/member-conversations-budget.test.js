import { afterEach, expect, it, vi } from "vitest";
import { loadMemberApp } from "../src/lib/memberApi.js";
import { backend } from "./fixtures/memberConversationPages.js";

afterEach(() => { vi.useRealTimers(); });

it("does no conversation work when the route has no budget left", async () => {
  const b = backend(1001);
  try {
    await expect(loadMemberApp(b.client, { id: b.owner }, { conversationReadBudget: () => 0 }))
      .rejects.toMatchObject({ name: "TimeoutError", message: expect.stringContaining("timed out") });
    expect(b.calls.some(call => ["member_conversations", "member_conversation_summaries"].includes(call.table))).toBe(false);
  } finally { b.loader.dispose(); }
});

it("a warm zero is not certified past a route deadline and late pages cannot start summaries", async () => {
  const b = backend(1001, { unread: [], loaderOptions: { loadDeadlineMs: 40 } });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    vi.useFakeTimers();
    await b.loader.loadRoute("messages");
    b.calls.length = 0;
    b.setIntercept(async call => { if (call.table === "member_conversations" && call.url.searchParams.has("id")) await gate; });
    b.loader.invalidateResources(["table:member_conversations", "table:member_conversation_summaries"]);
    const outcome = b.loader.loadRoute("messages").then(data => ({ data }), error => ({ error }));
    await vi.advanceTimersByTimeAsync(40);
    expect((await outcome).error).toBeTruthy();
    // The page read before stays (#15812); its counts are marked as old.
    const kept = () => {
      expect(b.loader.stateForRoute("messages")).toMatchObject({ status: "loaded", refreshError: expect.stringContaining("timed out") });
      expect(b.loader.conversationsStale).toBe(true);
    };
    kept();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(b.calls.some(call => call.table === "member_conversation_summaries")).toBe(false);
    kept();
  } finally { release(); b.loader.dispose(); }
});
