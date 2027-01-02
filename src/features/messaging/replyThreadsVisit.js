// Every SAMPLE visitor wears the same shared demo
// persona, and a shared demo persona's marks stay in that visit. For that persona Threads reads through this client: Mark as read and
// the reader's automatic mark write nothing to the server, and the list and
// the count show those marks for the rest of the visit. Every read still goes
// to the server unchanged, so access and paging stay the server's; the visit
// only lowers what the server answered.

// (created_at, id) order, as the server's watermark compares it.
function newer(reply, mark) {
  const at = Date.parse(reply.created_at);
  const markAt = Date.parse(mark.created_at);
  return at > markAt || (at === markAt && reply.id > mark.id);
}

export function createVisitReplyReads() {
  return { marks: new Map() };
}

// A total is lowered only by marked threads that a list read
// made for this total still shows, still counted unread by the server, with
// a newest reply the visit's mark covers. A thread whose access ended is no
// longer listed and a newer reply is no longer covered, so neither is
// subtracted. The walk reads list pages until it has found every marked
// thread; when it fails or would need more than WALK_PAGES pages, the
// server's own total stands, never a lowered guess.
const WALK_PAGES = 10;
const PAGE = 20;

export function visitReplyThreadsClient(client, reads) {
  if (!client || !reads) return client;
  const covered = (rootId, reply) => {
    const mark = reads.marks.get(rootId);
    return Boolean(mark && reply && typeof reply.created_at === 'string' && !newer(reply, mark));
  };
  const listed = (args) => Promise.resolve(client.rpc('list_my_reply_threads', args));
  const walk = async (first) => {
    const found = new Map();
    let data = first;
    let cursor = null;
    for (let read = 0; read < WALK_PAGES; read += 1) {
      if (!data) {
        const result = await listed({ p_after_at: cursor?.lastActivityAt ?? null, p_after_id: cursor?.rootId ?? null, p_limit: PAGE });
        if (!result || result.error || !Array.isArray(result.data?.items)) return null;
        data = result.data;
      }
      for (const row of data.items) if (row?.rootId && reads.marks.has(row.rootId)) found.set(row.rootId, row);
      if (found.size === reads.marks.size || !data.hasMore) return found;
      cursor = data.nextCursor;
      if (!cursor?.rootId) return null;
      data = null;
    }
    return null;
  };
  const lowered = async (count, first = null) => {
    if (!Number.isSafeInteger(count) || reads.marks.size === 0) return count;
    // An { error } answer ends the walk with the server's total; a thrown
    // read fails this read the way any Threads read failure does.
    const found = await walk(first);
    if (!found) return count;
    const readHere = [...found.values()].filter((row) => row.unreadReplies > 0 && covered(row.rootId, row.newestReply)).length;
    return Math.max(0, count - readHere);
  };
  // Each Threads read is named here, so nothing else reaches the session.
  const read = (request, name, firstPage) => Promise.resolve(request).then(async (result) => {
    if (!result || result.error) return result;
    if (name === 'count') return { ...result, data: await lowered(result.data) };
    if (!Array.isArray(result.data?.items)) return result;
    const items = result.data.items.map((row) => (row?.unreadReplies > 0 && covered(row.rootId, row.newestReply)
      ? { ...row, unreadReplies: 0 } : row));
    const unreadCount = await lowered(result.data.unreadCount, firstPage ? result.data : null);
    return { ...result, data: { ...result.data, items, unreadCount } };
  });
  return {
    rpc(name, args = {}) {
      if (name === 'mark_reply_thread_read') {
        const reply = { created_at: args.p_read_through_at, id: args.p_read_through_id };
        if (typeof args.p_root_id === 'string' && typeof reply.created_at === 'string' && typeof reply.id === 'string'
          && !covered(args.p_root_id, reply)) reads.marks.set(args.p_root_id, reply);
        return Promise.resolve({ data: null, error: null });
      }
      if (name === 'list_my_reply_threads') return read(listed(args), 'list', !args.p_after_id);
      if (name === 'count_my_unread_reply_threads') return read(client.rpc('count_my_unread_reply_threads'), 'count');
      if (name === 'get_my_reply_thread_page') return Promise.resolve(client.rpc('get_my_reply_thread_page', args));
      return Promise.resolve({ data: null, error: { code: '42501', message: 'message unavailable' } });
    },
  };
}
