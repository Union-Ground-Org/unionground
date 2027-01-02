export const INVITATION_HISTORY_FIRST = 50;
export const INVITATION_HISTORY_MAX = 100;

// The invitation read (get_member_invitations) lists every chapter the caller
// may invite into under any of their roles: administered, advised (Advisor
// reach, 20261218279000) and presided. The President desk keeps to the
// President's own reach: the chapters the caller presides over, and in them
// only plain-member invitations (a President invites plain members only).
// Admin or Advisor rights alone never put a chapter on this desk; those
// chapters stay on the Admin and Advisor desks.
//
// Each chapter says whether the caller presides over it ('presides',
// 20261220216000), whatever heading the read files it under. A read without
// that flag (before the migration is applied) fails closed: only a chapter the
// read lists with no starting roles at all, which the read gives only to a
// chapter the caller presides over and neither administers nor advises.
// A plain module, so the app shell can use it without loading the desk.
export function presidentInvitationsScope(read) {
  if (!read || typeof read !== "object") return read;
  const chapters = Array.isArray(read.chapters) ? read.chapters : [];
  const flagged = chapters.some((chapter) => typeof chapter?.presides === "boolean");
  const presides = (chapter) => (flagged
    ? chapter?.presides === true
    : chapter?.grantsAccess !== true && Array.isArray(chapter?.grantableRoles) && chapter.grantableRoles.length === 0);
  const kept = chapters.filter(presides);
  // History is capped per chapter before the President's role filter. Keep
  // only the page signals, never the filtered-out rows or their counts.
  const counts = new Map(kept.map((chapter) => [chapter.id, 0]));
  const items = (Array.isArray(read.items) ? read.items : []).filter((item) => {
    const count = counts.get(item?.chapterId);
    if (count === undefined) return false;
    counts.set(item.chapterId, count + 1);
    return item.kind === "provision" && !item.initialRole;
  });
  const scopedChapters = kept.map((chapter) => ({
    ...chapter,
    firstPageFull: counts.get(chapter.id) >= INVITATION_HISTORY_FIRST,
    historyAtLimit: counts.get(chapter.id) >= INVITATION_HISTORY_MAX,
  }));
  // read.chapter stays: the card uses it only as the default pick when it is
  // listed (presidentInvitationChapterId) and for its time zone.
  return { ...read, chapters: scopedChapters, items };
}
