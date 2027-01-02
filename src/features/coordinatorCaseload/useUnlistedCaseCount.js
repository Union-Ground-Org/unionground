import { useEffect, useLayoutEffect, useRef, useState } from "react";

// How many open cases the desk counts that its list does not hold, or 0 when
// that is not certain. Counts and rows come from two reads, so a difference
// alone proves nothing: a case closed between them would look the same.
// `byStep` is get_coordinator_kpis' own complete tally (the escalation funnel
// shows it). A step with more rows than its count, or the reader's own case
// (listed for them, not always counted), leaves the number open: 0.
export function unlistedCaseCount(byStep, cases, readerId) {
  if (!Array.isArray(byStep) || !Array.isArray(cases) || !readerId) return 0;
  if (cases.some((item) => item.subjectUserId === readerId)) return 0;
  const open = new Map();
  for (const { step, count } of byStep) {
    if (!Number.isSafeInteger(count) || count < 0) return 0;
    open.set(step ?? "", (open.get(step ?? "") ?? 0) + count);
  }
  for (const item of cases) {
    const left = (open.get(item.step ?? "") ?? 0) - 1;
    if (left < 0) return 0;
    open.set(item.step ?? "", left);
  }
  return [...open.values()].reduce((sum, count) => sum + count, 0);
}

const listKey = (cases) => JSON.stringify(cases.map((item) => [item.id, item.step ?? ""]).sort());

// The list, the count, and the list again. Only when both lists are whole and
// the same as the one on the screen is the count between them a count of what
// the person is looking at.
export async function readUnlistedCaseCount(api, readerId, shown) {
  const before = await api.loadCaseload();
  const { kpis } = await api.loadKpis();
  const after = await api.loadCaseload();
  if (before.capped || after.capped || [before.cases, after.cases].some((cases) => listKey(cases) !== listKey(shown))) return 0;
  return unlistedCaseCount(kpis?.byStep, shown, readerId);
}

// The desk asks again only when what it already holds does not add up, so a
// desk whose count and list agree reads nothing more. The answer belongs to the
// list and count it was asked about, by what they say: the same list drawn
// again needs no second look, any change to either starts afresh.
export function useUnlistedCaseCount({ api, kpis, cases, readerId, scope, complete }) {
  const [answer, setAnswer] = useState(null);
  const suspected = Boolean(complete && api?.loadCaseload && api?.loadKpis && unlistedCaseCount(kpis?.byStep, cases, readerId));
  const asked = suspected ? JSON.stringify([scope, listKey(cases), kpis.byStep]) : null;
  const shown = useRef(cases);
  useLayoutEffect(() => { shown.current = cases; });
  useEffect(() => {
    if (!asked) return undefined;
    let live = true;
    readUnlistedCaseCount(api, readerId, shown.current).then(
      (count) => { if (live) setAnswer({ asked, count }); },
      () => {}, // swallow-ok: a failed check proves nothing, so the desk says nothing.
    );
    return () => { live = false; };
  }, [api, asked, readerId]);
  return asked && answer?.asked === asked ? answer.count : 0;
}
