import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CatchUpDialog, MarkUnreadButton } from "../src/features/messaging/CatchUpPanel.jsx";
import { catchUpQueue, catchUpTarget, currentCard, isCaughtUp, keepUnread, markReadFailed, markReadStarted, markReadSucceeded, reconcileCatchUp, startCatchUp } from "../src/features/messaging/catchUp.js";
import { markConversationUnread } from "../src/lib/memberApi.js";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";
import { SPACE_READ_RESOURCES, confirmConversationRead, confirmConversationUnread, confirmedSpaceReadProjection, spaceReadConfirmation, withConfirmedStewardUnread } from "../src/features/messaging/confirmedUnread.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";

// Record #13572, area 3: the website's Catch up (look A) and Mark as unread
// (look B). The cards are the unread steward
// conversations and channels, newest first; Keep unread writes nothing; Mark
// as read moves on only once its write lands; Mark as unread clears the read
// time of the steward's newest message.
afterEach(cleanup);

const row = (key, overrides = {}) => ({
  key, sourceType: "conversation", source: { id: key }, title: `Steward ${key}`, preview: `Newest in ${key}`,
  time: "Dec 9", timestamp: 0, unread: 1, ...overrides,
});
const inbox = [
  row("old", { timestamp: 100, unread: 2 }),
  row("read", { timestamp: 500, unread: 0 }),
  row("new", { timestamp: 300 }),
  row("peer", { timestamp: 400, sourceType: "peer", unread: 0 }),
  row("news", { timestamp: 600, sourceType: "channel", source: { id: "thread-1", space_id: "space-1" }, unread: 4 }),
  row("notice", { timestamp: 700, sourceType: "broadcast" }),
];

describe("the Catch up cards", () => {
  it("holds unread steward conversations and channels, newest first, without read private chats or notices", () => {
    expect(catchUpQueue(inbox).map((card) => card.key)).toEqual(["space-space-1", "new", "old"]);
  });

  it("marks a steward conversation by its id and a channel by its space", () => {
    const [news, fresh] = catchUpQueue(inbox);
    expect(catchUpTarget(news)).toEqual({ kind: "channel", id: "space-1" });
    expect(catchUpTarget(fresh)).toEqual({ kind: "conversation", id: "new" });
  });

  // #13728, the same rule as the phones: a channel's read cursor is its space's.
  it("makes one card per channel space, named for the space, counting every thread", () => {
    const threads = [
      row("t1", { sourceType: "channel", source: { id: "t1", space_id: "s1" }, timestamp: 100, unread: 2, preview: "older thread" }),
      row("t2", { sourceType: "channel", source: { id: "t2", space_id: "s1" }, timestamp: 200, unread: 3, preview: "newer thread" }),
    ];
    const [card] = catchUpQueue(threads, new Map([["s1", "Shift swaps"]]));
    expect(catchUpQueue(threads)).toHaveLength(1);
    expect(card).toMatchObject({ key: "space-s1", title: "Shift swaps", unread: 5, preview: "newer thread" });
    expect(catchUpTarget(card)).toEqual({ kind: "channel", id: "s1" });
  });

  it("shows each card to come as it is now and drops what is gone, keeping order and decisions", () => {
    let state = keepUnread(startCatchUp(inbox));
    const now = [row("new", { timestamp: 300, preview: "Message removed" }), row("old", { timestamp: 100, unread: 2 })];
    state = reconcileCatchUp(state, now);
    expect(state.kept).toBe(1);
    expect(currentCard(state)?.preview).toBe("Message removed");
    expect(reconcileCatchUp(state, now)).toBe(state);
    expect(isCaughtUp(reconcileCatchUp(state, []))).toBe(true);
  });

  it("moves on after Keep unread, and after Mark as read only once its write lands", () => {
    let state = startCatchUp(inbox);
    state = keepUnread(state);
    expect(state.kept).toBe(1);
    state = markReadStarted(state);
    expect(keepUnread(state)).toBe(state);
    state = markReadFailed(state, "new");
    expect(state.position).toBe(1);
    expect(state.failed).toBe("new");
    state = markReadSucceeded(markReadStarted(state), "new");
    expect(state.read).toBe(1);
    expect(state.position).toBe(2);
  });
});

function renderEs(node, lang = "en") {
  return render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
}

describe("the Catch up panel", () => {
  it.each(["en", "es"])("shows one card, how many are left, and ends on All caught up (%s)", async (lang) => {
    const words = catalogue[lang];
    const onRead = vi.fn(async () => ({ status: "committed" }));
    const onClose = vi.fn();
    renderEs(<CatchUpDialog items={inbox} onRead={onRead} onClose={onClose} />, lang);
    expect(screen.getByText(words["catchUp.left"].replace("{n}", "3"))).toBeInTheDocument();
    expect(screen.getByText("Steward news")).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: words["catchUp.markRead"] })); });
    expect(onRead).toHaveBeenCalledWith({ kind: "channel", id: "space-1" });
    expect(screen.getByText("Steward new")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: words["catchUp.keepUnread"] }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: words["catchUp.markRead"] })); });
    expect(screen.getByText(words["catchUp.doneTitle"])).toBeInTheDocument();
    expect(screen.getByText(words["catchUp.doneKept.one"])).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: words["catchUp.back"] }));
    expect(onClose).toHaveBeenCalled();
  });

  it("follows a removed message while the panel is open", () => {
    const view = renderEs(<CatchUpDialog items={[row("only", { preview: "secret words" })]} onRead={async () => ({ status: "committed" })} onClose={() => {}} />);
    expect(screen.getByText("secret words")).toBeInTheDocument();
    view.rerender(<LanguageProvider lang="en"><CatchUpDialog items={[row("only", { preview: "Message removed" })]} onRead={async () => ({ status: "committed" })} onClose={() => {}} /></LanguageProvider>);
    expect(screen.queryByText("secret words")).toBeNull();
    expect(screen.getByText("Message removed")).toBeInTheDocument();
  });

  // #13728: a card whose write is on its way shows no content once its conversation leaves the data.
  it("shows no content for a card whose conversation left while its Mark as read is on its way", async () => {
    let answer = () => {};
    const onRead = vi.fn(() => new Promise((resolve) => { answer = () => resolve({ status: "committed" }); }));
    const view = renderEs(<CatchUpDialog items={[row("only", { preview: "secret words" })]} onRead={onRead} onClose={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue.en["catchUp.markRead"] })); });
    view.rerender(<LanguageProvider lang="en"><CatchUpDialog items={[]} onRead={onRead} onClose={() => {}} /></LanguageProvider>);
    expect(screen.queryByText("secret words")).toBeNull();
    expect(screen.queryByText("Steward only")).toBeNull();
    expect(screen.getByText(catalogue.en["catchUp.hiddenTitle"])).toBeInTheDocument();
    await act(async () => { answer(); });
  });

  it("keeps the card and says why when the write fails or is not saved", async () => {
    const onRead = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ status: "queued" });
    renderEs(<CatchUpDialog items={[row("only")]} onRead={onRead} onClose={() => {}} />);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue.en["catchUp.markRead"] })); });
      expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["catchUp.failed"]);
      expect(screen.getByText("Steward only")).toBeInTheDocument();
    }
  });

  // #13572 follow-up, the phones' rule (#13728): a failed card
  // that a refresh then removes (read elsewhere, or no longer the person's to
  // read) still says its Mark as read failed, with none of its content, until
  // the next choice.
  it.each(["en", "es"])("still says a failed Mark as read after a refresh removes its card, until the next choice (%s)", async (lang) => {
    const words = catalogue[lang];
    const onRead = vi.fn().mockRejectedValueOnce(new Error("offline"));
    const items = [row("gone", { timestamp: 300, preview: "private words" }), row("next", { timestamp: 100 })];
    const panel = (list) => <LanguageProvider lang={lang}><CatchUpDialog items={list} onRead={onRead} onClose={() => {}} /></LanguageProvider>;
    const view = render(panel(items));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: words["catchUp.markRead"] })); });
    expect(screen.getByRole("alert")).toHaveTextContent(words["catchUp.failed"]);
    view.rerender(panel([items[1]]));
    expect(words["catchUp.failedGone"]).toBeTruthy();
    expect(screen.getByRole("alert")).toHaveTextContent(words["catchUp.failedGone"]);
    expect(screen.queryByText("private words")).toBeNull();
    expect(screen.queryByText("Steward gone")).toBeNull();
    expect(screen.getByText("Steward next")).toBeInTheDocument();
    expect(screen.getByText(words["catchUp.left.one"])).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: words["catchUp.keepUnread"] }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(words["catchUp.doneKept.one"])).toBeInTheDocument();
  });

  it("says a failed Mark as read on the last card once a refresh removes it, on the end screen", async () => {
    const onRead = vi.fn().mockRejectedValueOnce(new Error("offline"));
    const view = renderEs(<CatchUpDialog items={[row("only", { preview: "private words" })]} onRead={onRead} onClose={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue.en["catchUp.markRead"] })); });
    view.rerender(<LanguageProvider lang="en"><CatchUpDialog items={[]} onRead={onRead} onClose={() => {}} /></LanguageProvider>);
    expect(screen.getByText(catalogue.en["catchUp.doneTitle"])).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["catchUp.failedGone"]);
    expect(screen.queryByText("private words")).toBeNull();
  });

  it("keeps a failure on a card that stays through a refresh, and a retry that lands moves on", async () => {
    const onRead = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ status: "committed" });
    const view = renderEs(<CatchUpDialog items={[row("only", { unread: 2 })]} onRead={onRead} onClose={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue.en["catchUp.markRead"] })); });
    view.rerender(<LanguageProvider lang="en"><CatchUpDialog items={[row("only", { unread: 3 })]} onRead={onRead} onClose={() => {}} /></LanguageProvider>);
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["catchUp.failed"]);
    expect(screen.getByText(catalogue.en["catchUp.unread"].replace("{n}", "3"))).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue.en["catchUp.markRead"] })); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(catalogue.en["catchUp.doneNothing"])).toBeInTheDocument();
  });
});

// Ledger 1742: a choice that moves on takes focus to the next card or the
// ending; a refresh never moves focus unless it ends the stack; nothing puts a
// message's words in a live region.
describe.each(["en", "es"])("where focus goes in the Catch up panel (%s)", (lang) => {
  const words = catalogue[lang];
  const unreadName = (n) => (n === 1 ? words["catchUp.unread.one"] : words["catchUp.unread"].replace("{n}", String(n)));
  const items = [row("first", { timestamp: 300, preview: "first words", time: "Dec 9" }), row("second", { timestamp: 200, preview: "second words", time: "Dec 8" })];
  const panel = (list, onRead) => <LanguageProvider lang={lang}><CatchUpDialog items={list} onRead={onRead} onClose={() => {}} /></LanguageProvider>;
  const dialog = () => screen.getByRole("dialog");
  const noLiveWords = () => {
    for (const region of document.querySelectorAll("[aria-live]")) expect(region.textContent).not.toMatch(/first words|second words/);
  };

  it("leaves the opening focus to the panel, then takes it to the next card after Keep unread", () => {
    render(panel(items, vi.fn()));
    const opening = document.activeElement;
    expect(dialog().contains(opening)).toBe(true);
    expect(opening.tagName).toBe("BUTTON");
    fireEvent.click(screen.getByRole("button", { name: words["catchUp.keepUnread"] }));
    expect(document.activeElement).toBe(screen.getByRole("article", { name: `Steward second, Dec 8, ${unreadName(1)}` }));
    noLiveWords();
  });

  it("takes focus to the next card after a Mark as read that lands, and to the ending after the last", async () => {
    const onRead = vi.fn(async () => ({ status: "committed" }));
    render(panel(items, onRead));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: words["catchUp.markRead"] })); });
    expect(document.activeElement).toBe(screen.getByRole("article", { name: `Steward second, Dec 8, ${unreadName(1)}` }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: words["catchUp.markRead"] })); });
    const ending = screen.getByText(words["catchUp.doneNothing"]);
    expect(document.activeElement).toBe(ending);
    expect(dialog().contains(document.activeElement)).toBe(true);
    noLiveWords();
  });

  it("keeps focus on Mark as read when it fails, and through a refresh of the same card", async () => {
    const onRead = vi.fn().mockRejectedValue(new Error("offline"));
    const view = render(panel(items, onRead));
    const markButton = screen.getByRole("button", { name: words["catchUp.markRead"] });
    markButton.focus();
    await act(async () => { fireEvent.click(markButton); });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: words["catchUp.markRead"] }));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    view.rerender(panel([row("first", { timestamp: 300, preview: "first words", time: "Dec 9", unread: 4 }), items[1]], onRead));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: words["catchUp.markRead"] }));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(words["catchUp.failed"]);
  });

  it("keeps focus when a refresh removes the failed card, and says it once", async () => {
    const onRead = vi.fn().mockRejectedValue(new Error("offline"));
    const view = render(panel(items, onRead));
    const markButton = screen.getByRole("button", { name: words["catchUp.markRead"] });
    markButton.focus();
    await act(async () => { fireEvent.click(markButton); });
    view.rerender(panel([items[1]], onRead));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: words["catchUp.markRead"] }));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(words["catchUp.failedGone"]);
    expect(screen.queryByText("first words")).toBeNull();
  });

  it("takes focus to the ending when a refresh empties the stack, never to the page behind", () => {
    const view = render(panel(items, vi.fn()));
    screen.getByRole("button", { name: words["catchUp.markRead"] }).focus();
    view.rerender(panel([], vi.fn()));
    expect(document.activeElement).toBe(screen.getByText(words["catchUp.doneNothing"]));
    expect(dialog().contains(document.activeElement)).toBe(true);
  });

  // Only a complete read ends on All caught up; a
  // stack whose channels could not be read ends under "Some conversations
  // couldn't load", the panel's heading and its accessible name alike.
  it.each([
    ["a complete read", false, false, "catchUp.doneTitle"],
    ["channels unreadable when it opened", true, true, "catchUp.doneIncompleteTitle"],
    ["channels unreadable after it opened", false, true, "catchUp.doneIncompleteTitle"],
  ])("ends with the heading that fits %s", async (_case, degradedAtOpen, degradedAtEnd, key) => {
    const onRead = vi.fn(async () => ({ status: "committed" }));
    const view = render(<LanguageProvider lang={lang}><CatchUpDialog items={[items[0]]} channelsDegraded={degradedAtOpen} onRead={onRead} onClose={() => {}} /></LanguageProvider>);
    if (degradedAtEnd !== degradedAtOpen) view.rerender(<LanguageProvider lang={lang}><CatchUpDialog items={[items[0]]} channelsDegraded={degradedAtEnd} onRead={onRead} onClose={() => {}} /></LanguageProvider>);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: words["catchUp.markRead"] })); });
    expect(words[key]).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(words[key]);
    expect(screen.getByRole("dialog", { name: words[key] })).toBeInTheDocument();
    if (key !== "catchUp.doneTitle") expect(screen.queryByText(words["catchUp.doneTitle"])).toBeNull();
    // The ending's own line and the focus work stay as they were.
    expect(document.activeElement).toBe(screen.getByText(degradedAtEnd ? words["catchUp.doneNothingRead"] : words["catchUp.doneNothing"]));
  });

  it("puts both choices in the panel's own action row", () => {
    render(panel(items, vi.fn()));
    const keep = screen.getByRole("button", { name: words["catchUp.keepUnread"] });
    const mark = screen.getByRole("button", { name: words["catchUp.markRead"] });
    expect(keep.parentElement).toBe(mark.parentElement);
    expect(keep.parentElement).toHaveClass("catch-up__actions", "catch-up__actions--choices");
  });
});

// #13743 read: a failed channel read returns no channels, the same as "none
// there"; the count is then a dash and the panel says channels were left out
// (standards 3.3). #13827: a channel card that refresh cannot show as
// unread becomes a marker with no posts and no count; what a good read shows
// always wins, and nothing it could have removed is kept in its place.
describe("when the channels could not be read", () => {
  const channelCard = row("t1", { sourceType: "channel", source: { id: "t1", space_id: "s1" }, timestamp: 900, unread: 2, preview: "channel post" });
  const names = new Map([["s1", "General"]]);
  const markerBody = catalogue.en["catchUp.unrefreshedBody"];

  it("turns a channel card it cannot refresh into a marker with no posts, and says channels were left out", () => {
    const view = renderEs(<CatchUpDialog items={[channelCard, row("only")]} onRead={async () => ({ status: "committed" })} onClose={() => {}} />);
    expect(screen.getByText("channel post")).toBeInTheDocument();
    view.rerender(<LanguageProvider lang="en"><CatchUpDialog items={[row("only")]} channelsDegraded onRead={async () => ({ status: "committed" })} onClose={() => {}} /></LanguageProvider>);
    expect(screen.queryByText("channel post")).toBeNull();
    expect(screen.getByText(catalogue.en["catchUp.unrefreshedTitle"])).toBeInTheDocument();
    expect(screen.getByText(markerBody)).toBeInTheDocument();
    expect(screen.getByText(catalogue.en["catchUp.left"].replace("{n}", "2"))).toBeInTheDocument();
    expect(screen.getByText(catalogue.en["catchUp.channelsLeftOut"])).toBeInTheDocument();
  });

  it("drops a channel card whose space a good spaces read no longer lists, while threads are degraded (#13728's twin)", () => {
    const gone = row("t9", { sourceType: "channel", source: { id: "t9", space_id: "s9" }, timestamp: 950, unread: 1, preview: "removed space post" });
    const view = renderEs(<CatchUpDialog items={[channelCard, gone, row("only")]} spaceNames={new Map([["s1", "General"], ["s9", "Old"]])} onRead={async () => ({ status: "committed" })} onClose={() => {}} />);
    expect(screen.getByText("removed space post")).toBeInTheDocument();
    view.rerender(<LanguageProvider lang="en"><CatchUpDialog items={[row("only")]} spaceNames={names} channelsDegraded channelSpacesRead onRead={async () => ({ status: "committed" })} onClose={() => {}} /></LanguageProvider>);
    expect(screen.queryByText("removed space post")).toBeNull();
    expect(screen.getByText(catalogue.en["catchUp.left"].replace("{n}", "2"))).toBeInTheDocument();
    // With the spaces read itself degraded, nothing is known gone: both stay, as markers.
    view.rerender(<LanguageProvider lang="en"><CatchUpDialog items={[row("only")]} spaceNames={new Map()} channelsDegraded onRead={async () => ({ status: "committed" })} onClose={() => {}} /></LanguageProvider>);
    expect(screen.getByText(catalogue.en["catchUp.left"].replace("{n}", "2"))).toBeInTheDocument();
  });

  // Every path a channel card to come can take on a refresh.
  describe("each path of a channel card on a refresh (#13827)", () => {
    const kept = row("t1", { sourceType: "channel", source: { id: "t1", space_id: "s1" }, timestamp: 900, unread: 1, preview: "p-new, since deleted" });
    const readThread = row("t1", { sourceType: "channel", source: { id: "t1", space_id: "s1" }, timestamp: 800, unread: 0, preview: "p-old" });
    const behindSteward = () => keepUnread(startCatchUp([row("c-1", { timestamp: 950 }), kept]));
    const marker = { key: "space-s1", sourceType: "channel", source: { space_id: "s1" }, title: "General", unread: 1, unrefreshed: true };

    it("takes the refreshed card while it shows something unread, degraded or not", () => {
      const fresh = { ...readThread, unread: 2, preview: "p-other" };
      for (const keepChannels of [true, false]) {
        expect(currentCard(reconcileCatchUp(behindSteward(), [fresh], names, { keepChannels, spacesRead: true }))).toMatchObject({ key: "space-s1", title: "General", preview: "p-other", unread: 2 });
      }
    });

    it("drops the card when every channel read is good and it shows nothing unread", () => {
      expect(isCaughtUp(reconcileCatchUp(behindSteward(), [readThread], names, { keepChannels: false, spacesRead: true }))).toBe(true);
    });

    it("keeps only a marker, with no posts and no preview, when a degraded refresh shows nothing unread", () => {
      const next = reconcileCatchUp(behindSteward(), [readThread], names, { keepChannels: true, spacesRead: true });
      expect(currentCard(next)).toEqual(marker);
      expect(JSON.stringify(next.queue.slice(next.position))).not.toContain("p-new");
    });

    it("keeps only a marker when its space is not in the rows at all", () => {
      expect(currentCard(reconcileCatchUp(behindSteward(), [], names, { keepChannels: true, spacesRead: true }))).toEqual(marker);
    });

    it("keeps the marker's key while its Mark as read is on its way, so the answer still lands", () => {
      const pending = markReadStarted(behindSteward());
      const next = reconcileCatchUp(pending, [readThread], names, { keepChannels: true, spacesRead: true });
      expect(currentCard(next)).toEqual(marker);
      expect(currentCard(markReadSucceeded(next, "space-s1"))).toBeNull();
    });

    it("drops the card when the good spaces read no longer lists its space", () => {
      expect(isCaughtUp(reconcileCatchUp(behindSteward(), [], new Map(), { keepChannels: true, spacesRead: true }))).toBe(true);
    });

    it("shows the marker in the panel with the space's name, no posts and no count", () => {
      const steward = row("c-1", { timestamp: 950, preview: "from the steward" });
      const view = renderEs(<CatchUpDialog items={[steward, kept]} spaceNames={names} onRead={async () => ({ status: "committed" })} onClose={() => {}} />);
      view.rerender(<LanguageProvider lang="en"><CatchUpDialog items={[steward, readThread]} spaceNames={names} channelsDegraded channelSpacesRead onRead={async () => ({ status: "committed" })} onClose={() => {}} /></LanguageProvider>);
      fireEvent.click(screen.getByRole("button", { name: catalogue.en["catchUp.keepUnread"] }));
      expect(screen.queryByText("p-new, since deleted")).toBeNull();
      expect(screen.getByRole("heading", { level: 3, name: "General" })).toBeInTheDocument();
      expect(screen.getByText(markerBody)).toBeInTheDocument();
      expect(screen.queryByText(catalogue.en["catchUp.unread.one"].replace("{n}", "1"))).toBeNull();
    });
  });

  it("shows a dash on the Catch up button, never a count it could not read", () => {
    const data = { member: { id: "member-1" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [], channelsDegraded: true } };
    renderEs(<MessagesView data={data} onCatchUpRead={vi.fn()} onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} />);
    const button = screen.getByRole("button", { name: catalogue.en["catchUp.buttonUnknown"] });
    expect(button).toHaveTextContent("–");
    expect(button).not.toHaveTextContent("0");
  });

  it("keeps a space card when the newest thread of its space changes", () => {
    const before = [row("t1", { sourceType: "channel", source: { id: "t1", space_id: "s1" }, timestamp: 900, unread: 2 })];
    const after = [...before, row("t2", { sourceType: "channel", source: { id: "t2", space_id: "s1" }, timestamp: 950, unread: 1, preview: "newer" })];
    const state = reconcileCatchUp(startCatchUp(before), after);
    expect(currentCard(state)).toMatchObject({ key: "space-s1", unread: 3, preview: "newer" });
  });
});

describe("Mark as unread in an open steward conversation", () => {
  it.each(["en", "es"])("closes the conversation once it lands (%s)", async (lang) => {
    const onMarked = vi.fn();
    const onMarkUnread = vi.fn(async () => "marked");
    renderEs(<MarkUnreadButton conversationId="c-1" onMarkUnread={onMarkUnread} onMarked={onMarked} />, lang);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["markUnread.button"] })); });
    expect(onMarkUnread).toHaveBeenCalledWith("c-1");
    expect(onMarked).toHaveBeenCalled();
  });

  it.each([
    [async () => { throw new Error("refused"); }, "markUnread.failed"],
    [async () => "nothing", "markUnread.nothing"],
  ])("stays open and says why (%#)", async (onMarkUnread, key) => {
    const onMarked = vi.fn();
    renderEs(<MarkUnreadButton conversationId="c-1" onMarkUnread={onMarkUnread} onMarked={onMarked} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: catalogue.en["markUnread.button"] })); });
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en[key]);
    expect(onMarked).not.toHaveBeenCalled();
  });
});

describe("markConversationUnread", () => {
  function client({ newest = [{ id: "m-9" }], updated = [{ id: "m-9" }], error = null } = {}) {
    const calls = [];
    const chain = (result) => {
      const builder = new Proxy({}, {
        get: (_target, name) => (name === "then"
          ? (resolve) => resolve(result)
          : (...args) => { calls.push([name, ...args]); return builder; }),
      });
      return builder;
    };
    let step = 0;
    return { calls, from: (table) => { calls.push(["from", table]); step += 1; return chain(step === 1 ? { data: newest, error } : { data: updated, error: null }); } };
  }

  it("clears the read time of the steward's newest unredacted message, the worker's own row only", async () => {
    const db = client();
    await expect(markConversationUnread(db, "member-a", "c-1")).resolves.toBe(true);
    expect(db.calls).toContainEqual(["eq", "sender_kind", "steward"]);
    expect(db.calls).toContainEqual(["is", "redacted_at", null]);
    expect(db.calls).toContainEqual(["update", { read_at: null }]);
    expect(db.calls).toContainEqual(["eq", "id", "m-9"]);
    expect(db.calls.filter(([name, column]) => name === "eq" && column === "user_id")).toEqual([["eq", "user_id", "member-a"], ["eq", "user_id", "member-a"]]);
  });

  it("writes nothing when the steward has not written yet, and fails when the row was refused", async () => {
    const empty = client({ newest: [] });
    await expect(markConversationUnread(empty, "member-a", "c-1")).resolves.toBe(false);
    expect(empty.calls.some(([name]) => name === "update")).toBe(false);
    await expect(markConversationUnread(client({ updated: [] }), "member-a", "c-1")).rejects.toThrow("not marked unread");
  });
});

// #13743. Each test below fails at 63d5b6ba.
describe("round 1: a failed channel refresh, write order, scope and a kept unread", () => {
  afterEach(() => { window.localStorage.clear(); window.history.replaceState({}, "", "/"); });

  it("counts a failed refresh over cached channel rows as degraded", async () => {
    const state = { spacesFail: false };
    const answer = (table) => {
      if (table === "member_profiles") return { data: { id: "member-1", first_name: "Ada", full_name: "Ada Member", chapter_id: "chapter-a" }, error: null };
      if (table === "chapter_spaces") {
        return state.spacesFail
          ? { data: null, error: { code: "PGRST000", message: "spaces read failed" }, status: 500 }
          : { data: [{ id: "s1", chapter_id: "chapter-a", name: "General", updated_at: "2026-12-09T12:00:00Z" }], error: null };
      }
      return { data: [], error: null };
    };
    const client = {
      from(table) {
        const calls = [];
        const query = new Proxy({}, { get(_target, key) {
          if (key === "then") return (resolve, reject) => Promise.resolve(answer(table, calls)).then(resolve, reject);
          return (...args) => { calls.push([key, args]); return query; };
        } });
        return query;
      },
      async rpc(name) { return { data: name === "get_my_channel_blocks" ? { people: [], official: [] } : null, error: null }; },
    };
    const loader = createMemberSessionLoader(client, { id: "member-1" });
    try {
      const first = await loader.loadRoute("messages");
      expect(first.product.channelsDegraded).toBe(false);
      expect(first.product.channelSpacesRead).toBe(true);
      state.spacesFail = true;
      loader.invalidateResources(["table:chapter_spaces"]);
      const kept = await loader.loadRoute("messages");
      expect(loader.failuresForResources(["table:chapter_spaces"])).toHaveLength(1);
      expect(kept.product.channelsDegraded).toBe(true);
      expect(kept.product.channelSpacesRead).toBe(false);
    } finally {
      loader.dispose();
    }
  });

  const steward = (id, sender) => ({
    id, sender, initials: sender.slice(0, 2), preview: `From ${sender}`, dateLabel: "Now", unread: 1,
    messages: [{ id: `${id}-m1`, conversation_id: id, sender_kind: "steward", sender_name: sender, body: `From ${sender}`, created_at: "2026-12-09T14:00:00Z", reactions: [], saved: false }],
  });
  function showThreads(handlers, path = "/m/messages") {
    window.history.replaceState({}, "", path);
    render(
      <LanguageProvider lang="en">
        <MessagesView alt desktop
          data={{ member: { id: "member-1" }, conversations: [steward("c-a", "Dana Steward"), steward("c-b", "Lee Steward")], broadcasts: [], product: { spaces: [], documents: [] } }}
          onSendMessage={vi.fn().mockResolvedValue({})} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()} onOpenHome={vi.fn()}
          {...handlers} />
      </LanguageProvider>,
    );
  }
  const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
  const markButton = () => screen.getByRole("button", { name: catalogue.en["markUnread.button"] });

  it("waits for an opening read already sent before Mark as unread writes", async () => {
    const read = deferred();
    const order = [];
    const onReadConversation = vi.fn(() => { order.push("read sent"); return read.promise.then(() => { order.push("read landed"); }); });
    const onMarkConversationUnread = vi.fn(async () => { order.push("unread"); return "marked"; });
    showThreads({ onReadConversation, onMarkConversationUnread });
    fireEvent.click(screen.getByRole("button", { name: /Dana Steward/ }));
    await waitFor(() => expect(onReadConversation).toHaveBeenCalledWith("c-a"));
    await act(async () => { fireEvent.click(markButton()); });
    expect(onMarkConversationUnread).not.toHaveBeenCalled();
    await act(async () => { read.resolve(); });
    await waitFor(() => expect(onMarkConversationUnread).toHaveBeenCalledWith("c-a"));
    expect(order).toEqual(["read sent", "read landed", "unread"]);
  });

  it("waits for the read a search result's opening sent, as for a click (r1 delta)", async () => {
    const read = deferred();
    const order = [];
    const onReadConversation = vi.fn(() => { order.push("read sent"); return read.promise.then(() => { order.push("read landed"); }); });
    const onMarkConversationUnread = vi.fn(async () => { order.push("unread"); return "marked"; });
    showThreads({ onReadConversation, onMarkConversationUnread, focus: { conversationId: "c-a" } });
    await waitFor(() => expect(onReadConversation).toHaveBeenCalledWith("c-a"));
    await act(async () => { fireEvent.click(markButton()); });
    expect(onMarkConversationUnread).not.toHaveBeenCalled();
    await act(async () => { read.resolve(); });
    await waitFor(() => expect(onMarkConversationUnread).toHaveBeenCalledWith("c-a"));
    expect(order).toEqual(["read sent", "read landed", "unread"]);
  });

  it("waits for the read a link's opening sent, as for a click", async () => {
    const read = deferred();
    const order = [];
    const onReadConversation = vi.fn(() => { order.push("read sent"); return read.promise.then(() => { order.push("read landed"); }); });
    const onMarkConversationUnread = vi.fn(async () => { order.push("unread"); return "marked"; });
    showThreads({ onReadConversation, onMarkConversationUnread }, "/m/messages?conversation=c-a");
    await waitFor(() => expect(onReadConversation).toHaveBeenCalledWith("c-a"));
    await act(async () => { fireEvent.click(markButton()); });
    expect(onMarkConversationUnread).not.toHaveBeenCalled();
    await act(async () => { read.resolve(); });
    await waitFor(() => expect(onMarkConversationUnread).toHaveBeenCalledWith("c-a"));
    expect(order).toEqual(["read sent", "read landed", "unread"]);
  });

  it("cancels an opening read not yet sent, so it never lands after the unread", async () => {
    const onReadConversation = vi.fn().mockResolvedValue(null);
    const onMarkConversationUnread = vi.fn(async () => "marked");
    showThreads({ onReadConversation, onMarkConversationUnread });
    fireEvent.click(screen.getByRole("button", { name: /Dana Steward/ }));
    await act(async () => { fireEvent.click(markButton()); });
    await waitFor(() => expect(onMarkConversationUnread).toHaveBeenCalledWith("c-a"));
    await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
    expect(onReadConversation).not.toHaveBeenCalled();
  });

  it("closes only the conversation it marked, and a new one starts with a fresh button", async () => {
    const unread = deferred();
    const onMarkConversationUnread = vi.fn(() => unread.promise);
    showThreads({ onReadConversation: vi.fn().mockResolvedValue(null), onMarkConversationUnread });
    fireEvent.click(screen.getByRole("button", { name: /Dana Steward/ }));
    await act(async () => { await new Promise((done) => { setTimeout(done, 30); }); });
    await act(async () => { fireEvent.click(markButton()); });
    await waitFor(() => expect(onMarkConversationUnread).toHaveBeenCalledWith("c-a"));
    fireEvent.click(screen.getByRole("button", { name: /Lee Steward/ }));
    expect(screen.getByRole("heading", { level: 2, name: "Lee Steward" })).toBeInTheDocument();
    expect(markButton()).toHaveTextContent(catalogue.en["markUnread.button"]);
    await act(async () => { unread.resolve("marked"); });
    expect(screen.getByRole("heading", { level: 2, name: "Lee Steward" })).toBeInTheDocument();
  });

  it("counts a landed unread on the conversation, even with no steward message loaded", () => {
    const item = { id: "c-a", unread: 0, messages: [
      { id: "m1", sender_kind: "steward", read_at: "2026-12-10T10:00:00Z" },
      { id: "m2", sender_kind: "steward", read_at: "2026-12-10T10:00:00Z", redacted_at: "2026-12-10T10:01:00Z" },
      { id: "m3", sender_kind: "member", read_at: null },
    ] };
    const kept = withConfirmedStewardUnread(item);
    expect(kept.unread).toBe(1);
    expect(kept.messages.map((message) => message.read_at)).toEqual([null, "2026-12-10T10:00:00Z", null]);
    // The steward's newest message can lie outside the loaded window: the
    // conversation still counts unread.
    expect(withConfirmedStewardUnread({ id: "c-a", unread: 0, messages: [{ id: "mine", sender_kind: "member", read_at: null }] }).unread).toBe(1);
  });
});

// #13743: both mechanisms through the real session loader. A read is
// "good" only when it came back without error or refreshFailure; a landed
// write is confirmed at the write and replayed over every projection, on
// every page, until its reads complete a good read after it.
describe("what a good read proves, and a landed write on every page", () => {
  const member = "member-1";
  function backendWith(rows) {
    const failing = new Set();
    const client = {
      from(table) {
        const query = new Proxy({}, { get(_target, key) {
          if (key === "then") {
            const answer = failing.has(table)
              ? { data: null, error: { code: "PGRST000", message: `${table} read failed` }, status: 500 }
              : { data: table === "member_profiles" ? { id: member, first_name: "Ada", full_name: "Ada Member", chapter_id: "chapter-a" } : rows[table] ?? [], error: null };
            return (resolve, reject) => Promise.resolve(answer).then(resolve, reject);
          }
          return () => query;
        } });
        return query;
      },
      async rpc(name) { return { data: name === "get_my_channel_blocks" ? { people: [], official: [] } : null, error: null }; },
    };
    const loader = createMemberSessionLoader(client, { id: member });
    // Read again with these tables failing; a table that failed last time
    // is read again too, now good unless named.
    const reread = async (view, failingTables = []) => {
      const again = new Set([...failing, ...failingTables]);
      failing.clear();
      for (const table of failingTables) failing.add(table);
      loader.invalidateResources([...again].map((table) => `table:${table}`));
      return loader.loadRoute(view);
    };
    return { loader, rows, reread };
  }
  const channelRows = () => ({
    chapter_spaces: [{ id: "s1", chapter_id: "chapter-a", name: "General", updated_at: "2026-12-09T12:00:00Z" }],
    chapter_threads: [{ id: "t1", space_id: "s1", title: "Pay", updated_at: "2026-12-10T09:00:00Z" }],
    chapter_thread_posts: [
      { id: "p-old", thread_id: "t1", author_id: "other", body: "p-old", created_at: "2026-12-10T08:00:00Z" },
      { id: "p-new", thread_id: "t1", author_id: "other", body: "p-new", created_at: "2026-12-10T09:00:00Z" },
    ],
    chapter_space_reads: [{ space_id: "s1", last_read_at: "2026-12-10T08:30:00Z" }],
  });
  const threadOf = (data) => data.product.spaces.find((space) => space.id === "s1")?.threads.find((thread) => thread.id === "t1");

  const unreadOf = (data) => data.conversations.find((item) => item.id === "c-1")?.unread;
  const conversationRows = (unreadCount = 0) => ({
    member_conversations: [{ id: "c-1", user_id: member, updated_at: "2026-12-10T08:00:00Z", title: "Review Steward", counterpart_name: "Review Steward", counterpart_role: "steward" }],
    member_messages: [{ id: "m1", conversation_id: "c-1", user_id: member, sender_kind: "steward", body: "Hello", created_at: "2026-12-10T08:00:00Z", read_at: "2026-12-10T08:05:00Z" }],
    member_conversation_summaries: [{ conversation_id: "c-1", latest_message: "Hello", unread_count: unreadCount }],
  });
  const channelItems = (data) => data.product.spaces.flatMap((space) => space.threads.map((thread) => row(thread.id, {
    sourceType: "channel", source: { id: thread.id, space_id: space.id }, unread: thread.unreadCount, preview: thread.posts[0]?.body, timestamp: 900,
  })));
  const names = new Map([["s1", "General"]]);
  const reconcileWith = (state, data) => reconcileCatchUp(state, channelItems(data), names, { keepChannels: data.product.channelsDegraded, spacesRead: data.product.channelSpacesRead });

  it("counts a failed cursor refresh as degraded, since every channel count comes from it", async () => {
    const { loader, reread } = backendWith(channelRows());
    try {
      expect((await loader.loadRoute("messages")).product).toMatchObject({ channelsDegraded: false, channelSpacesRead: true });
      expect((await reread("messages", ["chapter_space_reads"])).product).toMatchObject({ channelsDegraded: true, channelSpacesRead: true });
    } finally {
      loader.dispose();
    }
  });

  // Threads failed, cursor failed (#13827), and threads failed
  // while a new thread holds the unread post: the deleted post never
  // shows again, and the card is never dropped on a count a failed read made.
  it.each([
    ["the threads refresh fails", ["chapter_threads"], false],
    ["only the cursor refresh fails (#13827)", ["chapter_space_reads"], false],
    ["the threads refresh fails while a new thread holds the unread post (#13827)", ["chapter_threads"], true],
  ])("keeps no deleted post and drops no card when %s", async (_label, failing, newThread) => {
    const { loader, rows, reread } = backendWith(channelRows());
    try {
      const state = keepUnread(startCatchUp([row("c-1", { timestamp: 950 }), ...channelItems(await loader.loadRoute("messages"))], names));
      expect(currentCard(state)).toMatchObject({ key: "space-s1", preview: "p-new" });
      rows.chapter_thread_posts = rows.chapter_thread_posts.filter((post) => post.id !== "p-new");
      if (newThread) {
        rows.chapter_threads = [...rows.chapter_threads, { id: "t2", space_id: "s1", title: "Hours", updated_at: "2026-12-10T10:00:00Z" }];
        rows.chapter_thread_posts = [...rows.chapter_thread_posts, { id: "p-t2", thread_id: "t2", author_id: "other", body: "p-t2", created_at: "2026-12-10T10:00:00Z" }];
      }
      loader.invalidateResources(["table:chapter_thread_posts", "table:chapter_spaces", "table:chapter_threads", "table:chapter_space_reads"]);
      const next = reconcileWith(state, await reread("messages", failing));
      expect(JSON.stringify(next.queue.slice(next.position))).not.toContain("p-new");
      expect(currentCard(next)).toMatchObject({ key: "space-s1", unrefreshed: true });
    } finally {
      loader.dispose();
    }
  });

  it("keeps a landed unread's count on Home and on Messages until a good summaries read after it", async () => {
    const { loader, reread } = backendWith(conversationRows(0));
    try {
      expect(unreadOf(await loader.loadRoute("messages"))).toBe(0);
      // The write lands while Home shows: Home reads none of the conversation reads.
      confirmConversationUnread(loader, "c-1");
      expect(unreadOf(await loader.loadRoute("today"))).toBe(1);
      // Back on Messages, the summaries refresh fails over its zero count.
      expect(unreadOf(await reread("messages", ["member_conversation_summaries"]))).toBe(1);
      // A good summaries read after the write is the answer (here: read again elsewhere).
      expect(unreadOf(await reread("messages", []))).toBe(0);
    } finally {
      loader.dispose();
    }
  });

  it("ends a kept unread's count with a read that lands after it, while the summaries read fails", async () => {
    const { loader, reread } = backendWith(conversationRows(0));
    try {
      await loader.loadRoute("messages");
      confirmConversationUnread(loader, "c-1");
      expect(unreadOf(await reread("messages", ["member_conversation_summaries"]))).toBe(1);
      confirmConversationRead(loader, "c-1", new Set(["m1"]), "2026-12-10T12:00:00Z");
      expect(unreadOf(await reread("messages", ["member_conversation_summaries"]))).toBe(0);
    } finally {
      loader.dispose();
    }
  });

  // #13827: a good summaries read after the read wins over what
  // was kept, even while the messages read fails: a message the steward sent
  // after the read stays counted.
  it("takes a good summaries count over a kept read while the messages read fails (#13827)", async () => {
    const { loader, rows, reread } = backendWith(conversationRows(0));
    try {
      await loader.loadRoute("messages");
      confirmConversationRead(loader, "c-1", new Set(["m1"]), "2026-12-10T12:00:00Z");
      rows.member_conversation_summaries = conversationRows(1).member_conversation_summaries;
      const after = await reread("messages", ["member_messages"]);
      expect(unreadOf(after)).toBe(1);
      expect(after.conversations[0].messages[0].read_at).toBe("2026-12-10T08:05:00Z");
    } finally {
      loader.dispose();
    }
  });

  // #13827 final: a kept read yields to any steward message newer than
  // it that a good messages read brings, even while the summaries read fails.
  it("counts a steward message newer than a kept read once a good messages read brings it, while the summaries read fails (#13827)", async () => {
    const { loader, rows, reread } = backendWith(conversationRows(0));
    try {
      await loader.loadRoute("messages");
      confirmConversationRead(loader, "c-1", new Set(["m1"]), "2026-12-10T12:00:00Z");
      expect(unreadOf(await reread("messages", ["member_conversation_summaries"]))).toBe(0);
      rows.member_messages = [...rows.member_messages, { id: "m2", conversation_id: "c-1", user_id: member, sender_kind: "steward", body: "Later", created_at: "2026-12-10T13:00:00Z", read_at: null }];
      loader.invalidateResources(["table:member_messages"]);
      const after = await reread("messages", ["member_conversation_summaries"]);
      expect(unreadOf(after)).toBe(1);
      expect(after.conversations[0].messages.find((message) => message.id === "m2").read_at).toBeNull();
    } finally {
      loader.dispose();
    }
  });

  // #13827 second final: the browser's clock can run ahead
  // of the database's. A reply the read never covered counts, whatever its
  // time: here the browser read at 12:05 by its clock and the steward replied
  // at 12:01 by the database's.
  it("counts a reply the read never covered even when the browser clock ran ahead of the database (#13827)", async () => {
    const { loader, rows, reread } = backendWith(conversationRows(0));
    try {
      await loader.loadRoute("messages");
      confirmConversationRead(loader, "c-1", new Set(["m1"]), "2026-12-10T12:05:00Z");
      rows.member_messages = [...rows.member_messages, { id: "m2", conversation_id: "c-1", user_id: member, sender_kind: "steward", body: "Reply", created_at: "2026-12-10T12:01:00Z", read_at: null }];
      loader.invalidateResources(["table:member_messages"]);
      const after = await reread("messages", ["member_conversation_summaries"]);
      expect(unreadOf(after)).toBe(1);
      expect(after.conversations[0].messages.find((message) => message.id === "m2").read_at).toBeNull();
    } finally {
      loader.dispose();
    }
  });

  it("keeps a landed space Mark as read over a cursor read that fails, until a good cursor read (third instance)", async () => {
    const { loader, reread } = backendWith(channelRows());
    try {
      expect(threadOf(await loader.loadRoute("messages")).unreadCount).toBe(1);
      loader.confirmProjection(spaceReadConfirmation("s1"), SPACE_READ_RESOURCES, confirmedSpaceReadProjection("s1", "2026-12-10T10:00:00Z"));
      expect(threadOf(await loader.loadRoute("today")).unreadCount).toBe(0);
      expect(threadOf(await reread("messages", ["chapter_space_reads"])).unreadCount).toBe(0);
      // The server's cursor, once read again, is the answer (here: still the
      // old one, as if the write had been undone elsewhere).
      expect(threadOf(await reread("messages", [])).unreadCount).toBe(1);
    } finally {
      loader.dispose();
    }
  });
});
