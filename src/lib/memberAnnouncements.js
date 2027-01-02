// The
// member boot reads only the newest MEMBER_ANNOUNCEMENT_LIMIT announcements,
// so Messages could not reach an older one, nor find it by search. These reads
// page further back, and search the whole history, on demand. They use the
// boot read's columns, its retracted filter and its row-level security, so
// audience, chapter and retraction rules are the database's, exactly as for
// the newest page; the boot payload stays bounded.

import { REGIONAL_NOTICE_SENDERS } from "../features/messaging/systemLabels.js";
import { MemberApiError } from "./memberApiError.js";

const ANNOUNCEMENT_PAGE_SIZE = 50;
const COLUMNS = "id,sender,title,body,published_at,locale,audience_scope";
// A refresh rechecks cached rows in chunks that keep the request URL short.
const REVALIDATE_CHUNK = 100;

// PostgREST's or= filter splits on commas and parentheses, and ilike reads `*`,
// `%` and `_` as wildcards. A member's search words are matched literally; a
// query made only of those characters searches nothing.
export function announcementSearchTerm(query) {
  return String(query ?? "").replace(/[,()*%_\\:"]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 120);
}

function requireRows(result, label) {
  if (result?.error) throw new MemberApiError(label, result.error);
  return Array.isArray(result?.data) ? result.data : [];
}

// One page of announcements in the stable order published_at DESC, id DESC.
// - `from` ({ publishedAt }): the first older page. The boot orders by time
//   alone, so rows sharing its oldest time may sit on either side of it; the
//   page starts at that time (inclusive) and the caller drops rows it shows.
// - `after` ({ publishedAt, id }): every later page, strictly after the last
//   row fetched, so any number of equal times pages through without stalling.
// The read receipts of those rows come with them, so read and unread show as
// they do for the newest page.
export async function loadMemberAnnouncements(client, { userId, from = null, after = null, limit = ANNOUNCEMENT_PAGE_SIZE } = {}) {
  let request = client.from("member_broadcasts").select(COLUMNS).is("retracted_at", null)
    .order("published_at", { ascending: false }).order("id", { ascending: false });
  if (after?.publishedAt && after?.id) {
    request = request.or(`published_at.lt.${after.publishedAt},and(published_at.eq.${after.publishedAt},id.lt.${after.id})`);
  } else if (from?.publishedAt) {
    request = request.lte("published_at", from.publishedAt);
  }
  const rows = requireRows(await request.limit(limit + 1), "Announcements");
  const page = rows.slice(0, limit);
  const ids = page.map((row) => row.id);
  const receipts = ids.length && userId
    ? requireRows(await client.from("member_broadcast_receipts").select("broadcast_id").eq("user_id", userId).in("broadcast_id", ids), "Announcement receipts")
    : [];
  const read = new Set(receipts.map((row) => row.broadcast_id));
  return {
    items: page.map((row) => ({
      id: row.id,
      sender: row.sender,
      title: row.title,
      body: row.body,
      publishedAt: row.published_at,
      locale: row.locale || "en",
      audience: row.audience_scope || null,
      unread: !read.has(row.id),
    })),
    hasMore: rows.length > limit,
  };
}

// The ids among `ids` this member may still read now: not retracted, and inside
// the audience row-level security gives the current session.
export async function revalidateMemberAnnouncements(client, ids) {
  const kept = new Set();
  for (let index = 0; index < ids.length; index += REVALIDATE_CHUNK) {
    const chunk = ids.slice(index, index + REVALIDATE_CHUNK);
    const rows = requireRows(await client.from("member_broadcasts").select("id").is("retracted_at", null).in("id", chunk), "Announcements");
    for (const row of rows) kept.add(row.id);
  }
  return kept;
}

// Whole-history search uses the list's own
// matching rule, and the limit applies after that rule. The server is asked for
// candidates that contain the search's longest word (or a stored system sender
// whose translated label the member typed), newest first; each candidate is
// kept only when `matches` (the list's rule: the typed text, punctuation
// included, inside the title, the text or the sender the member sees) accepts
// it. Candidates are read a page at a time through the strict cursor until
// `limit` matches are found, the history ends, or `maxPages` pages were read.
// - capped: more than `limit` rows match; the newest `limit` are returned.
// - partial: the page budget ran out first; `scanned` candidates were read.
export async function searchMemberAnnouncements(client, { userId, query = "", senders = [], matches = () => true, limit = ANNOUNCEMENT_PAGE_SIZE, pageSize = 100, maxPages = 10 } = {}) {
  const words = announcementSearchTerm(query).split(" ").filter(Boolean);
  const key = words.reduce((longest, word) => (word.length > longest.length ? word : longest), "");
  const clauses = [
    ...(key ? [`title.ilike.*${key}*`, `body.ilike.*${key}*`, `sender.ilike.*${key}*`] : []),
    ...senders.filter((sender) => /^[A-Za-z ]{1,40}$/u.test(sender)).map((sender) => (sender === REGIONAL_NOTICE_SENDERS ? `sender.like.${sender}*` : `sender.eq.${sender}`)),
  ];
  if (!clauses.length) return { items: [], capped: false, partial: false, scanned: 0 };
  const kept = [];
  let after = null;
  let scanned = 0;
  let more = true;
  for (let page = 0; page < maxPages && more && kept.length <= limit; page += 1) {
    let request = client.from("member_broadcasts").select(COLUMNS).is("retracted_at", null)
      .order("published_at", { ascending: false }).order("id", { ascending: false });
    if (after) request = request.or(`published_at.lt.${after.publishedAt},and(published_at.eq.${after.publishedAt},id.lt.${after.id})`);
    const rows = requireRows(await request.or(clauses.join(",")).limit(pageSize + 1), "Announcements");
    more = rows.length > pageSize;
    const pageRows = rows.slice(0, pageSize);
    scanned += pageRows.length;
    for (const row of pageRows) {
      const item = { id: row.id, sender: row.sender, title: row.title, body: row.body, publishedAt: row.published_at, locale: row.locale || "en", audience: row.audience_scope || null };
      if (matches(item)) kept.push(item);
    }
    const last = pageRows.at(-1);
    if (last) after = { publishedAt: last.published_at, id: last.id };
  }
  const items = kept.slice(0, limit);
  const ids = items.map((item) => item.id);
  const receipts = ids.length && userId
    ? requireRows(await client.from("member_broadcast_receipts").select("broadcast_id").eq("user_id", userId).in("broadcast_id", ids), "Announcement receipts")
    : [];
  const read = new Set(receipts.map((row) => row.broadcast_id));
  const capped = kept.length > limit;
  return { items: items.map((item) => ({ ...item, unread: !read.has(item.id) })), capped, partial: !capped && more, scanned };
}
