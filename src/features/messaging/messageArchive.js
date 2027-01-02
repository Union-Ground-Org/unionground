// Each person's own archive of direct messages.
//
// Archive is a view state of one person, never removal
// (docs/contracts/message-body-lifecycle.md, "Archive is a per-person view
// state"). In each conversation a person sees its newest messages, 10 for a
// member and 25 for anyone holding a role; older ones are archived for that
// person automatically. A member may also archive a message by hand, and anyone
// may bring an archived message back. The database stores only those hand
// choices ('archived' or 'restored') and answers the window size, so the
// website and the phone apps cannot disagree on it.
//
// The automatic part is worked out here, over the rows the thread already
// read. Never archived automatically: a message still being sent, an unread
// message addressed to the reader, a saved message, one with a reminder, and
// the message a link landed on.

import { isDirectMessageUnread } from "./unread.js";

export const ARCHIVE_STATE_BATCH = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only stored messages have archive states; a local or practice row (its id is
// not a database id) is never sent to the server.
export function archivableMessageIds(messages) {
  return [...new Set((messages || [])
    .filter((message) => message && !message.pending && UUID.test(String(message.id || "")))
    .map((message) => message.id))];
}

// The server's answer, read defensively: a window size it did not send keeps
// every message on screen rather than hiding any.
export function readArchiveStates(result) {
  const windowSize = Number.isInteger(result?.windowSize) && result.windowSize > 0 ? result.windowSize : null;
  const states = {};
  for (const row of Array.isArray(result?.states) ? result.states : []) {
    if (row && typeof row.messageId === "string" && (row.state === "archived" || row.state === "restored")) {
      states[row.messageId] = row.state;
    }
  }
  return { windowSize, canArchive: result?.canArchive === true, states };
}

function keptOutOfAutomaticArchive(message, focusMessageId, unread) {
  return Boolean(
    message.pending
    || message.id === focusMessageId
    || unread
    || message.saved
    || message.reminder,
  );
}

function byTime(a, b) {
  return String(a.created_at || "").localeCompare(String(b.created_at || "")) || String(a.id).localeCompare(String(b.id));
}

// Splits a conversation's rows into what the reader sees and their archive.
// With no window size (not read yet, or the read failed) nothing is hidden.
export function partitionArchivedMessages(messages, { windowSize = null, states = {}, focusMessageId = null, readerPerspective = "member" } = {}) {
  const rows = [...(messages || [])];
  if (!windowSize) return { visible: rows, archived: [] };
  // On the desk, unread means a member message after the
  // latest confirmed steward reply. The adapter has no member read receipts;
  // those missing receipts must never protect the steward's own old replies.
  const lastStewardReply = readerPerspective === "steward"
    ? rows.filter((message) => message.sender_kind === "steward" && !message.pending).sort(byTime).at(-1)
    : null;
  const recent = new Set(rows.filter((message) => !message.pending).sort(byTime).slice(-windowSize).map((message) => message.id));
  const visible = [];
  const archived = [];
  for (const message of rows) {
    const state = states[message.id];
    const unread = readerPerspective === "steward"
      ? message.sender_kind === "member" && (!lastStewardReply || byTime(message, lastStewardReply) > 0)
      : isDirectMessageUnread(message);
    const hidden = message.id !== focusMessageId && !message.pending && (state === "archived"
      || (state !== "restored" && !recent.has(message.id) && !keptOutOfAutomaticArchive(message, focusMessageId, unread)));
    (hidden ? archived : visible).push(message);
  }
  return { visible, archived: archived.sort(byTime) };
}

// RPC wrappers. The server is the authority: it answers the window size and
// whether this person may archive by hand, and set_member_message_archived
// refuses archiving to anyone but a member (42501) while letting every reader
// bring a message back.
export async function getMessageArchiveStates(client, messageIds) {
  const ids = [...new Set(messageIds || [])];
  let merged = null;
  for (let offset = 0; offset === 0 || offset < ids.length; offset += ARCHIVE_STATE_BATCH) {
    const { data, error } = await client.rpc("get_member_message_archive_states", {
      p_message_ids: ids.slice(offset, offset + ARCHIVE_STATE_BATCH),
    });
    if (error) throw error;
    if (!data || typeof data !== "object") throw new Error("Archive unavailable.");
    merged = merged
      ? { ...data, states: [...(merged.states || []), ...(Array.isArray(data.states) ? data.states : [])] }
      : { ...data, states: Array.isArray(data.states) ? data.states : [] };
  }
  return merged;
}

export async function setMessageArchived(client, messageId, archived) {
  const { data, error } = await client.rpc("set_member_message_archived", {
    p_message_id: messageId,
    p_archived: Boolean(archived),
  });
  if (error) throw error;
  if (!data || (data.state !== "archived" && data.state !== "restored")) throw new Error("Archive not confirmed.");
  return data;
}
