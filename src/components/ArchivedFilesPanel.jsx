import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { BusyButton } from "./BusyControls.jsx";
import { ConfirmActionDialog } from "./ConfirmActionDialog.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { rpcRefusalKey } from "../lib/rpcErrorText.js";
import { useLang } from "../lib/LanguageContext.jsx";

// The archived files of one case or one form, for the person who may
// restore them. Closed until asked for, so opening a case or form reads
// nothing extra. A list that could not be read says so with a retry and is
// never shown as empty; a refused or failed restore says why and keeps the
// list. A restored file leaves this list and goes back to the files above
// through onRestored. A removal above changes refreshKey, and an
// open list reads its first page again so the newly archived file shows.
// When the host passes onDelete (a form's filer), each file also
// offers Delete for good, behind a confirmation that says it cannot be
// restored. A deleted file leaves the list at once; a refused or failed
// deletion keeps the file listed, says it is still archived, and can be
// tried again. A deletion that was recorded but did not finish
// (code deletion-pending) says it started, and that file's Restore is held
// with its reason, since the server can no longer restore it; Delete for
// good finishes it. The server's deletionRequestedAt keeps
// that hold and retry available after the list is reloaded.
export function ArchivedFilesPanel({ onLoad, onRestore, onRestored = () => {}, onDelete = null, onDeleted = () => {}, help = "archivedFiles.help", disabled = false, refreshKey = 0 }) {
  const { t } = useLang();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [readRequest, setReadRequest] = useState(null);
  const [readError, setReadError] = useState("");
  const [message, setMessage] = useState(null);
  const [restoring, setRestoring] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [deletionStarted, setDeletionStarted] = useState(() => new Set());
  const writeLock = useRef(new Set());
  const load = useEffectEvent(onLoad);
  const shownRefresh = useRef(refreshKey);

  useEffect(() => {
    if (shownRefresh.current === refreshKey) return;
    shownRefresh.current = refreshKey;
    if (!open) return;
    setRows(null);
    setNextCursor(null);
    setReadError("");
    setReadRequest({ cursor: null });
  }, [refreshKey, open]);

  useEffect(() => {
    if (!readRequest) return undefined;
    let current = true;
    async function read() {
      try {
        const page = await load(readRequest.cursor);
        if (!current) return;
        setRows((previous) => {
          if (!readRequest.cursor || !previous) return page.files;
          const seen = new Set(previous.map((file) => file.id));
          return [...previous, ...page.files.filter((file) => !seen.has(file.id))];
        });
        setNextCursor(page.nextCursor);
      } catch (cause) {
        if (current) setReadError(rpcRefusalKey(cause, "archivedFiles.loadError"));
      } finally {
        if (current) setReadRequest(null);
      }
    }
    void read();
    return () => { current = false; };
  }, [readRequest]);

  function requestPage(cursor) {
    setReadError("");
    setReadRequest({ cursor });
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    setMessage(null);
    if (next) {
      setRows(null);
      setNextCursor(null);
      requestPage(null);
    }
  }

  function restore(file) {
    return runBusyWrite(writeLock, "restore", async () => {
      setRestoring(file.id);
      setMessage(null);
      try {
        const restored = await onRestore(file);
        if (restored?.id !== file.id) throw new Error("File restoration was not confirmed");
        setRows((previous) => (previous || []).filter((entry) => entry.id !== file.id));
        setMessage({ tone: "status", key: "archivedFiles.restored", name: file.filename });
        onRestored(restored);
      } catch (cause) {
        setMessage({ tone: "alert", key: rpcRefusalKey(cause, "archivedFiles.restoreError"), name: file.filename });
      } finally {
        setRestoring(null);
      }
    });
  }

  function deleteForGood(file) {
    return runBusyWrite(writeLock, "delete", async () => {
      setDeleting(file.id);
      setMessage(null);
      try {
        const receipt = await onDelete(file);
        if (receipt?.id !== file.id || receipt?.deleted !== true) throw new Error("File deletion was not confirmed");
        setRows((previous) => (previous || []).filter((entry) => entry.id !== file.id));
        setMessage({ tone: "status", key: "archivedFiles.deleted", name: file.filename });
        setConfirming(null);
        onDeleted(file);
      } catch (cause) {
        setConfirming(null);
        if (cause?.code === "deletion-pending") {
          setDeletionStarted((previous) => new Set(previous).add(file.id));
          setMessage({ tone: "alert", key: "archivedFiles.deleteStarted", name: file.filename });
        } else {
          setMessage({ tone: "alert", key: "archivedFiles.deleteError", name: file.filename });
        }
      } finally {
        setDeleting(null);
      }
    });
  }

  const working = restoring || deleting;
  const waitReason = t(disabled ? "archivedFiles.busy" : readRequest ? "archivedFiles.loadPending" : deleting ? "archivedFiles.deletePending" : "archivedFiles.restorePending");
  return (
    <div className="archived-files">
      <button type="button" className="dialog-secondary archived-files__toggle" aria-expanded={open} onClick={toggle}>
        {t(open ? "archivedFiles.hide" : "archivedFiles.show")}
      </button>
      {open && (
        <section className="archived-files__panel" aria-labelledby={titleId}>
          <h4 id={titleId}>{t("archivedFiles.title")}</h4>
          <p className="archived-files__help">{t(help)}</p>
          {readError && <p className="case-files__error" role="alert">{t(readError)}</p>}
          {message && <p className={message.tone === "alert" ? "case-files__error" : "archived-files__status"} role={message.tone}>
            {t(message.key, { name: message.name })}
          </p>}
          {readRequest && <p role="status">{t("archivedFiles.loading")}</p>}
          {rows?.length > 0 && (
            <ul className="case-files__list">
              {rows.map((file) => (
                <li key={file.id}>
                  <span><b>{file.filename}</b><small>{t("archivedFiles.size", { size: Math.max(1, Math.ceil((file.sizeBytes || 0) / 1024)) })}</small></span>
                  <span className="case-files__actions">
                    <BusyButton type="button" pending={restoring === file.id}
                      disabled={Boolean(disabled || readRequest || deleting || (restoring && restoring !== file.id) || file.deletionRequestedAt || deletionStarted.has(file.id))}
                      disabledReason={(file.deletionRequestedAt || deletionStarted.has(file.id)) && !(disabled || readRequest || deleting || restoring) ? t("archivedFiles.restoreAfterDeleteStarted") : waitReason}
                      aria-label={t("archivedFiles.restoreNamed", { name: file.filename })}
                      onClick={() => { void restore(file); }}>
                      {restoring === file.id ? t("archivedFiles.restoring") : t("archivedFiles.restore")}
                    </BusyButton>
                    {onDelete && (
                      <BusyButton type="button" className="archived-files__delete" pending={deleting === file.id}
                        disabled={Boolean(disabled || readRequest || restoring || (deleting && deleting !== file.id))}
                        disabledReason={waitReason}
                        aria-label={t("archivedFiles.deleteNamed", { name: file.filename })}
                        onClick={() => { setMessage(null); setConfirming(file); }}>
                        {deleting === file.id ? t("archivedFiles.deleting") : t("archivedFiles.delete")}
                      </BusyButton>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {rows?.length === 0 && !nextCursor && !readRequest && !readError && <p className="case-files__empty">{t("archivedFiles.empty")}</p>}
          {!readRequest && (readError || nextCursor) && (
            <BusyButton type="button" className="dialog-secondary" pending={false} disabled={Boolean(working)}
              disabledReason={waitReason}
              onClick={() => requestPage(readError ? (rows?.length ? nextCursor : null) : nextCursor)}>
              {t(readError ? "archivedFiles.retry" : "archivedFiles.more")}
            </BusyButton>
          )}
        </section>
      )}
      {confirming && (
        <ConfirmActionDialog
          title={t("archivedFiles.deleteConfirmTitle", { name: confirming.filename })}
          effects={[t("archivedFiles.deleteEffectBytes"), t("archivedFiles.deleteEffectRoom")]}
          undo={t("archivedFiles.deleteUndo")}
          confirmLabel={t("archivedFiles.deleteConfirm")}
          busy={deleting === confirming.id}
          busyLabel={t("archivedFiles.deleting")}
          onConfirm={() => { void deleteForGood(confirming); }}
          onClose={() => { if (!deleting) setConfirming(null); }}
        />
      )}
    </div>
  );
}
