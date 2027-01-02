// Ledger 1532 and 1541 (c): a failed channel read (the spaces, threads, posts
// or read cursors; #13827's channelsDegraded flag) used to leave Messages'
// list looking as if the person had no channels. Messages now says the
// channels could not be loaded, offers Try again, and its Channels and Unread
// counts read as a dash, never as a number it could not know (standards 3.3).
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { MessagesView } from "../src/views/MessagesView.jsx";

afterEach(cleanup);

const conversation = { id: "c-1", stewardName: "Dana Steward", stewardInitials: "DS", unread: 1, updatedAt: "2026-12-10T15:00:00Z", messages: [{ id: "m-1", body: "We are on it.", senderKind: "steward", createdAt: "2026-12-10T15:00:00Z" }] };
const dataWith = (product) => ({ member: { id: "member-1" }, conversations: [conversation], broadcasts: [], product: { spaces: [], documents: [], ...product } });

function show(product, { lang = "en", onRetryChannels } = {}) {
  return render(<LanguageProvider lang={lang}>
    <MessagesView data={dataWith(product)} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} onRetryChannels={onRetryChannels} />
  </LanguageProvider>);
}

const filterButton = (label) => screen.getAllByRole("button", { pressed: false }).concat(screen.getAllByRole("button", { pressed: true }))
  .find((node) => node.closest(".inbox-filters") && node.textContent.startsWith(label));

describe("Messages when the channels could not be read", () => {
  it.each(["en", "es"])("says so, with Try again, instead of a list that looks as if there were no channels (%s)", async (lang) => {
    let finish;
    const onRetryChannels = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    show({ channelsDegraded: true }, { lang, onRetryChannels });
    const notice = screen.getByText(catalogue[lang]["inbox.channelsUnavailable"]);
    expect(notice.closest('[role="status"]')).not.toBeNull();
    const retry = screen.getByRole("button", { name: catalogue[lang]["app.tryAgain"] });
    await act(async () => { fireEvent.click(retry); });
    expect(onRetryChannels).toHaveBeenCalledTimes(1);
    expect(retry).toHaveAttribute("aria-busy", "true");
    await act(async () => { finish(); });
    expect(retry).not.toHaveAttribute("aria-busy", "true");
  });

  it("shows a dash for the Channels and Unread counts, and says nothing about an empty Channels list", () => {
    show({ channelsDegraded: true }, { onRetryChannels: vi.fn() });
    expect(filterButton(catalogue.en["inbox.filter.channel"]).querySelector("b")).toHaveTextContent("–");
    expect(filterButton(catalogue.en["inbox.filter.unread"]).querySelector("b")).toHaveTextContent("–");
    expect(filterButton(catalogue.en["inbox.filter.all"]).querySelector("b")).toHaveTextContent("1");
    fireEvent.click(filterButton(catalogue.en["inbox.filter.channel"]));
    expect(screen.getByText(catalogue.en["inbox.channelsUnavailable"])).toBeInTheDocument();
    expect(screen.queryByText(catalogue.en["inbox.noFilterResults.channel"])).toBeNull();
  });

  it("keeps the notice off the filters that hold no channels, and off a good read", () => {
    const view = show({ channelsDegraded: true });
    fireEvent.click(filterButton(catalogue.en["inbox.filter.direct"]));
    expect(screen.queryByText(catalogue.en["inbox.channelsUnavailable"])).toBeNull();
    // No retry offered when the page has no way to read again.
    fireEvent.click(filterButton(catalogue.en["inbox.filter.all"]));
    expect(screen.getByText(catalogue.en["inbox.channelsUnavailable"])).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: catalogue.en["app.tryAgain"] })).toBeNull();
    view.unmount();
    show({ channelsDegraded: false }, { onRetryChannels: vi.fn() });
    expect(screen.queryByText(catalogue.en["inbox.channelsUnavailable"])).toBeNull();
    expect(filterButton(catalogue.en["inbox.filter.channel"]).querySelector("b")).toHaveTextContent("0");
  });

  // #13898: a failed refresh keeps the last good channel rows,
  // so the line must not say the channels are absent.
  it.each(["en", "es"])("says kept channels may be missing or out of date, and keeps them listed (%s)", (lang) => {
    const thread = { id: "t-1", title: "Shift swaps", kind: "discussion", unreadCount: 2, posts: [{ id: "p-1", body: "Who can cover Friday?", createdAt: "2026-12-10T14:00:00Z" }] };
    show({ channelsDegraded: true, spaces: [{ id: "s-1", name: "Day crew", threads: [thread] }] }, { lang, onRetryChannels: vi.fn() });
    expect(screen.getByText(catalogue[lang]["inbox.channelsStale"])).toBeInTheDocument();
    expect(screen.queryByText(catalogue[lang]["inbox.channelsUnavailable"])).toBeNull();
    expect(screen.getAllByText("Shift swaps").length).toBeGreaterThan(0);
  });

  it("reads only the channel resources again, without Home's dues and deadline reads", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toContain('const CHANNEL_RESOURCES = Object.freeze(["table:chapter_spaces", "table:chapter_threads", "table:chapter_thread_posts", "table:chapter_space_reads", ...CHANNEL_BLOCK_READS]);');
    expect(app).toContain("const retryChannels = () => refresh(undefined, CHANNEL_RESOURCES).catch(");
    expect(app).toContain("onRetryChannels={retryChannels}");
    const retry = app.slice(app.indexOf("const retryChannels = "), app.indexOf("const retrySnapshot = "));
    expect(retry).not.toContain("setHomeReadAttempt");
  });
});
