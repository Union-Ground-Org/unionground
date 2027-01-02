// The database puts these words in place of the name a year after an invitation
// nobody accepted has ended.
const NAME_REMOVED = "Name removed";

/**
 * The name a list shows for an invitation. An invitation whose person deleted
 * their account comes back with an empty address: it reads as a
 * deleted account in the reader's language, and no address is drawn. One nobody
 * accepted reads Name removed once its year is over.
 */
export function invitationName(invitation, t) {
  if (invitation.normalizedEmail !== "") return invitation.fullName;
  return t(invitation.fullName === NAME_REMOVED ? "app.nameRemoved" : "app.deletedAccount");
}

/** Without an address there is nothing to send again or withdraw. */
export function invitationHasAddress(invitation) {
  return invitation.normalizedEmail !== "";
}

// Page 10 item 2A. Group only already-readable
// rows within their chapter; names never establish identity. Missing links in
// older snapshots fall back to the normalized address.
export function invitationPersonRows(items = []) {
  const timestamp = (item) => {
    const value = Date.parse(item.createdAt ?? "");
    return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
  };
  const ordered = items.map((item, index) => ({ item, index }))
    .sort((a, b) => timestamp(b.item) - timestamp(a.item) || a.index - b.index);
  const parents = ordered.map((_, index) => index);
  const root = (index) => {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  };
  const anchors = new Map();
  const connect = (key, index) => {
    if (anchors.has(key)) parents[root(index)] = root(anchors.get(key));
    else anchors.set(key, index);
  };
  ordered.forEach(({ item }, index) => {
    const chapter = String(item.chapterId ?? "");
    for (const id of [item.id, item.replacesId]) {
      if (typeof id === "string" && id) connect(JSON.stringify([chapter, "id", id]), index);
    }
    const email = String(item.normalizedEmail ?? "").trim().toLowerCase();
    if (email) connect(JSON.stringify([chapter, "email", email]), index);
  });
  const groups = new Map();
  ordered.forEach(({ item }, index) => {
    const key = root(index);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  return [...groups.values()].map(group => {
    const [newest, ...earlierInvitations] = orderReplacements(group, timestamp);
    return { ...newest, earlierInvitations };
  });
}

// The reader breaks timestamp ties by id, which can put a replaced link
// first. Within one person and one known instant, a replacement leads its
// predecessor. Keep the reader's order for ties without that evidence.
function orderReplacements(group, timestamp) {
  for (let start = 0; start < group.length;) {
    const time = timestamp(group[start]);
    let end = start + 1;
    while (end < group.length && timestamp(group[end]) === time) end += 1;
    if (end - start > 1 && Number.isFinite(time)) {
      let tied = group.slice(start, end);
      const ordered = [];
      while (tied.length) {
        const replaced = new Set(tied.map(row => row.replacesId).filter(Boolean));
        if (!replaced.size) break;
        const next = tied.findIndex(row => !replaced.has(row.id));
        if (next === -1) break; // A cycle cannot establish a newer row.
        ordered.push(...tied.splice(next, 1));
      }
      group.splice(start, end - start, ...ordered, ...tied);
    }
    start = end;
  }
  return group;
}
