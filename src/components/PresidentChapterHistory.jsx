import { useEffect, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { formatCalendarDay } from "../lib/i18n/zonedDates.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { isOfflineError, isRequestTimeoutError } from "../lib/outbox.js";
import { Button } from "./Button.jsx";
import { WorkspaceStatusState } from "./WorkspaceStatusState.jsx";
import "./presidentChapterHistory.css";

const categories = {
  milestone: ["vp.historyMilestone", "vp.historyMilestoneNote"],
  leadership_term: ["vp.historyLeadership", "vp.historyLeadershipNote"],
  contract: ["vp.historyContract", "vp.historyContractNote"],
  decision: ["vp.historyDecision", "vp.historyDecisionNote"],
};
const pageSize = 6;

export function PresidentChapterHistory({ client, member, transition, onRetryChapter }) {
  const { t } = useLang();
  const { id, organizationId, chapterId } = member;
  if (!client?.rpc) return <WorkspaceStatusState headingLevel={2} title={t("vp.history")}
    body={t("vp.historyDemo")} links={[{ label: t("vp.title"), path: "/m/vp" }]} />;
  if (transition || !organizationId || !chapterId) {
    const switching = transition && transition !== "error";
    return <section className="plane-card xus-card">
      <p role={switching ? "status" : "alert"}>{t(switching ? "vp.handshakeDocumentsSwitching" : "vp.historyAccess")}</p>
      {!switching && onRetryChapter && <Button onClick={onRetryChapter}>{t("app.tryAgain")}</Button>}
    </section>;
  }
  return <HistoryPage key={JSON.stringify([id, organizationId, chapterId])}
    client={client} organizationId={organizationId} chapterId={chapterId} />;
}

function HistoryPage({ client, organizationId, chapterId }) {
  const { t, lang } = useLang();
  const [request, setRequest] = useState({ kind: "milestone", offset: 0 });
  const [result, setResult] = useState(null);
  const { kind, offset } = request;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      const { data, error } = await client.rpc("list_vp_chapter_history", {
        p_expected_organization: organizationId, p_expected_chapter: chapterId, p_kind: kind, p_offset: offset,
      }).abortSignal(signal);
      if (error) throw error;
      if (!Array.isArray(data) || data.some(row => !row?.id || typeof row.title !== "string")) throw new Error("Invalid history page");
      return data;
    }
    withLoadDeadline(read()).then(rows => {
      if (!signal.aborted) setResult({ request, client, rows });
    }, error => {
      if (signal.aborted) return;
      controller.abort();
      const message = error?.code === "42501" ? "vp.historyAccess"
        : !isRequestTimeoutError(error) && isOfflineError(error) ? "vp.historyOffline" : "vp.historyError";
      setResult({ request, client, message });
    });
    return () => controller.abort();
  }, [client, chapterId, organizationId, request, kind, offset]);

  const current = result?.request === request && result.client === client ? result : null;
  const rows = current?.rows;
  return <section className="plane-card xus-card role-section-target vp-history" id="vp-history" tabIndex="-1" aria-label={t("vp.history")}>
    <div className="xus-btnrow" role="group" aria-label={t("vp.history")}>
      {Object.entries(categories).map(([key, [label]]) => <Button key={key} aria-pressed={kind === key}
        variant={kind === key ? "primary" : "secondary"} onClick={() => setRequest({ kind: key, offset: 0 })}>{t(label)}</Button>)}
    </div>
    <p className="xus-note">{t(categories[kind][1])}</p>
    <div aria-live="polite">
      {!current ? <p role="status">{t("vp.historyLoading")}</p>
        : !rows?.length ? <p role={current.message ? "alert" : undefined}>{t(current.message || "vp.historyEmpty")}</p>
        : rows.slice(0, pageSize).map(row => <article key={row.id}>
          <strong>{formatCalendarDay(row.effective_on, lang) || t("vp.historyDate")}
            {row.ended_on && <> – {formatCalendarDay(row.ended_on, lang)}</>}</strong>
          <h2 className="xus-cardttl">{row.title}</h2>
          {row.detail && <p>{row.detail}</p>}
          {row.source_label && <p className="xus-note">{t("vp.historySource", { source: row.source_label })}</p>}
        </article>)}
    </div>
    <div className="xus-btnrow">
      {offset > 0 && <Button variant="secondary" onClick={() => setRequest({ kind, offset: offset - pageSize })}>{t("vp.historyNewer")}</Button>}
      {current && !rows?.length && <Button onClick={() => setRequest({ ...request })}>{t("app.tryAgain")}</Button>}
      {rows?.length > pageSize && <Button variant="secondary" onClick={() => setRequest({ kind, offset: offset + pageSize })}>{t("vp.historyOlder")}</Button>}
    </div>
  </section>;
}
