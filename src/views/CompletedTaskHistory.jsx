import { useEffect, useId, useRef, useState } from "react";
import { loadCompletedTaskPage } from "../lib/completedTaskHistory.js";
import { useGroupTimeZone } from "../lib/groupTimeZones.js";
import { formatZoneInstant } from "../lib/zoneTime.js";
import "./completedTaskHistory.css";

function failureKey(error) {
  if (error?.code === "PGRST301" || error?.code === "PGRST303") return "tasks.historySignIn";
  if (error?.code === "42501") return "tasks.historyNotPermitted";
  return "tasks.historyError";
}

export function CompletedTaskHistory({ client, chapterId, lang, t }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="tasks-history tasks-breakdown">
      <button type="button" className="kan-pill" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {t("tasks.historyTitle")}
      </button>
      <div id={id} hidden={!open}>
        {open && <CompletedTaskPages client={client} chapterId={chapterId} lang={lang} t={t} />}
      </div>
    </div>
  );
}

function CompletedTaskPages({ client, chapterId, lang, t }) {
  const zone = useGroupTimeZone({ chapterId });
  const statusRef = useRef(null);
  const [request, setRequest] = useState({ trail: [null] });
  const [result, setResult] = useState(null);
  const current = result?.request === request && result.client === client ? result : null;

  useEffect(() => {
    const controller = new AbortController();
    loadCompletedTaskPage(client, chapterId, request.trail.at(-1), controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setResult({ request, client, page });
      }, (error) => {
        if (!controller.signal.aborted) setResult({ request, client, error: failureKey(error) });
      });
    return () => controller.abort();
  }, [client, chapterId, request]);

  function go(trail) {
    statusRef.current?.focus();
    setRequest({ trail });
  }
  const { trail } = request;
  const rows = current?.page?.rows ?? [];
  const next = current?.page?.nextCursor;
  return (
    <div className="tasks-history__body">
      <p>{t("tasks.historyHelp")}</p>
      <p ref={statusRef} tabIndex={-1} role="status">
        {current ? t("workspace.pageOrdinal", { page: trail.length }) : t("tasks.historyLoading")}
      </p>
      {current?.error && <p className="tasks-error" role="alert">{t(current.error)}</p>}
      {current?.page && rows.length === 0 && <p>{t(trail.length === 1 ? "tasks.historyEmpty" : "tasks.historyEnd")}</p>}
      {rows.length > 0 && (
        <ul>
          {rows.map((row) => (
            <li key={row.id}>
              <a href={`/m/tasks?task=${encodeURIComponent(row.id)}`}>{row.title}</a>
              <time dateTime={row.done_at}>{formatZoneInstant(row.done_at, lang, zone)}</time>
            </li>
          ))}
        </ul>
      )}
      {current && (trail.length > 1 || next || current.error) && (
        <div className="tasks-history__pager">
          {trail.length > 1 && <button type="button" className="kan-pill" onClick={() => go(trail.slice(0, -1))}>{t("workspace.previous")}</button>}
          {current.error && <button type="button" className="kan-pill" onClick={() => go(trail)}>{t("tasks.historyRetry")}</button>}
          {next && <button type="button" className="kan-pill" onClick={() => go([...trail, next])}>{t("workspace.next")}</button>}
        </div>
      )}
    </div>
  );
}
