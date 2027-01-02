import { isRedactedMessage } from "./bodyLifecycle.js";
import { chartReference } from "./sharedChart.js";
import { foldForSearch } from "../../lib/nameSearch.js";

// The Messages page's own search also reads the messages it has loaded, not
// only a row's title and last message. It asks the server for nothing:
// what is not loaded is not searched, and the page says so.

// A two-person conversation arrives with its newest 100 messages
// (list_reward_peer_contact) and no word on whether there are more.
const PEER_MESSAGES = 100;

// The field that holds a row's loaded messages.
const LOADED_IN = { conversation: "messages", peer: "messages", task: "messages", channel: "posts" };
// Read once per loaded conversation, not once per key pressed.
const read = new WeakMap();

function loadedTexts(item) {
  const rows = item.source?.[LOADED_IN[item.sourceType]];
  if (!Array.isArray(rows)) return [];
  if (!read.has(rows)) {
    read.set(rows, rows.flatMap((row) => {
      if (isRedactedMessage(row)) return [];
      return [row.body, row.body_es]
        .filter((text) => typeof text === "string" && text && !chartReference(text))
        .map((text) => ({ id: row.id, text, folded: foldForSearch(text) }));
    }));
  }
  return read.get(rows);
}

// Where a place in the folded text is in the text as written.
function placeInText(text, foldedAt) {
  let written = 0;
  let folded = 0;
  for (const letter of text) {
    if (folded >= foldedAt) break;
    folded += foldForSearch(letter).length;
    written += letter.length;
  }
  return written;
}

// A row shows one short line, so the words before the match are cut to a few.
function around(text, foldedAt) {
  const at = placeInText(text, foldedAt);
  const from = at > 24 ? text.indexOf(" ", at - 20) + 1 : 0;
  return from > 0 && from <= at ? `…${text.slice(from)}` : text;
}

// The newest loaded message that holds the searched words, accents and case
// aside: { id, text } or null, its text cut so that a row's one line shows the
// match.
export function findInMessages(item, words) {
  const typed = foldForSearch(words);
  if (!typed) return null;
  const found = loadedTexts(item).findLast((row) => row.folded.includes(typed));
  return found ? { id: found.id, text: around(found.text, found.folded.indexOf(typed)) } : null;
}

// True when a listed conversation has older messages this page did not load.
export function olderMessagesNotLoaded(items, filter) {
  return items.some((item) => (filter === "all" || filter === "unread" || item.type === filter)
    && (item.sourceType === "peer" ? item.source.messages?.length >= PEER_MESSAGES
      : item.sourceType === "conversation" || item.sourceType === "channel" ? Boolean(item.source.earlierCursor) : false));
}
