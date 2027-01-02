import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BookOpen, Download } from "lucide-react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { ConfirmActionDialog } from "../../components/ConfirmActionDialog.jsx";
import { StateBlock } from "../../components/Primitives.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withObjectUrl } from "../../lib/privateFileAccess.js";
import { knowledgeFileBlob, listStewardSharedFiles, recheckKnowledgeFile } from "./knowledgeApi.js";
import { fileCategoryLabel } from "./fileCategories.js";
import { Card } from "./knowledgeWorkspacePrimitives.jsx";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// A chapter's Stewards read and
// download the Steward library files somebody marked for them, and nothing else
// of that library: no waiting or refused file, no other chapter's file, no
// upload, approval or publishing.

// A database that does not have the list yet answers PGRST202: the card stays
// away, as before, rather than announcing a failure nobody can repair.
const notInstalled = (error) => error?.code === "PGRST202";

export function StewardSharedFiles({ client }) {
  const { t } = useLang();
  const [files, setFiles] = useState(null);
  const [state, setState] = useState("loading");
  const [busyId, setBusyId] = useState("");
  const [feedback, setFeedback] = useState(null);
  const busyRef = useRef(new Set());
  const readRef = useRef(0);

  const load = useCallback(async () => {
    const read = readRef.current + 1;
    readRef.current = read;
    try {
      const rows = await listStewardSharedFiles(client);
      if (readRef.current === read) { setFiles(rows); setState("ready"); }
      return rows;
    } catch (error) {
      if (readRef.current === read) setState(notInstalled(error) ? "absent" : error?.code === "42501" ? "refused" : "failed");
      return null;
    }
  }, [client]);
  useEffect(() => {
    void load();
    return () => { readRef.current += 1; };
  }, [load]);

  const act = (file, action) => runBusyWrite(busyRef, "steward-files", async () => {
    setBusyId(file.id);
    setFeedback(null);
    try {
      const key = await action();
      if (key) setFeedback({ fileId: file.id, key, error: key !== "knowledge.catalogRecheckReady" });
    } finally {
      setBusyId("");
    }
  });

  const download = (file) => act(file, async () => {
    try {
      const { blob, fileName } = await knowledgeFileBlob(client, file.id, "steward");
      withObjectUrl(blob, (url) => {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        anchor.click();
      });
      return null;
    } catch {
      // The list says what is true now: the file needs a fresh check and offers
      // it, or it is no longer shared. Anything else is said.
      const rows = await load();
      if (rows && !rows.some((row) => row.id === file.id)) return "knowledge.shared.gone";
      return rows?.find((row) => row.id === file.id)?.needsRecheck ? null : "knowledge.shared.downloadFailed";
    }
  });

  const recheck = (file) => act(file, async () => {
    try {
      await recheckKnowledgeFile(client, file.id);
      await load();
      return "knowledge.catalogRecheckReady";
    } catch (error) {
      const rows = await load();
      if (error?.code === "rejected") return "knowledge.catalogRecheckRejected";
      if (rows && !rows.some((row) => row.id === file.id)) return "knowledge.shared.gone";
      return error?.code === "reauth-required" || error?.refusalCode === "step-up-required"
        ? "knowledge.catalogRecheckReauth" : "knowledge.recheckFailed";
    }
  });

  if (state === "absent") return null;
  const message = feedback && <SpokenMessage className={feedback.error ? "knowledge-workspace__error" : "knowledge-workspace__notice"} urgent={feedback.error}>{t(feedback.key)}</SpokenMessage>;
  return <Card title={t("knowledge.shared.title")} sub={t("knowledge.shared.sub")} icon={BookOpen}>
    {state === "loading" && <p className="knowledge-workspace__empty" role="status">{t("knowledge.shared.loading")}</p>}
    {state === "refused" && <StateBlock kind="unavailable" title={t("knowledge.shared.refusedTitle")} body={t("knowledge.shared.refusedBody")} headingLevel={4} />}
    {state === "failed" && <StateBlock kind="error" title={t("knowledge.shared.failedTitle")} body={t("knowledge.shared.failedBody")} actionLabel={t("knowledge.retry")} onAction={() => { setState("loading"); void load(); }} headingLevel={4} />}
    {state === "ready" && !files.some((file) => file.id === feedback?.fileId) && message}
    {state === "ready" && files.length === 0 && <StateBlock title={t("knowledge.shared.emptyTitle")} body={t("knowledge.shared.emptyBody")} headingLevel={4} />}
    {state === "ready" && files.length > 0 && <ul className="knowledge-workspace__resource-list">
      {files.map((file) => {
        const working = busyId === file.id;
        const label = t(file.needsRecheck ? (working ? "knowledge.rechecking" : "knowledge.recheck") : "knowledge.download");
        return <li key={file.id}>
          <div>
            <strong>{file.title}</strong>
            <small>{fileCategoryLabel(t, file.category)} · {file.fileName}</small>
            <small>{t(file.audience === "organization" ? "knowledge.shared.ofUnion" : "knowledge.shared.ofChapter")}</small>
            {file.summary && <p>{file.summary}</p>}
            {file.needsRecheck && <p>{t("knowledge.staleFile")}</p>}
            {feedback?.fileId === file.id && message}
          </div>
          <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={Boolean(busyId)} aria-label={`${label}: ${file.fileName}`} onClick={() => (file.needsRecheck ? recheck(file) : download(file))}>
            {!file.needsRecheck && <Download size={15} aria-hidden="true" />}{label}
          </BusyButton>
        </li>;
      })}
    </ul>}
  </Card>;
}

// The step in which a person who approves files decides whether Stewards may
// read one, and which: as part of the approval, where nobody is chosen until
// they choose, or later for an approved file. It says who will read the file
// and asks them to look for names first. A contract is for its own chapter
// only. Any other file carries the chapter its uploader stood in, which the
// uploader never saw, so the choice between that chapter and the whole union
// is made here.
export function StewardFileAccessDialog({ file, chapterName = "", approving = false, busy = false, onConfirm, onClose }) {
  const { t } = useLang();
  const chapter = chapterName || t("knowledge.shared.itsChapter");
  const choices = [
    ...(approving ? [["none", t("knowledge.shared.nobody")]] : []),
    ...(file.chapterId ? [["chapter", t("knowledge.shared.audienceChapter", { chapter })]] : []),
    ...(file.category === "contract" ? [] : [["organization", t("knowledge.shared.audienceUnion")]]),
  ];
  const [audience, setAudience] = useState(choices[0]?.[0] ?? "none");
  const fieldId = useId();
  return <ConfirmActionDialog
    title={t(approving ? "knowledge.shared.askApprove" : "knowledge.shared.askShare", { title: file.title })}
    effects={[t(approving ? "knowledge.shared.approveEffect" : "knowledge.shared.effect")]}
    confirmLabel={t(approving ? "knowledge.approve" : "knowledge.shared.allow")}
    busy={busy}
    onConfirm={() => onConfirm(audience)}
    onClose={onClose}
  >
    <fieldset className="confirm-action__step" aria-describedby={`${fieldId}-look`}>
      <legend className="confirm-action__label">{t("knowledge.shared.who")}</legend>
      {choices.map(([value, label]) => <label key={value} htmlFor={`${fieldId}-${value}`}>
        <input id={`${fieldId}-${value}`} type="radio" name={fieldId} value={value} checked={audience === value} onChange={() => setAudience(value)} />
        <span>{label}</span>
      </label>)}
      <p id={`${fieldId}-look`} className="confirm-action__hint">{t("knowledge.shared.lookForNames")} {t("knowledge.shared.undo")}</p>
    </fieldset>
  </ConfirmActionDialog>;
}
