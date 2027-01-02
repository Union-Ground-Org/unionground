import { useEffect, useState } from "react";

/** The chapters whose setup leaves nobody who can open a member's case. Read
 * apart from the desk, after it: in a union with a coordinator for every unit
 * the answer takes seconds, and the Admin's Home never waits for it. Read again
 * with the desk. `gaps` is null when it could not be read and undefined until
 * the first answer; `checking` is true until then, and never in the sample,
 * where nothing is asked. */
export function useCaseReaderGaps(load, desk) {
  const [gaps, setGaps] = useState(undefined);
  useEffect(() => {
    if (!load || !desk) return undefined;
    let live = true;
    Promise.resolve().then(load).then((value) => { if (live) setGaps(value ?? null); }, () => { if (live) setGaps(null); });
    return () => { live = false; };
  }, [load, desk]);
  return { gaps, checking: Boolean(load) && gaps === undefined };
}
