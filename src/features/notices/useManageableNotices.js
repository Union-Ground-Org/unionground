import { useCallback, useEffect, useState } from "react";

// The desk lists every notice the Steward can read; only some may they
// archive. The server's own list of manageable notices, newest first like the
// desk's, says which, so Archive never stands beside a notice it would refuse.
const MAX_PAGES = 10;

async function manageableIds(listMine, oldest) {
  const ids = new Set();
  let before = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { notices, hasMore } = await listMine(before, false);
    for (const notice of notices) ids.add(notice.id);
    const last = notices.at(-1);
    if (!hasMore || !last || Date.parse(last.publishedAt) < oldest) break;
    before = last;
  }
  return ids;
}

/**
 * @param {((before: any, archived: boolean) => Promise<{ notices: any[], hasMore: boolean }>) | undefined} listMine
 *   absent where the desk has no such read (the fixture demo): every row counts as manageable.
 * @param {Array<{ id: string, publishedAt: string }>} rows the notices on screen
 */
export function useManageableNotices(listMine, rows) {
  const [answer, setAnswer] = useState({ ids: null, failed: false });
  const [attempt, setAttempt] = useState(0);
  const shown = rows.map((row) => row.id).join(" ");
  const oldest = rows.reduce((least, row) => Math.min(least, Date.parse(row.publishedAt) || 0), Infinity);
  useEffect(() => {
    if (!listMine || !shown) return undefined;
    let live = true;
    manageableIds(listMine, oldest).then(
      (ids) => { if (live) setAnswer({ ids, failed: false }); },
      () => { if (live) setAnswer({ ids: null, failed: true }); },
    );
    return () => { live = false; };
  }, [listMine, shown, oldest, attempt]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { has: (id) => !listMine || Boolean(answer.ids?.has(id)), failed: Boolean(listMine) && answer.failed, retry };
}
