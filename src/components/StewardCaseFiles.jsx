import { useEffect, useMemo, useRef, useState } from "react";
import { ArchivedFilesPanel } from "./ArchivedFilesPanel.jsx";
import { BusyButton } from "./BusyControls.jsx";
import { EvidenceUpload } from "./EvidenceUpload.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { withObjectUrl } from "../lib/privateFileAccess.js";
import { rpcErrorKeyStrict, rpcErrorTextAtRender } from "../lib/rpcErrorText.js";
import { isStepUpRequired } from "../lib/sessionRestriction.js";
import { useDesk } from "../lib/useDesk.js";
import "../lib/i18n/features/caseNotesStrings.js";

// `onFiles` hears what this panel shows: null while it reads, "failed", or the documents.
export function StewardCaseFiles({ caseId, ownerId = null, actorId, api, onChanged, onFiles = null }) {
  const { t } = useLang();
  const filesReader = useMemo(() => ({ loadDesk: () => api.loadCaseFiles(caseId) }), [api, caseId]);
  const permissionReader = useMemo(() => ({
    loadDesk: async () => Boolean(actorId && await api.canWriteCaseFiles(caseId)),
  }), [actorId, api, caseId]);
  const files = useDesk(filesReader, "caseNotes.documentsLoadFailed");
  const permission = useDesk(permissionReader, "caseNotes.documentsPermissionFailed");
  useEffect(() => {
    onFiles?.(files.error ? "failed" : files.desk ?? (files.pending ? null : []));
  }, [files.desk, files.error, files.pending, onFiles]);
  // The desk reads again in the background. The last answer stands
  // until a new one arrives, so a chosen file and what its upload said stay on
  // screen; a new "no" takes the form away, and the server decides every write.
  const canWrite = permission.desk === true;
  const canArchive = canWrite && Boolean(api.removeCaseFile);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [checking, setChecking] = useState(false);
  const [staleFileId, setStaleFileId] = useState("");
  // The file whose opening could not be recorded: the message offers it again.
  const [unrecordedFile, setUnrecordedFile] = useState(null);
  const [archiveRefresh, setArchiveRefresh] = useState(0);
  const writeLock = useRef(new Set());
  const title = t("cases.documents");

  const afterWrite = async () => {
    // A refresh failure after an accepted write must not invite a duplicate.
    const refresh = files.load();
    try { await onChanged?.(); }
    catch { setFailure("app.loadFailed"); }
    await refresh;
  };
  const addFile = async (file, options) => {
    setFailure(""); setUnrecordedFile(null);
    const result = await api.addCaseFile(caseId, file, options);
    await afterWrite();
    return result;
  };
  const run = (operation) => runBusyWrite(writeLock, "case-files", async () => {
    if (busy) return;
    setBusy(true);
    setFailure("");
    setUnrecordedFile(null);
    try { await operation(); }
    catch (cause) {
      setFailure(isStepUpRequired(cause) ? "stepUp.notice"
        : ({
          "popup-blocked": "uploads.popupBlocked",
          "stale": "uploads.stale",
          "rejected": "uploads.rejected",
          "rate-limited": "uploads.rateLimited",
          "pending-check": "uploads.pendingCheck",
          "unsupported-format": "uploads.unsupportedFormat",
          "recheck-failed": "uploads.recheckFailed",
        })[cause?.privateFileCode] ?? rpcErrorKeyStrict(cause, "cases.fileFailed"));
    } finally { setBusy(false); }
  });
  const openFile = (file) => run(async () => {
    // Open in the tap's activation window; await only the authorized bytes.
    const popup = window.open("", "_blank");
    if (!popup) throw Object.assign(new Error("popup-blocked"), { privateFileCode: "popup-blocked" });
    popup.opener = null;
    try {
      const blob = await api.openCaseFile(file, ownerId);
      withObjectUrl(blob, (url) => { popup.location = url; });
      setStaleFileId("");
    } catch (cause) {
      popup.close();
      if (cause?.privateFileCode === "stale") setStaleFileId(file.id);
      if (cause?.privateFileCode === "opening-unrecorded") setUnrecordedFile(file);
      throw cause;
    }
  });
  const recheckFile = (file) => run(async () => {
    setChecking(true);
    try {
      await api.recheckCaseFile(file);
      setStaleFileId("");
    } catch (cause) {
      if (cause?.privateFileCode === "rejected") {
        setStaleFileId("");
        throw cause;
      }
      // The hourly limit is said as it is: "in a moment" would be refused again.
      if (cause?.privateFileCode === "rate-limited") throw cause;
      throw Object.assign(new Error("recheck-failed", { cause }), { privateFileCode: "recheck-failed" });
    } finally { setChecking(false); }
  });
  const archiveFile = (file) => run(async () => {
    if (!canArchive || file.uploadedBy !== actorId) return;
    await api.removeCaseFile(file);
    setArchiveRefresh((turn) => turn + 1);
    await afterWrite();
  });

  return <div className="gq-panel case-files" role="region" aria-label={title}>
    <strong className="gq-panel__title">{title}</strong>
    <p className="gq-empty-note">{t("caseNotes.staffDocumentsHelp")}</p>
    {permission.pending && permission.desk === null && <p role="status">{t("caseNotes.documentsPermissionLoading")}</p>}
    {permission.error && <p role="alert">{permission.error} <button className="outline-pill" type="button" onClick={permission.load}>{t("app.tryAgain")}</button></p>}
    {permission.desk === false && !permission.error && <p>{t("caseNotes.stewardDocumentsReadOnly")}</p>}
    {canWrite && <EvidenceUpload scopeKey={caseId} label={t("cases.addDocument")} disabled={busy} onBusyChange={setBusy} onUpload={addFile} showUnconfirmedWrite />}
    {canArchive && <p className="gq-empty-note">{t("caseNotes.stewardDocumentsWriteHelp")}</p>}
    {checking && <p className="case-files__checking" role="status">{t("uploads.checking")}</p>}
    {failure && <p className="case-files__error" role="alert">{rpcErrorTextAtRender(t, failure)}{unrecordedFile && <> <BusyButton className="outline-pill" type="button" pending={busy} aria-label={`${t("app.tryAgain")}: ${unrecordedFile.filename}`} onClick={() => openFile(unrecordedFile)}>{t("app.tryAgain")}</BusyButton></>}</p>}
    {files.pending ? <p role="status">{t("app.loading")}</p> : files.error ? (
      <p role="alert">{files.error} <button className="outline-pill" type="button" onClick={files.load}>{t("app.tryAgain")}</button></p>
    ) : files.desk?.length ? <ul className="case-files__list">
      {files.desk.map((file) => <li key={file.id}>
        <span><b>{file.filename}</b><small>{t("archivedFiles.size", { size: Math.ceil(file.sizeBytes / 1024) })}</small></span>
        <span className="case-files__actions">
          <BusyButton type="button" pending={busy} aria-label={`${t("cases.openDocument")}: ${file.filename}`} onClick={() => openFile(file)}>{t("cases.openDocument")}</BusyButton>
          {staleFileId === file.id && api.recheckCaseFile && <BusyButton type="button" pending={busy} onClick={() => recheckFile(file)}>{t(checking ? "uploads.rechecking" : "uploads.recheck")}</BusyButton>}
          {canArchive && file.uploadedBy === actorId && <BusyButton type="button" pending={busy} aria-label={t("caseNotes.archiveDocumentNamed", { name: file.filename })} onClick={() => archiveFile(file)}>{t("caseNotes.archiveDocument")}</BusyButton>}
        </span>
      </li>)}
    </ul> : <p className="case-files__empty">{t("cases.noDocuments")}</p>}
    {canArchive && api.listArchivedCaseFiles && api.restoreCaseFile && <ArchivedFilesPanel
      disabled={busy} refreshKey={archiveRefresh} onLoad={(cursor) => api.listArchivedCaseFiles(caseId, cursor)}
      onRestore={async (file) => {
        const restored = await api.restoreCaseFile(file);
        await afterWrite();
        return restored;
      }}
    />}
  </div>;
}
