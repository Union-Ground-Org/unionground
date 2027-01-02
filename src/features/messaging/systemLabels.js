import { catalogue } from "../../lib/i18n.js";
import { foldForSearch } from "../../lib/nameSearch.js";

// The loaders recognize this reserved system title separately from authored
// conversation titles. Keep its key until render so a later label save (or
// language change) also updates an already-loaded conversation.
// The server stores the English title as "Chapter steward"; the catalogue now
// writes the role as a title ("Chapter Steward"), so both are matched.
export function withSystemSenderLabels(row, t) {
  const defaults = ["Chapter steward", ...Object.values(catalogue).map((table) => table["inbox.chapterSteward"]).filter(Boolean)];
  const key = row.senderLabelKey ?? (defaults.includes(row.sender) ? "inbox.chapterSteward" : null);
  if (key !== "inbox.chapterSteward") return row;
  const sender = t(key);
  let changed = sender !== row.sender;
  const messages = row.messages?.map((message) => {
    if (message.sender_kind !== "steward" || !defaults.includes(message.sender_name) || message.sender_name === sender) return message;
    changed = true;
    return { ...message, sender_name: sender };
  });
  return changed ? { ...row, sender, ...(messages ? { messages } : {}) } : row;
}

// Publishing a notice stamps its sender with one of two fixed labels
// Keep the stored sender names and their display keys together so announcement
// history can search the stored name when a reader types its translated label.
const NOTICE_SENDER_KEYS = Object.freeze({ "Union officers": "inbox.unionOfficers", "Chapter steward": "inbox.chapterSteward" });
// A Regional rep's notice is stamped "Regional rep · <region>". The
// role reads in the reader's language; the region's name stays as written.
const REGIONAL_SENDER = /^Regional rep · (?=\S)/u;
export function noticeSenderParts(sender) {
  return typeof sender === "string" && REGIONAL_SENDER.test(sender)
    ? [{ key: "demo.hatRegionalRep" }, { text: sender.replace(REGIONAL_SENDER, "") }] : null;
}

export function noticeSenderLabel(sender, t) {
  const regional = noticeSenderParts(sender);
  if (regional) return `${t(regional[0].key)} · ${regional[1].text}`;
  return typeof sender === "string" && Object.hasOwn(NOTICE_SENDER_KEYS, sender) ? t(NOTICE_SENDER_KEYS[sender]) : sender;
}

// Stands for every stored "Regional rep · <region>" in a history search.
export const REGIONAL_NOTICE_SENDERS = "Regional rep";

export function announcementSearchSenders(lowered, t) {
  if (!lowered) return [];
  return [...Object.entries(NOTICE_SENDER_KEYS), [REGIONAL_NOTICE_SENDERS, "demo.hatRegionalRep"]]
    // The whole line as shown, "<role> · <region>", also asks for the region's notices.
    .filter(([sender, key]) => t(key).toLowerCase().includes(lowered)
      || (sender === REGIONAL_NOTICE_SENDERS && lowered.startsWith(`${t(key).toLowerCase()} ·`)))
    .map(([sender]) => sender);
}

// The server names a member's general steward thread "Chapter steward"
// and renames a held conversation whose member account was removed
// "Preserved conversation" (member_message_body_lifecycle). Only those two
// exact stored titles read in the reader's language; a steward's name, and
// any other title, stays as stored.
const SYSTEM_CONVERSATION_TITLE_KEYS = Object.freeze({ "Chapter steward": "inbox.chapterSteward", "Preserved conversation": "admin.legalHoldUnnamed" });
export function systemConversationTitle(title, t) {
  return typeof title === "string" && Object.hasOwn(SYSTEM_CONVERSATION_TITLE_KEYS, title) ? t(SYSTEM_CONVERSATION_TITLE_KEYS[title]) : title;
}

// The conversation search runs on the server against the
// stored title, so a reader who types part of a system title's translated
// label ("Delegado", "preservada") would find nothing. Name the stored titles
// whose label in the reader's language contains the typed text, accents and
// case aside, and that the typed text does not already match.
// Under three letters a query matches too much of a label to be worth a
// second request.
const SYSTEM_TITLE_SEARCH_MIN = 3;
export function systemTitleSearches(query, t) {
  const typed = foldForSearch(query).trim();
  if (typed.length < SYSTEM_TITLE_SEARCH_MIN) return [];
  return Object.entries(SYSTEM_CONVERSATION_TITLE_KEYS)
    .filter(([stored, key]) => foldForSearch(t(key)).includes(typed) && !foldForSearch(stored).includes(typed))
    .map(([stored]) => stored);
}
