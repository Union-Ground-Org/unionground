import { useEffect, useState } from "react";

const NO_FLAGS = new Map();

// The escalation flags of the cases on screen, in one read: Map(deadlineId,
// flag). `source` is the list's own read, so a refresh asks again. The list is
// complete without them: until they answer, and when they cannot, there are none.
export function useEscalationFlags(read, caseIds, source) {
  const key = read ? [...new Set(caseIds)].sort().join(",") : "";
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    Promise.resolve().then(() => read(key.split(","))).then(
      (flags) => { if (live) setAnswer({ read, key, flags }); },
      () => { if (live) setAnswer(null); },
    );
    return () => { live = false; };
  }, [read, key, source]);
  return answer && answer.read === read && answer.key === key && answer.flags instanceof Map ? answer.flags : NO_FLAGS;
}
