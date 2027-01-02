import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chats, newServer, openPage, PERSON, WORDS } from "./helpers/blockWorld.jsx";
import { knownChannelBlocks } from "../src/features/messaging/blockRule.js";
import { memberChannelBlocks } from "../src/features/messaging/blockedChannelPosts.js";

let page = null;
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline fixture"))); });
afterEach(() => { page?.close(); page = null; cleanup(); vi.unstubAllGlobals(); delete Element.prototype.scrollIntoView; });

// What could not be read again, and what is out of sight at that moment: two sentences.
const LINES = {
  en: { loading: "Checking the current block status…",
    unread: { both: "We could not reload your chats or your list of blocked people, so we cannot confirm whether Pat Tamarack is blocked.",
      chat: "We could not reload your chats to check whether you can write to Pat Tamarack.",
      words: "We could not reload your list of blocked people to check whether posts from Pat Tamarack should be hidden." },
    hidden: { both: "You cannot write here right now, and their channel posts are still hidden.", chat: "You cannot write here right now.", words: "Their channel posts are still hidden." } },
  es: { loading: "Comprobando si el bloqueo sigue activo…",
    unread: { both: "No pudimos volver a cargar tus conversaciones ni tu lista de personas bloqueadas, así que no podemos confirmar si el bloqueo de Pat Tamarack sigue activo.",
      chat: "No pudimos volver a cargar tus conversaciones para comprobar si puedes escribirle a Pat Tamarack.",
      words: "No pudimos volver a cargar tu lista de personas bloqueadas para comprobar si se deben ocultar las publicaciones de Pat Tamarack." },
    hidden: { both: "Por ahora no puedes escribir aquí y sus publicaciones en los canales siguen ocultas.", chat: "Por ahora no puedes escribir aquí.", words: "Sus publicaciones en los canales siguen ocultas." } },
};

describe.each(["en", "es"])("after Unblock (%s)", (lang) => {
  const { loading, unread, hidden } = LINES[lang];
  // The usual case: what could not be read is also what is still hidden.
  const line = { loading, ...Object.fromEntries(["both", "chat", "words"].map((part) => [part, `${unread[part]} ${hidden[part]}`])) };
  const text = (words) => page.find().queryByText(words);
  const button = (key) => page.find().queryByRole("button", { name: page.say(key, { name: "Pat Tamarack" }) });
  const read = async (chat, words) => { await page[chat]("chat"); await page[words]("words"); };
  it("does not announce a current Unblock when another tab reblocked and neither read succeeded", async () => {
    const server = newServer(true);
    page = await openPage(server, { view: true, lang });
    await page.press(false);
    await page.stored(1);
    const other = await openPage(server, { view: true, lang });
    try {
      await other.press(true);
      await other.stored(1);
      await other.confirm(1);
      await other.good("chat");
      await other.good("words");
      expect(other.state()).toMatchObject({ chat: "hidden", words: "hidden", notice: true });
      await page.confirm(1);
      const status = () => page.find().getByText(/.+/, { selector: ".peer-thread__safety [aria-live] p" }).textContent;
      const pending = status();
      await read("fail", "fail");
      expect(page.state()).toMatchObject({ chat: "hidden", words: "hidden", notice: true });
      expect(button("app.tryAgain")).toBeEnabled();
      expect([pending, status()].join(" ")).not.toMatch(/Unblocked\.|You unblocked|Desbloqueo hecho|Desbloqueaste/);
      expect(status()).toContain(lang === "en" ? "cannot confirm" : "no podemos confirmar");
      await page.act(() => fireEvent.click(button("app.tryAgain")));
      await read("good", "good");
      expect(button("inbox.peerUnblock")).toBeEnabled();
      expect(page.state()).toMatchObject({ chat: "hidden", words: "hidden", notice: true });
    } finally { other.close(); }
  });


  async function unblocked() {
    page = await openPage(newServer(true), { view: true, lang });
    const region = page.find().getByText(page.say("inbox.peerBlockedByYou", { name: "Pat Tamarack" })).closest(".peer-thread__safety").querySelector('[aria-live="polite"]');
    expect(region).toBeEmptyDOMElement();
    // What a screen reader hears: each change of the text in the region that stood there before.
    const heard = [];
    const watch = new MutationObserver(() => { if (region.textContent && heard.at(-1) !== region.textContent) heard.push(region.textContent); });
    watch.observe(region, { childList: true, characterData: true, subtree: true });
    button("inbox.peerUnblock").focus();
    await page.press(false);
    await page.stored(1);
    await page.confirm(1);
    return { region, heard };
  }

  it("says that it loads, and brings everything back with the good read, not with the press", async () => {
    const { region, heard } = await unblocked();
    expect(region).toHaveTextContent(line.loading);
    expect(text(page.say("inbox.peerBlockedByYou", { name: "Pat Tamarack" }))).toBeNull();
    expect(page.state()).toMatchObject({ chat: "hidden", words: "hidden" });
    await read("good", "good");
    expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
    expect(text(line.loading)).toBeNull();
    expect(button("app.tryAgain")).toBeNull();
    expect(heard).toEqual([line.loading]);
  });

  it.each([["both", "fail", "fail"], ["chat", "fail", "good"], ["words", "good", "fail"], ["both", "nothing", "nothing"], ["chat", "nothing", "good"]])("says what is still missing (%s: %s, %s), once, and Try again asks again", async (missing, chat, words) => {
    const { region, heard } = await unblocked();
    await read(chat, words);
    expect(region.textContent).toBe(line[missing]);
    expect(page.state()).toMatchObject({ chat: chat === "good" ? "shown" : "hidden", words: words === "good" ? "shown" : "hidden" });
    // The refresh of every half minute fails too: nothing new is said.
    await page.back();
    await read("fail", "fail");
    expect(heard).toEqual([line.loading, line[missing]]);
    const again = button("app.tryAgain");
    expect(again).toBeInTheDocument();
    if (missing !== "words") expect(document.activeElement).toBe(again);
    again.focus();
    await page.act(() => fireEvent.click(again));
    expect(region.textContent).toBe(line.loading);
    expect(document.activeElement).toBe(again);
    await read("good", "good");
    expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
    expect(heard).toEqual([line.loading, line[missing], line.loading]);
  });

  // Unblock is stored and its answer slow. Coming back reads both lists, so the chat
  // and the posts are in sight again when the answer comes and the reads after it fail.
  it.each([["both", "fail", "fail"], ["chat", "fail", "good"], ["words", "good", "fail"]])("says only what could not be read when everything is in sight already (%s: %s, %s)", async (missing, chat, words) => {
    page = await openPage(newServer(true), { view: true, lang });
    await page.press(false);
    await page.stored(1);
    await page.back();
    await read("good", "good");
    expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
    await page.confirm(1);
    await read(chat, words);
    const region = page.find().getByText(unread[missing]).closest('[aria-live="polite"]');
    expect(region.textContent).toBe(unread[missing]);
    expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
    await page.act(() => fireEvent.click(button("app.tryAgain")));
    expect(region.textContent).toBe(line.loading);
    await read("good", "good");
    expect(region).toBeEmptyDOMElement();
    expect(button("app.tryAgain")).toBeNull();
    expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
  });

  it.each([["chat", "good", "fail"], ["words", "fail", "good"]])("says what is still hidden when only the %s came back before the answer", async (_seen, chat, words) => {
    page = await openPage(newServer(true), { view: true, lang });
    await page.press(false);
    await page.stored(1);
    await page.back();
    await read(chat, words);
    await page.confirm(1);
    await read("fail", "fail");
    const still = chat === "good" ? "words" : "chat";
    expect(text(`${unread.both} ${hidden[still]}`)).toBeInTheDocument();
    expect(page.state()).toMatchObject({ chat: chat === "good" ? "shown" : "hidden", words: words === "good" ? "shown" : "hidden" });
  });

  it("speaks only for the chat when the answer to Unblock was lost, because nobody was named", async () => {
    page = await openPage(newServer(true), { view: true, lang });
    await page.press(false);
    await page.stored(1);
    await page.lose(1);
    await page.good("own");
    await read("fail", "fail");
    expect(text(`${unread.both} ${hidden.chat}`)).toBeInTheDocument();
    expect(page.state()).toMatchObject({ chat: "hidden", words: "hidden" });
  });

  // The other person closed the chat meanwhile. That is no newer Block.
  it("keeps the failed list and Try again when the answer to Unblock was lost and the chat is found closed", async () => {
    page = await openPage(newServer(true), { view: true, lang });
    const closed = { ...chats(false), conversations: chats(false).conversations.map((chat) => (chat.id === "peer-1" ? { ...chat, state: "closed" } : chat)) };
    await page.press(false);
    await page.stored(1);
    await page.lose(1);
    await page.give("own", closed);
    await page.give("chat", closed);
    await page.fail("words");
    expect(text(unread.words)).toBeInTheDocument();
    expect(text(page.say("inbox.peerClosed"))).toBeInTheDocument();
    expect(page.state()).toMatchObject({ chat: "hidden", words: "hidden" });
    await page.act(() => fireEvent.click(button("app.tryAgain")));
    await page.give("chat", closed);
    await page.good("words");
    expect(text(unread.words)).toBeNull();
    expect(button("app.tryAgain")).toBeNull();
    expect(page.state()).toMatchObject({ chat: "hidden", words: "shown" });
  });

  // The chat was read, then an answer without content put every chat away.
  describe("when the chats answer without content after Try again", () => {
    const PRIVATE = "Private words of the chat";
    const open = () => ({ ...chats(false), conversations: chats(false).conversations.map((chat) => (chat.id !== "peer-1" ? chat
      : { ...chat, messages: [{ id: "m1", sentByMe: false, body: PRIVATE, createdAt: "2026-12-24T14:00:00Z" }] })) });
    async function triedAgain() {
      await unblocked();
      await page.give("chat", open());
      await page.fail("words");
      await page.leave();
      expect(page.find().queryAllByText(PRIVATE)).not.toEqual([]);
      expect(page.state()).toMatchObject({ chat: "shown", words: "hidden" });
      await page.act(() => fireEvent.click(button("app.tryAgain")));
    }
    const readOnly = () => {
      expect(button("app.tryAgain")).toBeEnabled();
      expect(page.state()).toMatchObject({ chat: "hidden" });
      expect(page.find().queryAllByText(PRIVATE)).toEqual([]);
      // Neither open, nor closed, nor blocked is known.
      for (const key of ["inbox.peerClosed", "inbox.peerBlockedByYou", "inbox.peerConversationEmpty"]) expect(text(page.say(key, { name: "Pat Tamarack" }))).toBeNull();
      expect(button("inbox.peerBlock")).toBeNull();
      expect(text(page.say("inbox.peerNotLoaded"))).toBeInTheDocument();
    };
    // The Contacts window lists the same chats.
    async function contactsSay() {
      await page.act(() => fireEvent.click(button("inbox.contacts")));
      const row = within(screen.getByRole("dialog")).getByRole("button", { name: /Pat Tamarack/ });
      expect(row).toHaveTextContent(page.say("inbox.peerNotLoaded"));
      expect(row).not.toHaveTextContent(page.say("inbox.peerConversationEmpty"));
      await page.act(() => fireEvent.click(row));
    }

    it.each([["both", "fail"], ["chat", "good"]])("keeps the place of the chat, without words, and Try again (%s)", async (missing, words) => {
      await triedAgain();
      await read("nothing", words);
      expect(text(line[missing])).toBeInTheDocument();
      readOnly();
      await contactsSay();
      readOnly();
      // The refresh of every half minute, and the page opened again.
      await page.back();
      await read("nothing", "fail");
      readOnly();
      await page.leave();
      readOnly();
      await page.act(() => fireEvent.click(button("app.tryAgain")));
      await page.give("chat", open());
      await page.good("words");
      expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
      expect(page.find().queryAllByText(PRIVATE)).not.toEqual([]);
      expect(button("app.tryAgain")).toBeNull();
    });

    it("keeps the place too when an ordinary refresh loses the chats and brings the other list", async () => {
      await unblocked();
      await page.give("chat", open());
      await page.fail("words");
      await page.back();
      await read("nothing", "good");
      expect(text(line.chat)).toBeInTheDocument();
      readOnly();
    });

    it("takes a whole list with nobody in it for an answer", async () => {
      await triedAgain();
      await page.give("chat", { ...chats(false), conversations: [] });
      await page.fail("words");
      expect(page.find().queryAllByText("Pat Tamarack")).toEqual([]);
      expect(button("app.tryAgain")).toBeNull();
    });
  });

  // The question "Block?" was answered; it may not stand there again after Unblock.
  it("puts the question before a Block away once a refresh shows the lost Block", async () => {
    page = await openPage(newServer(false), { view: true, lang });
    await page.press(true);
    await page.stored(1);
    await page.lose(1);
    await page.fail("own");
    await read("fail", "fail");
    expect(text(page.say("inbox.peerBlockUnconfirmed"))).toBeInTheDocument();
    expect(button("inbox.peerBlockYes")).toBeEnabled();
    await page.back();
    await read("good", "good");
    expect(text(page.say("inbox.peerBlockedByYou", { name: "Pat Tamarack" }))).toBeInTheDocument();
    expect(text(page.say("inbox.peerBlockUnconfirmed"))).toBeNull();
    await page.act(() => fireEvent.click(button("inbox.peerUnblock")));
    await page.stored(2);
    await page.confirm(2);
    await read("good", "good");
    expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
    expect(button("inbox.peerBlockYes")).toBeNull();
    expect(button("inbox.peerBlock")).toBeInTheDocument();
  });

  it("names no second Unblock while the status is checked", async () => {
    await unblocked();
    expect(button("inbox.peerUnblock")).toBeNull();
    expect(button("inbox.peerChecking")).toHaveAttribute("aria-disabled", "true");
    await read("good", "good");
    expect(button("inbox.peerChecking")).toBeNull();
  });

  it("follows what the page shows while the line stands", async () => {
    const { region } = await unblocked();
    await read("fail", "fail");
    expect(region.textContent).toBe(line.both);
    await page.back();
    await read("good", "fail");
    expect(page.state()).toMatchObject({ chat: "shown", words: "hidden" });
    expect(region.textContent).toBe(line.words);
  });

  it("still says it when Messages is opened again, until a read is good", async () => {
    await unblocked();
    await read("fail", "fail");
    await page.leave();
    expect(text(line.both)).toBeInTheDocument();
    expect(button("app.tryAgain")).toBeInTheDocument();
    await page.back();
    await read("good", "good");
    expect(text(line.both)).toBeNull();
    expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
  });

  it("says that the person is blocked when somebody blocked again elsewhere meanwhile", async () => {
    await unblocked();
    await page.elsewhere(true);
    await read("good", "good");
    expect(text(line.loading)).toBeNull();
    expect(text(page.say("inbox.peerBlockedByYou", { name: "Pat Tamarack" }))).toBeInTheDocument();
    expect(page.state()).toMatchObject({ chat: "hidden", words: "hidden" });
  });

  it("lets the reader unblock again even when only the chat saw the new block", async () => {
    await unblocked();
    await page.elsewhere(true);
    await page.good("chat");
    expect(button("inbox.peerUnblock")).not.toHaveAttribute("aria-disabled", "true");
    await page.fail("words");
    expect(text(page.say("inbox.peerBlockedByYou", { name: "Pat Tamarack" }))).toBeInTheDocument();
    expect(text(line.words)).toBeNull();
    expect(button("inbox.peerUnblock")).toBeEnabled();
    await page.act(() => fireEvent.click(button("app.tryAgain")));
    expect(button("inbox.peerUnblock")).not.toHaveAttribute("aria-disabled", "true");
    await read("good", "fail");
    expect(page.writes).toHaveLength(1);
    await page.act(() => fireEvent.click(button("inbox.peerUnblock")));
    expect(page.writes[1].block).toBe(false);
    await page.stored(2);
    await page.confirm(2);
    await read("good", "good");
    expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
  });

  it("keeps a new local Block when an older recovery read finally answers open", async () => {
    page = await openPage(newServer(true), { view: true, lang });
    await page.press(false);
    await page.stored(1);
    await page.lose(1);
    expect(await page.see("own")).toBe(true);
    await read("good", "good");
    await page.press(true);
    await page.stored(2);
    await page.confirm(2);
    await page.good("own");
    await read("fail", "fail");
    expect(page.state()).toMatchObject({ chat: "hidden", words: "hidden" });
    expect(text(page.say("inbox.peerBlockedByYou", { name: "Pat Tamarack" }))).toBeInTheDocument();
    expect(button("inbox.peerUnblock")).toBeEnabled();
    expect(button("app.tryAgain")).toBeNull();
  });

  it("keeps a good chat read when another refresh fails before the channel list arrives", async () => {
    page = await openPage(newServer(false), { view: true, lang });
    await page.press(true);
    await page.stored(1);
    await page.confirm(1);
    await read("fail", "fail");
    await page.press(false);
    await page.stored(2);
    await page.confirm(2);
    expect(await page.good("chat")).toBe(true);
    await page.back();
    await read("fail", "good");
    await page.replaced("words", "fail");
    expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
    expect(button("inbox.peerUnblock")).toBeNull();
  });

  it("asks for a fresh read when the answer to Unblock was lost, and the page's own read opens nothing", async () => {
    page = await openPage(newServer(true), { view: true, lang });
    await page.press(false);
    await page.stored(1);
    await page.lose(1);
    await page.good("own");
    expect(page.state()).toMatchObject({ chat: "hidden", words: "hidden" });
    expect(text(line.loading)).toBeInTheDocument();
    await read("good", "good");
    expect(page.state()).toMatchObject({ chat: "shown", words: "shown" });
    expect(page.find().queryByRole("alert")).toBeNull();
  });

  it("never says that somebody was unblocked when Block was confirmed after that press", async () => {
    page = await openPage(newServer(true), { view: true, lang });
    await page.press(false);
    await page.stored(1);
    await page.leave();
    await page.press(false);
    await page.stored(2);
    await page.confirm(2);
    await read("good", "good");
    await page.press(true);
    await page.stored(3);
    await page.confirm(3);
    await page.confirm(1);
    await read("fail", "fail");
    expect(text(page.say("inbox.peerBlockedByYou", { name: "Pat Tamarack" }))).toBeInTheDocument();
    expect(text(line.both)).toBeNull();
    expect(button("inbox.peerUnblock")).toBeInTheDocument();
  });

  // The retry of a notice link, an accepted request and a paired view write the whole list.
  it("lets no other writer of the list open a chat that is held", async () => {
    page = await openPage(newServer(false), { view: true, lang });
    await page.press(true);
    await page.stored(1);
    await page.confirm(1);
    await read("fail", "fail");
    await page.act(() => { page.shown.data = { ...page.shown.data, peerContact: chats(false) }; });
    await page.leave();
    expect(page.state().chat).toBe("hidden");
    expect(button("inbox.peerUnblock")).toBeInTheDocument();
  });
});

it("retains chats for an omitted list but replaces them for a whole list with nobody in it", async () => {
  page = await openPage(newServer(true));
  const answer = async (data) => {
    await page.back();
    page.requests.chat.pop().resolve({ data, error: null });
    await page.good("words");
    return page.loader.known(page.lists.chat);
  };
  const before = page.loader.known(page.lists.chat);
  expect(await answer({ available: true })).toEqual({ ...before, failed: true, empty: true });
  expect(page.shown.data.peerContact.conversations.map((chat) => chat.id)).toEqual(["peer-1"]);
  const empty = { ...chats(false), conversations: [] };
  expect(await answer(empty)).toEqual({ data: empty, answers: before.answers + 1, failed: false, empty: false });
  expect(page.shown.data.peerContact.conversations).toEqual([]);
});

// Nobody looks at the chat while its lists come; a later empty answer finds nothing to recover.
it("ends an Unblock whose lists both came while no page shows the chat", async () => {
  page = await openPage(newServer(true));
  await page.press(false);
  await page.stored(1);
  await page.confirm(1);
  await page.good("chat");
  await page.good("words");
  await page.back();
  await page.nothing("chat");
  await page.good("words");
  expect(page.api.unblockState("peer-1")).toBe("");
  expect(page.api.keepBlocks(page.shown.data.peerContact).conversations.map((chat) => chat.id)).toEqual([]);
});

// The first reread fails, and an ordinary refresh brings both lists, seen or not.
it.each([["at once", []], ["after Try again", ["again"]]])("ends a failed Unblock with any good refresh (%s)", async (_when, tries) => {
  page = await openPage(newServer(true));
  await page.press(false);
  await page.stored(1);
  await page.confirm(1);
  await page.fail("chat");
  await page.fail("words");
  expect(page.api.unblockState("peer-1")).toBe("nothing");
  if (tries.length) {
    void page.api.askAgain("peer-1");
    await page.act(() => {});
    await page.nothing("chat");
    await page.good("words");
    expect(page.api.unblockState("peer-1")).toBe("chat");
  }
  await page.back();
  await page.good("chat");
  await page.good("words");
  await page.back();
  await page.nothing("chat");
  await page.good("words");
  expect(page.api.unblockState("peer-1")).toBe("");
  expect(page.api.keepBlocks(page.shown.data.peerContact).conversations.map((chat) => chat.id)).toEqual([]);
});

it("keeps the people blocked in channels put away over a change of chapter, until the new list is read", async () => {
  page = await openPage(newServer(false));
  await page.press(true);
  await page.stored(1);
  await page.confirm(1);
  const known = knownChannelBlocks(page.loader);
  expect(known).toMatchObject({ people: [PERSON], partial: true });
  const next = await openPage(newServer(true));
  next.loader.confirmRows("rpc:get_my_channel_blocks", () => known);
  expect(JSON.stringify(knownChannelBlocks(next.loader))).toContain(PERSON);
  next.close();
  // Nobody known: nothing is carried.
  const fresh = await openPage(newServer(false));
  expect(knownChannelBlocks(fresh.loader)).toBeNull();
  expect(knownChannelBlocks(null)).toBeNull();
  fresh.close();
  expect(WORDS).toBeTruthy();
});

it("says that the list of blocked people is not whole when the chats show more blocks than it has", async () => {
  const known = { people: [PERSON], official: [], chapterId: "chapter" };
  const failed = { data: known, refreshFailure: new Error("late") };
  expect((await memberChannelBlocks(failed, "chapter", ["a"])).unknown).toBe(false);
  expect((await memberChannelBlocks(failed, "chapter", ["a", "b"])).unknown).toBe(true);
  expect((await memberChannelBlocks({ data: known }, "chapter", ["a", "b"])).unknown).toBe(false);
});

// #17337: another device ended one block and made another. The totals are the same.
it("says that the list is not whole when the chats show a block it does not stand for", async () => {
  page = await openPage(newServer(true));
  const flags = () => { const { channelBlocksUnknown, channelsDegraded } = page.shown.data.product; return { channelBlocksUnknown, channelsDegraded: Boolean(channelsDegraded) }; };
  const swapped = { ...chats(false), conversations: chats(false).conversations.map((chat) => (chat.id === "peer-2" ? { ...chat, state: "blocked_by_viewer" } : chat)) };
  // The same block as before: the kept list still counts.
  await page.back();
  await page.good("chat");
  await page.fail("words");
  expect(flags()).toEqual({ channelBlocksUnknown: false, channelsDegraded: false });
  for (let turn = 0; turn < 2; turn += 1) {
    await page.back();
    await page.give("chat", swapped);
    await page.fail("words");
    expect(flags()).toEqual({ channelBlocksUnknown: true, channelsDegraded: true });
  }
  await page.back();
  await page.give("chat", swapped);
  await page.good("words");
  expect(flags()).toEqual({ channelBlocksUnknown: false, channelsDegraded: false });
});

it("takes a block made on this page for one the kept list stands for", async () => {
  page = await openPage(newServer(false));
  await page.press(true);
  await page.stored(1);
  await page.confirm(1);
  await page.good("chat");
  await page.fail("words");
  expect(page.shown.data.product.channelBlocks.people).toEqual([PERSON]);
  expect(page.shown.data.product.channelBlocksUnknown).toBe(false);
});
