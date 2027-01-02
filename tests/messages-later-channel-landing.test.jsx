// Tooling ledger 1649 (#13987, record #13582): a channel row in Later opens the
// saved post, not only its thread. Messages hands the hub the post id with the thread, and the hub's
// focus handoff lands on it, reading an older post or thread the first page lacks through
// loadChannelLanding (that hand-off is proven in tests/channel-post-landing.test.jsx).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const channelRow = {
  id: "9", status: "in_progress", savedAt: "2026-12-10T19:00:00Z", sourceKind: "channel", messageId: "post-9", targetId: "thread-9",
  author: "Dana R.", place: "night-shift", sentAt: "2026-12-10T09:00:00Z", firstLine: "Older channel post", firstLineEs: null,
};

describe("a channel row in Later opens its saved post", () => {
  it("hands the hub the thread and the saved post", async () => {
    const { MessagesView } = await import("../src/views/MessagesView.jsx");
    const { LanguageProvider } = await import("../src/lib/LanguageContext.jsx");
    const api = {
      listLater: vi.fn(async () => ({ items: [channelRow], next: null, counts: { inProgress: 1, archived: 0, completed: 0 } })),
      setLaterStatus: vi.fn(),
      removeLaterItem: vi.fn(),
    };
    const onOpenTopics = vi.fn();
    render(<LanguageProvider lang="en"><MessagesView desktop data={{ member: { id: "member-1" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] } }}
      messagingApi={api} onNotice={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn()} onOpenTopics={onOpenTopics} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    fireEvent.click(await screen.findByText("Dana R. in night-shift"));
    await waitFor(() => expect(onOpenTopics).toHaveBeenCalledWith("thread-9", "post-9"));
  });

  it("opens a reply thread from Threads as an option, never as the saved-post argument (#13574)", async () => {
    const { MessagesView } = await import("../src/views/MessagesView.jsx");
    const { LanguageProvider } = await import("../src/lib/LanguageContext.jsx");
    const post = (id, body) => ({ id, body, author_name: "Tamarack member", created_at: "2026-12-10T12:00:00Z" });
    const row = { rootId: "root-1", channelId: "space-1", channelName: "Tamarack channel", threadId: "thread-1", root: post("root-1", "Thread body"),
      people: ["Tamarack member"], newestReply: post("reply-1", "Latest reply"), replyCount: 2, unreadReplies: 1, lastActivityAt: "2026-12-10T12:00:00Z" };
    const engagementClient = { rpc: vi.fn(async (name) => name === "count_my_unread_reply_threads" ? { data: 1 }
      : { data: { items: [row], unreadCount: 1, hasMore: false, nextCursor: null } }) };
    const onOpenTopics = vi.fn();
    render(<LanguageProvider lang="en"><MessagesView desktop data={{ member: { id: "member-1" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] } }}
      engagementClient={engagementClient} onNotice={vi.fn()} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn()} onOpenTopics={onOpenTopics} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: /^Threads/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
    expect(onOpenTopics).toHaveBeenLastCalledWith("thread-1", "root-1", { replyRootId: "root-1", readyToReply: true });
    fireEvent.click(screen.getByRole("button", { name: "Tamarack channel" }));
    expect(onOpenTopics).toHaveBeenLastCalledWith("thread-1", "root-1", { replyRootId: "root-1", readyToReply: false });
  });

  it("passes the post into the hub's focus with a fresh handoff, and leaves a thread-only open as it was", () => {
    const app = readFileSync(resolve(process.cwd(), "src/App.jsx"), "utf8");
    // #13574: a reply thread rides as an option, so a saved post's id is never read as a reply root.
    expect(app).toContain('onOpenTopics={(threadId, postId = null, { replyRootId = null, readyToReply = false } = {}) => navigate("hub", "/m/organize", threadId ? { view: "hub", threadId, ...(postId ? { postId, nonce: Date.now() } : {}), ...(replyRootId ? { replyRootId, readyToReply } : {}) } : null)}');
  });
});
