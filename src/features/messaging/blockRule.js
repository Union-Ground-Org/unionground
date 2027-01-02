// One rule for whom the website shows after a block, and it only hides.
// - A confirmed Block hides at once, whatever was pressed later.
// - The answer to Unblock shows nothing. It asks for both lists again.
// - Only a good read shows somebody again, when it was asked for after the last block
// this session knows of. The list of chats decides the chat, the list of blocked
// people the channel words. A failed, late or empty read shows nothing.
// The session loader keeps the rule for what it reads: a confirmed Block retires the reads
// under way and stands until a good read replaces it. This record keeps it for everything
// else that can reach Messages (a page's own read, a retried notice link, a paired view),
// over leaving the page and over a change of chapter.
// tests/block-one-way-orders.test.js walks the orders on the real loader.
export const PRIVATE_CHATS = "rpc:list_reward_peer_contact";
const CHANNEL_BLOCKS = "rpc:get_my_channel_blocks";
const BLOCKED = "blocked_by_viewer";

/** A list without content, or half a list, is no answer. A whole list with nobody in it is one. */
export const isWholeList = (resource, data) => (resource === PRIVATE_CHATS ? Array.isArray(data?.conversations) : data !== null && data !== undefined);

// held: chat -> the state it is held in, and the moment. unblocked: chat -> what is still asked for.
export const createBlockRecord = () => ({ held: new Map(), unblocked: new Map(), listeners: new Set() });

/** Whom a session's loader keeps out of channels, for the loader that takes over on a change of chapter. */
export function knownChannelBlocks(loader) {
  const blocks = loader?.known?.(CHANNEL_BLOCKS).data;
  return blocks?.people?.length ? { ...blocks, partial: true } : null;
}

export function createBlockRule({ record, getLoader, lists, reread }) {
  const known = (name) => getLoader()?.known?.(name) ?? { data: null, answers: 0, failed: false };
  // An answer counted after a moment was also asked for after it: every hold and every
  // Unblock retires the reads that were under way.
  const moment = (name) => ({ loader: getLoader(), answers: known(name).answers });
  const answeredSince = (was, name) => known(name).answers > (was.loader === getLoader() ? was.answers : 0);
  const tell = () => { for (const listener of [...record.listeners]) listener(); };

  function hold(id, state) {
    record.held.set(id, { state, at: moment(PRIVATE_CHATS) });
    if (state === BLOCKED) record.unblocked.delete(id);
    tell();
  }
  // How the chat has to be shown at least: blocked, closed, or "" when nothing holds it.
  function heldState(id) {
    const own = record.held.get(id);
    if (own && !answeredSince(own.at, PRIVATE_CHATS)) return own.state;
    return known(PRIVATE_CHATS).data?.conversations?.find((item) => item.id === id)?.state === BLOCKED ? BLOCKED : "";
  }
  // Everything Messages shows of the private chats goes through here. An answer without
  // content puts every open chat away. One whose Unblock still waits for a list keeps its
  // place for Try again, without words and closed for writing: what is in it is not known.
  function keepBlocks(workspace) {
    if (!workspace?.conversations) return workspace;
    const shown = new Set(workspace.conversations.map((item) => item.id));
    const waiting = !known(PRIVATE_CHATS).empty ? [] : (known(PRIVATE_CHATS).data?.conversations ?? [])
      .filter((item) => !shown.has(item.id) && unblockState(item.id))
      .map((item) => ({ ...item, state: "closed", closedReason: undefined, unconfirmed: true, messages: [], unreadCount: 0 }));
    let changed = waiting.length > 0;
    const conversations = [...workspace.conversations, ...waiting].map((item) => {
      const held = heldState(item.id);
      if (!held || held === item.state || (held !== BLOCKED && item.state !== "open" && item.state !== undefined)) return item;
      changed = true;
      return { ...item, state: held, closedReason: undefined };
    });
    return changed ? { ...workspace, conversations } : workspace;
  }

  // A page's own read of a chat, after a lost answer. It may hide the chat or close it,
  // never open it; and it closes nothing when a block was learned since it started.
  function startOwnRead(id) {
    const before = record.held.get(id);
    const at = moment(PRIVATE_CHATS);
    return (state) => {
      if (state === "open") return false;
      if (state !== BLOCKED && (record.held.get(id) !== before || answeredSince(at, PRIVATE_CHATS))) return false;
      hold(id, state);
      // It names nobody, so only the lists can put the person's channel posts away. They
      // are asked for once the session has taken this over, which retires older reads.
      if (state === BLOCKED) void Promise.resolve().then(reread).catch(() => {}); // swallow-ok: the next projection keeps the failed read visible
      return true;
    };
  }

  async function ask(id, wait) {
    Object.assign(wait, { running: true, failed: false });
    tell();
    try { await reread(); } catch { wait.failed = true; } // swallow-ok: the chat says what could not be loaded
    wait.running = false;
    unblockState(id); // Ends a wait whose lists both came, also when no page shows the chat.
    tell();
  }
  // Unblock was stored: both lists are asked for again, and the chat says so until they
  // came. Not when a block was learned since the press, where `before` was what held it;
  // a chat found closed since then is no block, and the lists are still asked for.
  // `person` is whom the answer named: a lost one names nobody.
  function unblocked(id, before, person = null) {
    const wait = { person, at: Object.fromEntries(lists.map((name) => [name, moment(name)])), running: true, failed: false, again: false };
    const held = record.held.get(id);
    if (held === before || held?.state !== BLOCKED) record.unblocked.set(id, wait);
    getLoader()?.invalidateResources?.(lists);
    return ask(id, wait);
  }
  /** A fresh Block ends the Unblock notice, even if channels still need a retry. */
  function unblockState(id) {
    const wait = record.unblocked.get(id);
    if (!wait || wait.done) return "";
    // Chats read since and then lost again to an answer without content are missing too.
    const lost = (name) => name === PRIVATE_CHATS && known(name).empty && heldState(id) !== BLOCKED;
    const missing = lists.filter((name) => !answeredSince(wait.at[name], name) || lost(name));
    if (!missing.length) {
      wait.done = !wait.running;
      return "";
    }
    const blockedAgain = !missing.includes(PRIVATE_CHATS) && heldState(id) === BLOCKED;
    if (wait.running) return blockedAgain ? (wait.again ? "retryChannels" : "") : "loading";
    // Said once: a later refresh that fails as well changes nothing here.
    if (!wait.failed && !missing.some((name) => known(name).failed)) return blockedAgain ? "" : "loading";
    wait.failed = true;
    if (blockedAgain) return "blockedChannels";
    return missing.length > 1 ? "nothing" : missing[0] === PRIVATE_CHATS ? "chat" : "channels";
  }
  /** After each change of what was read: an ordinary refresh ends a wait too, whatever page is open. */
  const settle = () => { for (const id of record.unblocked.keys()) unblockState(id); };
  function askAgain(id) {
    const wait = record.unblocked.get(id);
    if (!wait || wait.running) return undefined;
    wait.again = true;
    return ask(id, wait);
  }
  return {
    hold, heldState, heldSince: (id) => record.held.get(id), keepBlocks, startOwnRead, unblocked, unblockState, askAgain, settle,
    askedAgain: (id) => record.unblocked.get(id)?.again === true,
    unblockedPerson: (id) => record.unblocked.get(id)?.person ?? null,
    onBlocks(listener) { record.listeners.add(listener); return () => record.listeners.delete(listener); },
  };
}
