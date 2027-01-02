import { useCallback, useEffect, useState } from "react";

// Whether this person may open the chapter's workplace issues,
// and how many are open, read once per person and chapter while a Steward hat
// is worn. The tracker sits behind features.steward.workplace_issues, a switch
// members cannot read, so the list read itself answers: a page means the rail
// row, the Your open work row and the open count show; a refusal or a failed
// read keeps them hidden (organizationWorkspaceAccess.js). The page reports
// its own fresher counts back through `report`, so the pill follows the list.
export function useWorkplaceIssuesAvailability(api, enabled, scopeKey, chapterId) {
  const key = enabled && api?.list && scopeKey && chapterId ? `${scopeKey}:${chapterId}` : "";
  const [answer, setAnswer] = useState({ key: "", available: false, open: null });
  const asked = answer.key === key;
  useEffect(() => {
    if (!key || asked) return undefined;
    let live = true;
    Promise.resolve().then(() => api.list({ chapterId, limit: 1 })).then(
      (page) => { if (live) setAnswer({ key, available: true, open: page.counts.open }); },
      () => { if (live) setAnswer({ key, available: false, open: null }); },
    );
    return () => { live = false; };
  }, [api, asked, chapterId, key]);
  const report = useCallback((counts) => {
    if (!key || !Number.isInteger(counts?.open)) return;
    setAnswer({ key, available: true, open: counts.open });
  }, [key]);
  const available = Boolean(key) && asked && answer.available;
  return { available, open: available ? answer.open : null, report };
}
