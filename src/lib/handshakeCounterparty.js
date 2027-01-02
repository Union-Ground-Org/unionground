// The other side of an agreement, as the chapter reading it sees it: the
// partner for the chapter that asked, and the chapter that asked for the one
// that received it (which otherwise reads its own name as its partner).
export function handshakeCounterparty(handshake, chapterId) {
  if (!handshake) return null;
  const partner = Array.isArray(handshake.union_orgs) ? handshake.union_orgs[0] : handshake.union_orgs;
  const requester = handshake.requesting_chapter?.name;
  const receiver = handshake.receiving_chapter?.name || partner?.name;
  if (!handshake.receiving_chapter_id || handshake.chapter_id === chapterId) {
    return receiver || handshake.title;
  }
  if (handshake.receiving_chapter_id === chapterId) return requester || handshake.title;
  return handshake.title || [requester, receiver].filter(Boolean).join(" · ");
}
