import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { BusyButton } from "../components/BusyControls.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { rpcRefusalKey } from "../lib/rpcErrorText.js";

export function TaskArchivePanel({ t, onLoad, onRestore, onClose, parts = false }) {
  const titleId = useId();
  const [rows, setRows] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [readRequest, setReadRequest] = useState({ cursor: null });
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [restoring, setRestoring] = useState(null);
  const writeLock = useRef(new Set());
  const load = useEffectEvent(onLoad);

  useEffect(() => {
    if (!readRequest) return;
    let current = true;
    async function read() {
      try {
        const page = await load(readRequest.cursor);
        if (!current) return;
        setRows((previous) => {
          if (!readRequest.cursor) return page.tasks;
          const seen = new Set(previous.map((task) => task.id));
          return [...previous, ...page.tasks.filter((task) => !seen.has(task.id))];
        });
        setNextCursor(page.nextCursor);
      } catch (cause) {
        if (current) setReadError(rpcRefusalKey(cause, parts ? "tasks.partArchiveLoadError" : "tasks.archiveLoadError"));
      } finally {
        if (current) setReadRequest(null);
      }
    }
    void read();
    return () => { current = false; };
  }, [parts, readRequest]);

  function requestPage(cursor) {
    setReadError("");
    setReadRequest({ cursor });
  }

  function restore(task) {
    return runBusyWrite(writeLock, "restore", async () => {
      setRestoring(task.id);
      setWriteError("");
      try {
        const result = await (parts ? onRestore(task.id, task) : onRestore(task.id));
        if (!result?.restored) throw new Error("Task restoration was not confirmed");
        setRows((previous) => previous.filter((entry) => entry.id !== task.id));
      } catch (cause) {
        setWriteError(parts && task.kind === "dependency" && cause?.code === "22023"
          ? "tasks.partDependencyRestoreError"
          : parts && cause?.code === "23505"
            ? "tasks.partDuplicateRestoreError"
            : rpcRefusalKey(cause, parts ? "tasks.partArchiveRestoreError" : "tasks.archiveRestoreError"));
      } finally {
        setRestoring(null);
      }
    });
  }

  return (
    <section aria-labelledby={titleId}>
      {onClose && <button className="kan-pill" type="button" onClick={onClose}>{t("tasks.backToActive")}</button>}
      {parts ? <h4 id={titleId}>{t("tasks.archivedParts")}</h4> : <h2 id={titleId}>{t("tasks.archived")}</h2>}
      {readError && <p role="alert">{t(readError)}</p>}
      {writeError && <p role="alert">{t(writeError)}</p>}
      {readRequest && <p role="status">{t(parts ? "tasks.partArchiveLoading" : "tasks.archiveLoading")}</p>}
      {rows?.length > 0 && <ul>{rows.map((task) => (
        <li key={task.id}>
          <span>{parts ? `${t(`tasks.partKind.${task.kind}`)} · ${task.title}` : task.title}</span>{" "}
          <BusyButton className="kan-pill" type="button" pending={restoring === task.id}
            disabled={Boolean(readRequest || (restoring && restoring !== task.id))}
            disabledReason={t(readRequest ? (parts ? "tasks.partArchiveLoading" : "tasks.archiveLoading") : "tasks.archiveRestorePending")}
            aria-label={t("tasks.restoreNamed", { title: task.title })}
            onClick={() => { void restore(task); }}
          >{t("tasks.restore")}</BusyButton>
        </li>
      ))}</ul>}
      {rows?.length === 0 && !nextCursor && !readRequest && !readError && <p>{t(parts ? "tasks.partArchiveEmpty" : "tasks.archiveEmpty")}</p>}
      {!readRequest && (readError || nextCursor) && (
        <BusyButton className="kan-pill" type="button" disabled={Boolean(restoring)}
          disabledReason={t("tasks.archiveRestorePending")} onClick={() => requestPage(nextCursor)}>
          {t(readError ? "tasks.archiveRetry" : parts ? "tasks.partArchiveMore" : "tasks.archiveMore")}
        </BusyButton>
      )}
    </section>
  );
}
