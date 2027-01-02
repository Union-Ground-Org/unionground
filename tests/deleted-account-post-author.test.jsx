// #15592: a person who deleted their account is named "Deleted account" on
// their posts, in the reader's language, wherever the website draws an author.
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MentionSearchPanel } from "../src/features/messaging/ChannelControls.jsx";
import { LaterList } from "../src/features/messaging/LaterList.jsx";
import { ChannelReplyReader, ReplyThreadsList } from "../src/features/messaging/ReplyThreads.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";

const at = "2026-12-10T12:00:00Z";
const gone = (id) => ({ id, body: `${id} words`, author_name: "Deleted account", created_at: at });
const dana = (id) => ({ ...gone(id), author_name: "Dana Fictional" });

describe.each([["en", "Deleted account"], ["es", "Cuenta eliminada"]])("a deleted author (%s)", (lang, words) => {
  const t = (key, vars) => translate(lang, key, vars);
  const show = (node) => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
  const shown = () => {
    expect(document.body.textContent).toContain(words);
    if (lang === "es") expect(document.body.textContent).not.toContain("Deleted account");
  };

  it("in the Threads list: people, first post and newest reply", async () => {
    const item = { rootId: "root", channelId: "space", channelName: "Breaks", threadId: "thread", root: gone("root"), newestReply: gone("reply"), people: ["Deleted account", "Dana Fictional"], replyCount: 2, unreadReplies: 1, lastActivityAt: at };
    const client = { rpc: vi.fn().mockResolvedValue({ data: { items: [item], unreadCount: 1, hasMore: false, nextCursor: null } }) };
    show(<ReplyThreadsList client={client} scope="alice" onOpen={vi.fn()} />);
    expect(await screen.findByText(`${words}, Dana Fictional`, { exact: false })).toBeInTheDocument();
    expect(screen.getAllByText(words, { selector: "strong" })).toHaveLength(2);
    shown();
  });

  it("in an open thread, beside the names of people who are still here", async () => {
    const client = { rpc: vi.fn((name) => Promise.resolve(name === "get_my_reply_thread_page" ? { data: { parent: gone("root"), replies: [dana("reply-1"), gone("reply-2")], hasMore: false } } : { data: null, error: null })) };
    show(<ChannelReplyReader client={client} messagingApi={{ messageAction: vi.fn() }} scope="alice" rootId="root" channelId="space" threadId="thread" title="Breaks" onClose={() => {}} />);
    await screen.findByText("root words");
    expect(screen.getAllByText(words, { selector: "strong" })).toHaveLength(2);
    expect(screen.getByText("Dana Fictional")).toBeInTheDocument();
    shown();
  });

  it("in Later and in the mentions list", async () => {
    const saved = { id: "a", sourceKind: "channel", messageId: "post", targetId: "thread", author: "Deleted account", place: "Breaks", firstLine: "Saved words" };
    const api = { listLater: vi.fn().mockResolvedValue({ items: [saved], next: null, counts: { inProgress: 1, completed: 0, archived: 0 } }) };
    const later = show(<LaterList api={api} t={t} lang={lang} onOpen={vi.fn()} formatTime={() => ""} />);
    await screen.findByText("Saved words");
    shown();
    later.unmount();
    const hit = { postId: "p1", threadId: "t1", spaceId: "s1", threadTitle: "Breaks", spaceName: "Shop floor", body: "@Ana can you cover", authorName: "Deleted account", createdAt: at, reason: "mention" };
    show(<MentionSearchPanel t={t} lang={lang} api={{ searchMentions: vi.fn(async () => [hit]) }} onOpenPost={vi.fn()} />);
    await screen.findByRole("button", { name: /Breaks/ });
    shown();
  });
});
