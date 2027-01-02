import { useEffect, useState } from "react";
import { useOrganizationTranslator } from "../../lib/LanguageContext.jsx";

/**
 * In the Deadline center of an open case without a running date: whether
 * somebody said that no deadline applies, with the way to say it or to
 * take it back. Shows nothing on a database that cannot answer, and no guess when the
 * answer cannot be read. `run(work)` is the case tools' own save, which then reads the
 * case again.
 */
export function CaseNoDeadline({ caseId, revision, api, pending, run }) {
  const tr = useOrganizationTranslator();
  const [none, setNone] = useState(null);
  useEffect(() => {
    let live = true;
    api.getNoDeadline(caseId).then((answer) => { if (live) setNone(answer); }, () => { if (live) setNone(null); });
    return () => { live = false; };
  }, [api, caseId, revision]);
  if (none === null) return null;
  return <div className="cwk-disclosure">
    <p>{tr(none ? "caseSignals.noDeadline.stands" : "caseSignals.reason.no_deadline")}</p>
    <button type="button" className="cwk-btn cwk-btn--soft" aria-disabled={pending || undefined}
      onClick={() => { if (!pending) void run(async () => { await api.setNoDeadline(caseId, !none); setNone(!none); }); }}>
      {tr(none ? "caseSignals.noDeadline.takeBack" : "caseSignals.noDeadline.say")}
    </button>
  </div>;
}
